# Becker Bright

Run the local server from the repository root:

```powershell
npm start
```

Open [http://127.0.0.1:8787](http://127.0.0.1:8787). This is the single manual test page for the processing services, transcript corrections, reference creation, edit review, and movie assembly.

The Node server starts STT and TTS with their own Python environments. Their output appears in the same terminal. `begin.bat` starts this same application. `init.bat` initializes both Python environments and installs the Node dependencies; if Python is already set up, `npm run setup:node` installs only the Node dependencies.

Use a full source movie path and a workspace for each title/audio track. Existing CLI workspaces can be opened, or a transcript/reference can be imported from the page. Each server attempt saves its outputs separately, and the last workspace is restored on restart. Review changes before generating replacement audio.

For a session without launching Python subprocesses, use `npm run start:node`. Existing reachable speech services can still be used. To supply JSON configuration: `npm start -- --config C:\path\config.json`.

This initial server handles one open workspace and one processing operation at a time. Waiting work is rejected with `BUSY`; durable queue scheduling and automatic recovery/retries are later work. Previously running model work is uncertain after a connection/process loss, and is never automatically retried. Browser movie playback depends on codec support; downloadable outputs can be opened with a normal movie player.

See [manual service commands](src/main/README.md), [application protocol](src/protocol/v1/README.md), [architecture](architecture.md), and [testing learnings](testing-learnings.md).
