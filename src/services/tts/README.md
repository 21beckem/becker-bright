# TTS service

Run `init.bat` from the repository root to initialize both Python environments and install Node dependencies. It creates `src/services/tts/.venv` and runs `requirements.py` there to install missing or incompatible packages. Run `begin.bat` or `npm start` to start Node and both speech services in one terminal, then open `http://127.0.0.1:8787`. Node supervises the Python subprocesses. For standalone debugging, run `src\services\tts\.venv\Scripts\python.exe src\services\tts\run.py`. The TTS server listens at `ws://127.0.0.1:8766` by default; `config.json` controls its host and port.

The service accepts `service.status` and `tts.generate` using the shared schemas in `src/protocol/v1`. It receives full paths for the voice reference and output audio, including paths on external drives. The reference file and output directory must exist, and the output file must be new. It accepts one generation request at a time; status stays available while the model runs.

Example status request:

```json
{"v":1,"id":"status-1","t":"req","op":"service.status","d":{}}
```

Example generation request (replace the paths with real full paths):

```json
{"v":1,"id":"take-1","t":"req","op":"tts.generate","d":{"text":"Unfortunately, no.","ref":"C:/library/title/references/voice.wav","out":"C:/library/title/attempt-1/edit-42.wav","opts":{"exag":0.5,"cfg":0.5}}}
```

The service loads Chatterbox, generates one take, trims silence at the edges, and writes a float WAV through a temporary file. It returns the natural duration, sample rate, and channel count. The Node dubbing stage will choose references and takes and fit audio to edit windows. A new model instance is loaded for each request so idle TTS does not retain GPU memory that STT may need.

Run the fast tests from the repository root with:

```bat
src\services\tts\.venv\Scripts\python.exe -m unittest discover -s src\services\tts\tests -v
```

These tests use fake model responses and do not download Chatterbox weights.
