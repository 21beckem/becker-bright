import json
import sys
import tempfile
import types
import unittest
from pathlib import Path
from unittest.mock import patch


STT_DIRECTORY = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(STT_DIRECTORY))

from transcriber import WhisperXTranscriber


class FakeWhisperModel:
    def transcribe(self, audio, batch_size):
        return {"language": "en", "segments": [{"text": " Unfortunately, no. "}]}


class WhisperXTranscriberTests(unittest.TestCase):
    def setUp(self):
        self.temporary_directory = tempfile.TemporaryDirectory()
        self.addCleanup(self.temporary_directory.cleanup)
        self.directory = Path(self.temporary_directory.name)
        self.input_path = self.directory / "dialogue.wav"
        self.input_path.write_bytes(b"audio")
        self.output_path = self.directory / "transcript.json"
        self.phases = []
        self.options = {"lang": "en", "model": "large-v3", "batch": 8}
        self.torch = types.ModuleType("torch")
        self.torch.cuda = types.SimpleNamespace(is_available=lambda: False)
        self.whisperx = types.ModuleType("whisperx")
        self.whisperx.load_audio = lambda path: range(16000)
        self.whisperx.load_model = lambda *args, **kwargs: FakeWhisperModel()
        self.whisperx.load_align_model = lambda **kwargs: (object(), {})
        self.whisperx.align = lambda *args, **kwargs: {"segments": [{
            "start": 141.61425,
            "end": 142.37475,
            "text": " Unfortunately, no. ",
            "speaker": "SPEAKER_00",
            "speaker_confidence": 0.98765,
            "words": [
                {"word": "Unfortunately,", "start": 141.61425,
                 "end": 142.15412, "score": 0.90876},
                {"word": "no.", "start": 142.21431,
                 "end": 142.37475, "score": 0.86412},
            ],
        }]}

    def transcribe(self):
        with patch.dict(sys.modules, {"torch": self.torch, "whisperx": self.whisperx}):
            return WhisperXTranscriber.from_object().transcribe(
                self.input_path, self.output_path, self.options, self.phases.append)

    def test_transcript_preserves_alignment_detail_and_finalizes_output(self):
        result = self.transcribe()
        transcript = json.loads(self.output_path.read_text(encoding="utf-8"))
        segment = transcript["segments"][0]
        self.assertEqual(transcript["schema_version"], 1)
        self.assertEqual(segment["id"], "seg-00000000")
        self.assertEqual(segment["start"], 141.61425)
        self.assertEqual(segment["speaker_confidence"], 0.98765)
        self.assertEqual(segment["words"][0]["score"], 0.90876)
        self.assertEqual(segment["words"][1]["start"], 142.21431)
        self.assertEqual(result["out"], str(self.output_path))
        self.assertEqual(result["segments"], 1)
        self.assertEqual(self.phases, ["loading_audio", "transcribing", "aligning", "writing"])
        self.assertEqual(list(self.directory.glob("*.tmp")), [])

    def test_failed_finalization_leaves_no_output_or_temporary_file(self):
        with patch("transcriber.os.replace", side_effect=OSError("disk failed")):
            with self.assertRaises(OSError):
                self.transcribe()
        self.assertFalse(self.output_path.exists())
        self.assertEqual(list(self.directory.glob("*.tmp")), [])

    def test_forced_alignment_uses_known_text_without_loading_a_recognizer(self):
        def forbidden_recognition(*args, **kwargs):
            raise AssertionError("Forced alignment must not load speech recognition")

        self.whisperx.load_model = forbidden_recognition
        def align(segments, model, metadata, audio, device, **kwargs):
            self.assertEqual(segments, [{"start": 0.0, "end": 1.0, "text": "Known clean words."}])
            return {"segments": [{"start": 0.0, "end": 1.0, "text": "Known clean words.",
                                  "words": [{"word": "Known", "start": 0.0, "end": 0.2}]}]}
        self.whisperx.align = align
        with patch.dict(sys.modules, {"torch": self.torch, "whisperx": self.whisperx}):
            result = WhisperXTranscriber.from_object().align(
                self.input_path, self.output_path, "Known clean words.", {"lang": "en"}, self.phases.append)
        self.assertEqual(result["out"], str(self.output_path))
        self.assertEqual(self.phases, ["loading_audio", "aligning", "writing"])
        self.assertEqual(json.loads(self.output_path.read_text(encoding="utf-8"))["segments"][0]["words"][0]["end"], 0.2)

    def test_failed_alignment_finalization_does_not_publish_partial_output(self):
        with patch.dict(sys.modules, {"torch": self.torch, "whisperx": self.whisperx}):
            with patch("transcriber.os.replace", side_effect=OSError("disk failed")):
                with self.assertRaises(OSError):
                    WhisperXTranscriber.from_object().align(
                        self.input_path, self.output_path, "Known words", {"lang": "en"}, self.phases.append)
        self.assertFalse(self.output_path.exists())
        self.assertEqual(list(self.directory.glob("*.tmp")), [])
