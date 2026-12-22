import asyncio
import json
import logging
import sys
import tempfile
import threading
import unittest
from pathlib import Path

from websockets.asyncio.client import connect
from websockets.asyncio.server import serve
from websockets.exceptions import ConnectionClosedError


STT_DIRECTORY = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(STT_DIRECTORY))

from configuration import SttConfiguration
from protocol import ServiceProtocol
from server import SttServer


class WaitingTranscriber:
    def __init__(self):
        self.started = threading.Event()
        self.release = threading.Event()

    def transcribe(self, input_path, output_path, options, report_phase):
        report_phase("transcribing")
        self.started.set()
        if not self.release.wait(5):
            raise TimeoutError("Test transcriber was not released")
        output_path.write_text('{"schema_version":1,"segments":[]}', encoding="utf-8")
        return {"out": str(output_path), "segments": 0, "duration": 1.0, "lang": "en"}

    def align(self, input_path, output_path, text, options, report_phase):
        report_phase("aligning")
        output_path.write_text(json.dumps({"text": text, "lang": options["lang"]}), encoding="utf-8")
        return {"out": str(output_path), "segments": 1, "duration": 1.0, "lang": options["lang"]}


class SttServerTests(unittest.IsolatedAsyncioTestCase):
    async def asyncSetUp(self):
        self.temporary_directory = tempfile.TemporaryDirectory()
        self.addCleanup(self.temporary_directory.cleanup)
        self.directory = Path(self.temporary_directory.name)
        self.input_path = self.directory / "dialogue.wav"
        self.input_path.write_bytes(b"audio")
        self.transcriber = WaitingTranscriber()
        protocol = ServiceProtocol.from_directory(STT_DIRECTORY.parents[1] / "protocol" / "v1")
        self.server = SttServer.from_object({
            "configuration": SttConfiguration.from_object({"host": "127.0.0.1", "port": 8765}),
            "protocol": protocol,
            "transcriber": self.transcriber,
        })
        self.listener = await serve(self.server.handle_connection, "127.0.0.1", 0)
        self.url = f"ws://127.0.0.1:{self.listener.sockets[0].getsockname()[1]}"

    async def asyncTearDown(self):
        self.transcriber.release.set()
        if self.server.active_tasks:
            await asyncio.wait_for(asyncio.gather(*self.server.active_tasks), 3)
        self.listener.close()
        await self.listener.wait_closed()

    def message(self, request_id, operation, data):
        return json.dumps({"v": 1, "id": request_id, "t": "req", "op": operation, "d": data})

    def transcribe_request(self, request_id, input_path=None, output_path=None):
        return self.message(request_id, "stt.transcribe", {
            "in": str(input_path or self.input_path),
            "out": str(output_path or self.directory / f"{request_id}.json"),
            "opts": {"lang": "en", "model": "large-v3", "batch": 8},
        })

    async def receive(self, connection):
        return json.loads(await asyncio.wait_for(connection.recv(), 3))

    async def test_status_uses_the_shared_schema(self):
        async with connect(self.url) as connection:
            await connection.send(self.message("status-1", "service.status", {}))
            response = await self.receive(connection)
        self.assertEqual(response["t"], "res")
        self.assertEqual(response["id"], "status-1")
        self.assertEqual(response["d"]["state"], "ready")
        self.assertEqual(response["d"]["ops"], ["stt.transcribe", "stt.align"])
        self.server.protocol.validators["service"].validate(response)

    async def test_forced_alignment_dispatches_known_text_through_the_shared_envelope(self):
        output = self.directory / "alignment.json"
        async with connect(self.url) as connection:
            await connection.send(self.message("align-1", "stt.align", {
                "in": str(self.input_path), "out": str(output), "text": "Known clean words.", "opts": {"lang": "en"}}))
            self.assertEqual((await self.receive(connection))["t"], "ack")
            self.assertEqual((await self.receive(connection))["d"]["phase"], "aligning")
            result = await self.receive(connection)
        self.assertEqual(result["d"]["segments"], 1)
        self.assertEqual(json.loads(output.read_text(encoding="utf-8"))["text"], "Known clean words.")

    async def test_missing_id_closes_without_handler_error(self):
        async with connect(self.url) as connection:
            with self.assertNoLogs("websockets.server", level=logging.ERROR):
                await connection.send('{"v":1,"t":"req","op":"service.status","d":{}}')
                with self.assertRaises(ConnectionClosedError) as closed:
                    await self.receive(connection)
            self.assertEqual(closed.exception.rcvd.code, 1002)

    async def test_correlated_invalid_request_returns_error_and_connection_stays_open(self):
        async with connect(self.url) as connection:
            await connection.send(self.message("bad-1", "service.status", {"extra": True}))
            error = await self.receive(connection)
            self.assertEqual((error["id"], error["t"], error["d"]["code"]),
                             ("bad-1", "err", "INVALID_MESSAGE"))
            self.server.protocol.validators["service"].validate(error)
            await connection.send(self.message("status-2", "service.status", {}))
            self.assertEqual((await self.receive(connection))["t"], "res")

    async def test_processing_allows_status_and_rejects_second_request(self):
        async with connect(self.url) as connection:
            await connection.send(self.transcribe_request("job-1"))
            self.assertEqual((await self.receive(connection))["t"], "ack")
            event = await self.receive(connection)
            self.assertEqual((event["t"], event["d"]["phase"]), ("evt", "transcribing"))
            await connection.send(self.message("status-3", "service.status", {}))
            status = await self.receive(connection)
            self.assertEqual((status["d"]["state"], status["d"]["active"]), ("busy", "job-1"))
            await connection.send(self.transcribe_request("job-2"))
            busy = await self.receive(connection)
            self.assertEqual((busy["t"], busy["d"]["code"]), ("err", "BUSY"))
            self.transcriber.release.set()
            result = await self.receive(connection)
            self.assertEqual((result["t"], result["id"], result["d"]["segments"]),
                             ("res", "job-1", 0))
            self.assertTrue(Path(result["d"]["out"]).is_file())
            self.server.protocol.validators["stt"].validate(result)

    async def test_paths_are_checked_without_a_workspace_root(self):
        missing_input = self.directory / "missing.wav"
        missing_output_directory = self.directory / "missing-directory" / "transcript.json"
        existing_output = self.directory / "existing.json"
        existing_output.write_text("keep", encoding="utf-8")
        cases = (
            ("missing-input", missing_input, self.directory / "new.json", "INPUT_NOT_FOUND"),
            ("missing-directory", self.input_path, missing_output_directory, "OUTPUT_NOT_ALLOWED"),
            ("existing-output", self.input_path, existing_output, "OUTPUT_NOT_ALLOWED"),
        )
        async with connect(self.url) as connection:
            for request_id, input_path, output_path, expected_code in cases:
                with self.subTest(request_id=request_id):
                    await connection.send(self.transcribe_request(request_id, input_path, output_path))
                    response = await self.receive(connection)
                    self.assertEqual((response["t"], response["d"]["code"]), ("err", expected_code))
            await connection.send(self.transcribe_request("outside-repository"))
            self.assertEqual((await self.receive(connection))["t"], "ack")
            self.transcriber.release.set()
            self.assertEqual((await self.receive(connection))["t"], "evt")
            self.assertEqual((await self.receive(connection))["t"], "res")
