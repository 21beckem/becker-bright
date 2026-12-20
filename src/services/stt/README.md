# STT service

Run `init.bat` from the repository root to create `src/services/stt/.venv` if needed and install the Python packages and Node dependencies. Run `begin.bat` or `npm start` to start Node and both speech services in one terminal, then open `http://127.0.0.1:8787`. Node supervises the Python subprocesses. For standalone debugging, run `src\services\stt\.venv\Scripts\python.exe src\services\stt\run.py`. `init.bat` uses `python` by default; set `STT_BASE_PYTHON` to another Python executable before running it if needed. WhisperX currently requires Python 3.10 through 3.13. FFmpeg must be on `PATH` for WhisperX to load audio.

`config.json` supplies the host and port. The default is `ws://127.0.0.1:8765`. Node sends full artifact paths in each request. The input file and output directory must already exist. Each request uses a new output path.

The server accepts `service.status` and `stt.transcribe` using the shared schemas in `src/protocol/v1`. It sends an acknowledgment before starting transcription, then phase events and a terminal result or error. It handles one transcription at a time. Status requests remain available while WhisperX runs in a worker thread. The final transcript has `schema_version: 1` and a `segments` array with stable IDs, segment and word times, word scores when WhisperX provides them, and speaker fields when present. It does not run diarization.

A status request must include all five envelope fields, including a request ID:

```json
{"v":1,"id":"status-1","t":"req","op":"service.status","d":{}}
```

The service does not choose model defaults. The request must carry language, model, and batch size. CUDA is selected when Torch reports it available; otherwise the service uses CPU. Model files may download on first use. The server writes the transcript through a temporary file before finalizing it.

Run the fast tests from the repository root with:

```bat
src\services\stt\.venv\Scripts\python.exe -m unittest discover -s src\services\stt\tests -v
```

They exercise the WebSocket protocol and transcript writing with a fake transcriber and fake WhisperX modules. They do not download a model or perform a real transcription.
