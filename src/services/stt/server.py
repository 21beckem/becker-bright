import asyncio
import json
import logging
import re
import uuid
from pathlib import Path

from jsonschema import ValidationError
from websockets.asyncio.server import serve
from websockets.exceptions import ConnectionClosed

from messages import ServiceMessage


class SttServer:
    def __init__(self, configuration, protocol, transcriber):
        self.configuration = configuration
        self.protocol = protocol
        self.transcriber = transcriber
        self.instance_id = str(uuid.uuid4())
        self.active_request_id = None
        self.active_tasks = set()

    @classmethod
    def from_object(cls, values):
        return cls(values["configuration"], values["protocol"], values["transcriber"])

    async def run(self):
        async with serve(self.handle_connection, self.configuration.host,
                         self.configuration.port, max_size=1024 * 1024):
            logging.info("STT listening on %s:%s", self.configuration.host,
                         self.configuration.port)
            await asyncio.Future()

    async def handle_connection(self, connection):
        async for raw in connection:
            try:
                message = self.protocol.parse(raw)
            except (ValueError, TypeError, ValidationError, LookupError, json.JSONDecodeError) as error:
                if not await self._reject_malformed(connection, raw, error):
                    return
                continue
            if message.operation == "service.status":
                await self._send(connection, message.request_id, "res", message.operation,
                                 self._status())
            elif self.active_request_id is not None:
                await self._send(connection, message.request_id, "err", message.operation,
                                 self._error("BUSY", "The STT service is processing another request.", True))
            else:
                try:
                    input_path, output_path = self._validate_paths(message.data)
                except FileNotFoundError:
                    await self._send(connection, message.request_id, "err", message.operation,
                                     self._error("INPUT_NOT_FOUND", "Input audio does not exist.", False))
                    continue
                except ValueError as error:
                    await self._send(connection, message.request_id, "err", message.operation,
                                     self._error("OUTPUT_NOT_ALLOWED", str(error), False))
                    continue
                self.active_request_id = message.request_id
                try:
                    await self._send(connection, message.request_id, "ack", message.operation, {})
                except ConnectionClosed:
                    self.active_request_id = None
                    return
                task = asyncio.create_task(self._process(connection, message, input_path, output_path))
                self.active_tasks.add(task)
                task.add_done_callback(self.active_tasks.discard)

    def _validate_paths(self, data):
        input_path = Path(data["in"])
        output_path = Path(data["out"])
        if not input_path.is_absolute() or not output_path.is_absolute():
            raise ValueError("Input and output paths must be absolute.")
        input_path = input_path.resolve()
        output_path = output_path.resolve()
        if not input_path.is_file():
            raise FileNotFoundError(input_path)
        if not output_path.parent.is_dir() or output_path.exists() or output_path == input_path:
            raise ValueError("Output directory must exist and the output file must be new.")
        return input_path, output_path

    async def _process(self, connection, message, input_path, output_path):
        event_loop = asyncio.get_running_loop()

        def report_phase(phase):
            future = asyncio.run_coroutine_threadsafe(
                self._send_if_connected(connection, message.request_id, "evt",
                                        message.operation, {"phase": phase}), event_loop)
            future.result()

        try:
            if message.operation == "stt.align":
                result = await asyncio.to_thread(
                    self.transcriber.align, input_path, output_path,
                    message.data["text"], message.data["opts"], report_phase)
            else:
                result = await asyncio.to_thread(
                    self.transcriber.transcribe, input_path, output_path,
                    message.data["opts"], report_phase)
            await self._send_if_connected(connection, message.request_id, "res",
                                          message.operation, result)
        except Exception:
            logging.exception("STT request %s failed", message.request_id)
            await self._send_if_connected(connection, message.request_id, "err", message.operation,
                                          self._error("PROCESSING_FAILED", "Transcription failed; see service log.", True))
        finally:
            self.active_request_id = None

    def _status(self):
        return {"service": "stt", "instance": self.instance_id,
                "state": "busy" if self.active_request_id else "ready",
                "ops": ["stt.transcribe", "stt.align"], "active": self.active_request_id}

    def _error(self, code, message, retry):
        return {"code": code, "msg": message, "retry": retry}

    async def _reject_malformed(self, connection, raw, error):
        try:
            value = json.loads(raw)
        except (TypeError, ValueError):
            value = None
        if not isinstance(value, dict):
            await connection.close(code=1002, reason="Invalid protocol message")
            return False
        request_id = value.get("id")
        operation = value.get("op")
        if (not isinstance(request_id, str) or not 1 <= len(request_id) <= 128
                or not isinstance(operation, str)
                or not re.fullmatch(r"[a-z][a-z0-9]*(\.[a-z][a-z0-9]*)+", operation)):
            await connection.close(code=1002, reason="Uncorrelatable protocol message")
            return False
        if value.get("v") != 1:
            code = "UNSUPPORTED_VERSION"
        elif isinstance(error, LookupError):
            code = "UNKNOWN_OPERATION"
        else:
            code = "INVALID_MESSAGE"
        await self._send(connection, request_id, "err", operation,
                         self._error(code, str(error), False))
        return True

    async def _send(self, connection, request_id, message_type, operation, data):
        message = ServiceMessage(request_id, message_type, operation, data)
        await connection.send(self.protocol.serialize(message))

    async def _send_if_connected(self, connection, request_id, message_type, operation, data):
        try:
            await self._send(connection, request_id, message_type, operation, data)
        except ConnectionClosed:
            pass
