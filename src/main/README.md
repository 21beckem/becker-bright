# Manual Node processing

Node 22 and FFmpeg/FFprobe on `PATH` are required. Services are importable classes in `modules/services/`; `cli.js` provides manual commands. All paths supplied to Python services must be absolute. Use a separate `--work` folder for each title.

```
node src/main/cli.js extract --input C:\movie\clip.mkv --work C:\movie\work
node src/main/cli.js transcribe --input C:\movie\work\dialogue.wav --work C:\movie\work
node src/main/cli.js plan --transcript C:\movie\work\transcript.json --work C:\movie\work
```

`phrase` and `topic` run those services separately and write `phrase-edits.json` and `topic-edits.json`. `plan` combines their proposals. For topic rewriting, copy the root `.env.example` to `.env` and replace the placeholder with your Gemini key. The `.env` file is ignored by Git. Set `--topics false` on `plan` to skip topic rewriting.

Review `edits.json` and set each accepted edit's `status` to `approved`. Then:

```
node src/main/cli.js dub --edits C:\movie\work\edits.json --audio C:\movie\work\original.wav --reference C:\movie\voice.wav --work C:\movie\work
node src/main/cli.js patch --audio C:\movie\work\original.wav --dubs C:\movie\work\dubs.json --work C:\movie\work
node src/main/cli.js assemble --input C:\movie\clip.mkv --audio C:\movie\work\patched.wav --output C:\movie\clean.mkv --work C:\movie\work
```

Configuration can be supplied with `--config path.json`; it overrides the defaults in `Configuration.js`. Each service has a `fromObject()` factory and can be called directly from Node.
