import gc
import json
import os
import uuid


class WhisperXTranscriber:
    def __init__(self):
        pass

    @classmethod
    def from_object(cls, values=None):
        return cls()

    def align(self, input_path, output_path, text, options, report_phase):
        import torch
        import whisperx

        report_phase("loading_audio")
        device = "cuda" if torch.cuda.is_available() else "cpu"
        audio = whisperx.load_audio(str(input_path))
        duration = len(audio) / 16000
        language = options["lang"]
        report_phase("aligning")
        model, metadata = whisperx.load_align_model(language_code=language, device=device)
        try:
            aligned = whisperx.align(
                [{"start": 0.0, "end": duration, "text": text}],
                model, metadata, audio, device, return_char_alignments=False,
            )
        finally:
            del model
            gc.collect()
            if device == "cuda":
                torch.cuda.empty_cache()
        report_phase("writing")
        segments = []
        for raw in aligned["segments"]:
            words = []
            for raw_word in raw.get("words", []):
                word = {"word": raw_word["word"]}
                for field in ("start", "end", "score"):
                    if raw_word.get(field) is not None:
                        word[field] = float(raw_word[field])
                words.append(word)
            segments.append({"id": f"seg-{len(segments):08d}", "start": float(raw["start"]),
                             "end": float(raw["end"]), "text": raw["text"].strip(), "words": words})
        temporary_path = output_path.with_name(f".{output_path.name}.{uuid.uuid4().hex}.tmp")
        try:
            with temporary_path.open("x", encoding="utf-8") as output_file:
                json.dump({"schema_version": 1, "segments": segments}, output_file,
                          ensure_ascii=False, allow_nan=False, indent=2)
                output_file.flush()
                os.fsync(output_file.fileno())
            os.replace(temporary_path, output_path)
        finally:
            temporary_path.unlink(missing_ok=True)
        return {"out": str(output_path), "segments": len(aligned["segments"]),
                "duration": duration, "lang": language}

    def transcribe(self, input_path, output_path, options, report_phase):
        import torch
        import whisperx

        report_phase("loading_audio")
        device = "cuda" if torch.cuda.is_available() else "cpu"
        compute_type = "float16" if device == "cuda" else "int8"
        audio = whisperx.load_audio(str(input_path))
        duration = len(audio) / 16000
        model = whisperx.load_model(
            options["model"], device, compute_type=compute_type,
            language=None if options["lang"] == "auto" else options["lang"],
        )
        try:
            report_phase("transcribing")
            recognized = model.transcribe(audio, batch_size=options["batch"])
        finally:
            del model
            gc.collect()
            if device == "cuda":
                torch.cuda.empty_cache()

        language = recognized["language"]
        report_phase("aligning")
        align_model, metadata = whisperx.load_align_model(language_code=language, device=device)
        try:
            aligned = whisperx.align(
                recognized["segments"], align_model, metadata, audio, device,
                return_char_alignments=False,
            )
        finally:
            del align_model
            gc.collect()
            if device == "cuda":
                torch.cuda.empty_cache()

        segments = []
        for raw_segment in aligned["segments"]:
            if "start" not in raw_segment or "end" not in raw_segment:
                continue
            words = []
            for raw_word in raw_segment.get("words", []):
                word = {"word": raw_word["word"]}
                for field in ("start", "end", "score"):
                    if raw_word.get(field) is not None:
                        word[field] = float(raw_word[field])
                words.append(word)
            segment = {
                "id": f"seg-{len(segments):08d}",
                "start": float(raw_segment["start"]),
                "end": float(raw_segment["end"]),
                "text": raw_segment["text"].strip(),
                "words": words,
            }
            if raw_segment.get("speaker_confidence") is not None:
                segment["speaker_confidence"] = float(raw_segment["speaker_confidence"])
            if raw_segment.get("speaker") is not None:
                segment["speaker"] = raw_segment["speaker"]
            segments.append(segment)

        report_phase("writing")
        temporary_path = output_path.with_name(f".{output_path.name}.{uuid.uuid4().hex}.tmp")
        try:
            with temporary_path.open("x", encoding="utf-8") as output_file:
                json.dump({"schema_version": 1, "segments": segments}, output_file,
                          ensure_ascii=False, allow_nan=False, indent=2)
                output_file.flush()
                os.fsync(output_file.fileno())
            os.replace(temporary_path, output_path)
        finally:
            temporary_path.unlink(missing_ok=True)
        return {"out": str(output_path), "segments": len(segments),
                "duration": duration, "lang": language}
