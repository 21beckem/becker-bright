import asyncio
import json
import sys
import tempfile
import threading
import types
import unittest
import wave
from array import array
from pathlib import Path
from unittest.mock import patch

from websockets.asyncio.client import connect
from websockets.asyncio.server import serve


TTS_DIRECTORY = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(TTS_DIRECTORY))

from configuration import TtsConfiguration
from generator import ChatterboxGenerator
from protocol import ServiceProtocol
from server import TtsServer


class WaitingGenerator:
    def __init__(self):
        self.release = threading.Event()

    def generate(self, text, reference_path, output_path, options, report_phase):
        report_phase("generating")
        if not self.release.wait(5):
            raise TimeoutError("Test generator was not released")
        output_path.write_bytes(b"generated audio")
        return {"out": str(output_path), "duration": 1.0, "rate": 24000, "channels": 1}


class TtsServerTests(unittest.IsolatedAsyncioTestCase):
    async def asyncSetUp(self):
        self.temporary_directory = tempfile.TemporaryDirectory()
        self.addCleanup(self.temporary_directory.cleanup)
        self.directory = Path(self.temporary_directory.name)
        self.reference_path = self.directory / "voice.wav"
        self.reference_path.write_bytes(b"reference audio")
        self.generator = WaitingGenerator()
        protocol = ServiceProtocol.from_directory(TTS_DIRECTORY.parents[1] / "protocol" / "v1")
        self.server = TtsServer.from_object({
            "configuration": TtsConfiguration.from_object({"host": "127.0.0.1", "port": 8766}),
            "protocol": protocol,
            "generator": self.generator,
        })
        self.listener = await serve(self.server.handle_connection, "127.0.0.1", 0)
        self.url = f"ws://127.0.0.1:{self.listener.sockets[0].getsockname()[1]}"

    async def asyncTearDown(self):
        self.generator.release.set()
        if self.server.active_tasks:
            await asyncio.wait_for(asyncio.gather(*self.server.active_tasks), 3)
        self.listener.close()
        await self.listener.wait_closed()

    def message(self, request_id, operation, data):
        return json.dumps({"v": 1, "id": request_id, "t": "req", "op": operation, "d": data})

    def generate_request(self, request_id, reference_path=None, output_path=None):
        return self.message(request_id, "tts.generate", {
            "text": "Unfortunately, no.",
            "ref": str(reference_path or self.reference_path),
            "out": str(output_path or self.directory / f"{request_id}.wav"),
            "opts": {"exag": 0.5, "cfg": 0.5},
        })

    async def receive(self, connection):
        return json.loads(await asyncio.wait_for(connection.recv(), 3))

    async def test_status_and_busy_while_generation_runs(self):
        async with connect(self.url) as connection:
            await connection.send(self.message("status-1", "service.status", {}))
            ready = await self.receive(connection)
            self.assertEqual((ready["t"], ready["d"]["state"]), ("res", "ready"))
            self.server.protocol.validators["service"].validate(ready)
            await connection.send(self.generate_request("take-1"))
            self.assertEqual((await self.receive(connection))["t"], "ack")
            self.assertEqual((await self.receive(connection))["d"]["phase"], "generating")
            await connection.send(self.message("status-2", "service.status", {}))
            busy_status = await self.receive(connection)
            self.assertEqual(busy_status["d"]["active"], "take-1")
            await connection.send(self.generate_request("take-2"))
            self.assertEqual((await self.receive(connection))["d"]["code"], "BUSY")
            self.generator.release.set()
            result = await self.receive(connection)
            self.assertEqual((result["t"], result["d"]["channels"]), ("res", 1))
            self.server.protocol.validators["tts"].validate(result)

    async def test_missing_reference_is_rejected_before_ack(self):
        async with connect(self.url) as connection:
            await connection.send(self.generate_request("missing", self.directory / "missing.wav"))
            result = await self.receive(connection)
            self.assertEqual((result["t"], result["d"]["code"]), ("err", "INPUT_NOT_FOUND"))


class ChatterboxGeneratorTests(unittest.TestCase):
    def test_writes_trimmed_wav_and_reports_audio_metadata(self):
        import numpy as np

        class FakeWaveform:
            def squeeze(self):
                return self

            def cpu(self):
                return self

            def numpy(self):
                return np.concatenate([np.zeros(10), np.ones(100) * 0.2, np.zeros(10)])

        class FakeModel:
            sr = 24000

            def generate(self, text, audio_prompt_path, exaggeration, cfg_weight):
                return FakeWaveform()

        fake_torch = types.ModuleType("torch")
        fake_torch.cuda = types.SimpleNamespace(is_available=lambda: False)
        fake_torch.inference_mode = lambda: __import__("contextlib").nullcontext()
        fake_chatterbox = types.ModuleType("chatterbox")
        fake_chatterbox.__path__ = []
        fake_tts = types.ModuleType("chatterbox.tts")
        fake_tts.ChatterboxTTS = types.SimpleNamespace(from_pretrained=lambda device: FakeModel())
        fake_soundfile = types.ModuleType("soundfile")

        def write_wav(path, waveform, sample_rate, format, subtype):
            self.assertEqual((format, subtype), ("WAV", "FLOAT"))
            samples = array("h", (int(sample * 32767) for sample in waveform))
            with wave.open(str(path), "wb") as output_file:
                output_file.setnchannels(1)
                output_file.setsampwidth(2)
                output_file.setframerate(sample_rate)
                output_file.writeframes(samples.tobytes())

        def read_info(path):
            with wave.open(str(path), "rb") as input_file:
                frames = input_file.getnframes()
                sample_rate = input_file.getframerate()
                return types.SimpleNamespace(frames=frames, samplerate=sample_rate,
                                             channels=input_file.getnchannels(),
                                             duration=frames / sample_rate)

        fake_soundfile.write = write_wav
        fake_soundfile.info = read_info

        with tempfile.TemporaryDirectory() as directory:
            directory = Path(directory)
            output_path = directory / "take.wav"
            reference_path = directory / "voice.wav"
            reference_path.write_bytes(b"reference audio")
            phases = []
            with patch.dict(sys.modules, {"torch": fake_torch, "chatterbox": fake_chatterbox,
                                          "chatterbox.tts": fake_tts, "soundfile": fake_soundfile}):
                result = ChatterboxGenerator.from_object().generate(
                    "Clean line", reference_path, output_path,
                    {"exag": 0.5, "cfg": 0.5}, phases.append)
            self.assertEqual(read_info(output_path).frames, 100)
            self.assertEqual((result["rate"], result["channels"]), (24000, 1))
            self.assertAlmostEqual(result["duration"], 100 / 24000)
            self.assertEqual(phases, ["loading_model", "generating", "writing"])
            self.assertEqual(list(directory.glob("*.tmp")), [])
