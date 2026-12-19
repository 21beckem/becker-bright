import gc
import math
import os
import uuid


class ChatterboxGenerator:
    def __init__(self):
        pass

    @classmethod
    def from_object(cls, values=None):
        return cls()

    def generate(self, text, reference_path, output_path, options, report_phase):
        import numpy as np
        import soundfile as sf
        import torch
        from chatterbox.tts import ChatterboxTTS

        report_phase("loading_model")
        device = "cuda" if torch.cuda.is_available() else "cpu"
        model = ChatterboxTTS.from_pretrained(device=device)
        try:
            report_phase("generating")
            with torch.inference_mode():
                generated = model.generate(
                    text,
                    audio_prompt_path=str(reference_path),
                    exaggeration=options["exag"],
                    cfg_weight=options["cfg"],
                )
            waveform = np.asarray(generated.squeeze().cpu().numpy())
            if waveform.ndim != 1 or not np.isfinite(waveform).all():
                raise ValueError("Chatterbox returned invalid audio")
            audible_samples = np.flatnonzero(np.abs(waveform) > 0.01)
            if audible_samples.size == 0:
                raise ValueError("Chatterbox returned silent audio")
            waveform = waveform[audible_samples[0]:audible_samples[-1] + 1]
            sample_rate = int(model.sr)
            if sample_rate <= 0:
                raise ValueError("Chatterbox returned an invalid sample rate")
        finally:
            del model
            gc.collect()
            if device == "cuda":
                torch.cuda.empty_cache()

        report_phase("writing")
        temporary_path = output_path.with_name(f".{output_path.name}.{uuid.uuid4().hex}.tmp")
        try:
            sf.write(str(temporary_path), waveform, sample_rate, format="WAV", subtype="FLOAT")
            audio_info = sf.info(str(temporary_path))
            if (audio_info.frames <= 0 or audio_info.samplerate != sample_rate
                    or audio_info.channels != 1 or not math.isfinite(audio_info.duration)):
                raise ValueError("Generated WAV failed validation")
            with temporary_path.open("rb+") as output_file:
                os.fsync(output_file.fileno())
            os.replace(temporary_path, output_path)
        finally:
            temporary_path.unlink(missing_ok=True)
        return {"out": str(output_path), "duration": audio_info.duration,
                "rate": audio_info.samplerate, "channels": audio_info.channels}
