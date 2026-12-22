# Becker Bright Architecture

## Purpose and direction

Becker Bright processes one movie or one episode at a time, proposing language edits for a person to review and producing a separate edited output. The original media is preserved. The system is designed to resume work after a stop or restart, and a failure on one title must not prevent other titles from being processed.

The application runtime and orchestrator are Node.js plain JavaScript. Python is used for the local speech-to-text (STT) and text-to-speech (TTS) model services. TypeScript is not used. Classes are the main units of use; factories construct them with their dependencies, and the entry script remains thin.

The main structural decisions in this document have been approved. Details marked as not yet settled must be decided before the corresponding behavior is implemented.

## Project layout

```text
root/
  src/
    protocol/
      v1/
        envelope.schema.json   shared envelope definition
        service.schema.json    shared service operations and payload definitions
        stt.schema.json        STT payload definitions
        tts.schema.json        TTS payload definitions
        app.schema.json        Node application command payload definitions
    services/
      tts/
        .venv/                 local TTS Python environment (created locally)
        ...                    TTS service files and configuration
      stt/
        .venv/                 local STT Python environment (created locally)
        ...                    STT service files and configuration
    clients/
      v0/                      simple web-based WebSocket sender/receiver; no CSS
    main/
      modules/
        models/                persisted and exchanged data classes
        services/              independently callable processing classes
        ...                    configuration, storage, media and transport helpers
      cli.js                   manual processing commands
      server.js                application entry point
  readme.md
  agents.md
  architecture.md
  ...
```

The STT service is the replacement name for the old proof-of-concept ASR environment. The two Python environments are independent and can run at the same time as the Node.js application. Environment folders are local runtime artifacts, not source code to check in.

## Responsibilities

### Bright Studio Library milestone

The owner approved implementing Library first, with one view verified before proceeding to the next. Studio is a plain JavaScript browser client at `/`; the v0 processing client remains at `/legacy`. Transcript, Edit, Dub, and Review navigation remains disabled during this milestone.

- **Library** is a persisted model accessed through the existing Orchestrator. It owns registration identities, workspace locations, added/opened timestamps, video inspection for registration, and title listing/opening. It saves its index through Storage and loads workspace contents through Title. A source video is registered in place; new workspaces use the configured `workspaceDirectory`. Existing title workspaces can be registered without changing their saved work.
- **Title** retains its existing responsibility for source identity, audio-track selection, artifacts, references, and operation state. The Library index does not duplicate processing state.
- **StudioConnection** owns the browser WebSocket connection, request/reply correlation, visible connectivity notifications, and reconnection without replaying uncertain requests.
- **StudioApplication** constructs the client objects and owns the shared application frame and initial Library navigation.
- **LibraryView** owns title presentation, search, registration forms, and the selected-title summary. Commands use the existing shared envelope and application schema; the server remains authoritative for registered and selected titles.

The corresponding `library.list`, `library.inspect`, `library.add`, and `library.open` contracts are recorded in the protocol README and shared schema. This milestone retains one active server title and the existing mutation guard; it does not implement a queue or the later editing data model.

For later views, the owner chose server-rendered preview windows using the same composition behavior as export. The latest Studio documents govern complementary original/dub fades, empty segments with no orphan words, per-take arrangements with fresh fitting on regeneration, and dependency-scoped clearing without recovery. These later rules do not change processing behavior in the Library milestone.

### Bright Studio Edit milestone

The owner approved phrase selection within one segment, category toggles controlling both detection and application, preservation of disabled edits/dubs/reservations, and any-enabled-category behavior. The approved responsibilities are:

- **Edits** retains legacy processing records and adds a Studio record (`schema_version: 2`) with edit revision, enabled categories, and planning warnings. Each edit owns a stable identity, source segment and consecutive word IDs, fixed source bounds, replacement wording, categories, and warnings. Studio edits have no approval gate. Disabled edits reserve their words and retain their audio. Whole-segment dependencies include membership changes; word-range dependencies include word changes or a break in their consecutive ownership.
- **EditPlanner** coordinates selected-category detection, contextual rewriting in bounded segment batches, validation, and incremental addition without changing saved edits. Invalid/conflicting proposals and unresolved detections become warnings. **PhraseReplacer** supplies source-word detections and table suggestions; **TopicRewriter** receives original dialogue, stable source IDs, selected categories, occupied words, and fixed existing replacement wording. Neither service owns title persistence.
- **EditView** owns category controls, replacement inspector, source selection, pencils, saved-edit/warning lists, autosave presentation, and automatic-editing progress. **Timeline** adds an Edit mode with a replacement track and read-only source tracks. It does not resize source or edit blocks in this mode. PlaybackController and PreviewRenderer retain original-preview behavior during this milestone. **Utils** contains shared browser playback bindings and formatting.

The existing Orchestrator exposes `edits.get`, `edits.change`, and `edits.plan` through the shared application envelope. Mutations validate both the edit revision and transcript revision, save attempt artifacts, and commit Title pointers atomically. Failed writes/provider calls keep the prior workspace authoritative. Wording changes/deletion require explicit confirmation before removing dependent dub records; category changes retain dubs. Output pointers are invalidated when the active composition changes. Legacy batch dubbing and patching respect enabled Studio categories, preserving disabled recordings. Older planning/review commands cannot silently replace a Studio edit record.

The default phrase/topic data now live under `config/filters/`; old paths remain available for explicit legacy configuration and as fallback if the new data are absent. New defaults preserve the existing vocabulary. Full edited-audio rendering, reference selection, and take fitting remain part of the later Dub milestone.

### Bright Studio Dub milestone

After verifying Edit View, the owner approved these responsibilities and interaction rules:

- **VoiceReferences** owns named/private segment selections, links, repeat counts, and shared-reference revisions. Its title artifact is `voiceReferences`. **VoiceReferenceBuilder** assembles references from the selected full-quality source track, including bounded padding, joins, and optional repetition. A changed shared reference never changes a saved recording.
- **Dubs** owns a version-2 record with revision, generation settings per edit, all takes, selected take IDs, recording/alignment metadata, and each take's independent pieces. A piece stores movie placement, source trims, speed, fades, automatic level, and user gain. All active pieces are validated against overlap, movie bounds, and ignore regions. Unplaced generated takes retain a proposed arrangement for manual placement. Legacy single-result dubs are adapted without modifying source files.
- **Dubber** coordinates full clean-line generation, forced alignment, waveform construction, per-edit recording copies, and fitting. First generation supplies independent copies to undubbed same-segment edits with compatible references; regeneration creates one take for the requested edit. Existing takes and adjustments are retained. Whole-phrase fitting is default; word fitting uses corresponding/unchanged-word anchors and groups ambiguous runs. Automatic limits retain existing defaults, while manual positive speed is unrestricted. Explicit refitting and word splitting reuse the saved recording without TTS.
- The existing **STT service** adds `stt.align` for forced alignment with supplied text, without loading a speech recognizer. It retains the shared envelope, path validation, one-operation guard, progress, atomic output, and disconnect behavior. **SttClient** exposes that capability.
- **AudioComposer** prepares placement audio and initial volume matching, then delegates complementary mixing to **AudioPatcher**. Both PreviewRenderer's composed windows and `title.patch` use this composer; `title.assemble` consumes the resulting soundtrack. Preview/export signatures include selected active arrangements. Center-channel/stereo behavior is retained; source separation is not added.
- **DubView** owns the take dropdown, generation/settings/placement inspector, shared/private reference panel, audition, and saved-state presentation. **Timeline** extends its shared implementation with a four-track Dub mode, waveforms/aligned words, body movement, trim/scale edges, fade handles, cut tool, and generated-word snapping. Original tracks remain read-only. **PlaybackController** supports revision-bound composed/original preview requests and bounded edit-neighborhood playback.

The existing Orchestrator exposes `dubs.get/change/reference/audition/generate/fit/preview`. Mutations check workspace plus dub, edit, and transcript revisions, save new attempt artifacts, and atomically commit Title pointers. Failed processing/writes retain saved work. Reads and preview remain available during processing. A successfully generated recording that cannot be placed is retained unplaced; the old selection remains active. Explicitly changing upstream wording clears that edit's complete take history after confirmation; unrelated copied recordings remain independent. An ignore region intersecting moved pieces requires scoped clearing. Legacy bulk generation cannot replace a Studio take workspace.

### Node.js application

The owner approved the final Studio Review/export view after verifying Dub. **ReviewView** owns full-movie playback, Original/New comparison, next-dub navigation, a read-only **Timeline** mode, visible change summaries, and export/download status. It reuses **PlaybackController**, **AudioComposer**, and **MovieAssembler**. No additional approval state is introduced. `review.get` reads committed state while export runs; `review.export` checks workspace and dub/edit/transcript revisions, composes and assembles into one new attempt, then atomically publishes output pointers. Failed exports preserve a previous successful export. Download URLs are workspace-bound and available only for the current composition. The MKV keeps copied video, edited/default audio, original audio, subtitles, attachments, and source metadata/chapters through the existing assembler.

The owner subsequently approved the Original Transcript milestone and these extensions:

- **Transcript** represents the working words, stable identities, segments, and ignore sections. It validates word overlap and ownership, anchors nonempty segment extents to words, and applies editing operations to a new validated instance.
- **TranscriptCorrections** retains legacy corrections and provides Storage-backed loading/saving of Studio working snapshots (`schema_version: 2`). Title's `studioTranscript` artifact points to the current working snapshot. Original STT artifacts are retained. Older workspaces are adapted on opening without rewriting their original files; estimated timings are flagged.
- **TranscriptCorrector** computes affected edits/dubs before a Studio mutation. Confirmed dependency removal is scoped; legacy records without word identities use their segment dependency. Independent word edits remain. There is no restore flow for cleared edits/dubs.
- **Transcriber** extracts and recognizes non-ignored audio regions and maps all times back into original movie coordinates, using the unchanged Python STT contract.
- **TranscriptView** owns tools, inspector, autosave presentation, and transcription/restore interaction. **Timeline** owns reusable drawing, selection, scrolling/zoom, dragging, and playhead display. **PlaybackController** owns preview playback, original-time translation, window transitions, and prefetch. **PreviewRenderer** creates cached original MP4 windows through FFmpeg and Storage. These are original-material previews; edited-composition rendering remains part of the later Dub milestone.

The Orchestrator validates workspace/revision, delegates model operations and services, writes attempt artifacts, and atomically commits current artifact pointers through Title. Studio transcript mutations use the existing one-mutation guard; read and independent original-preview requests remain available. Re-transcription commits only after recognition and validation succeed and saves one previous working transcript for explicit restoration. UI undo history is not persisted. Editing/re-transcribing through the older correction/import commands is rejected once Studio owns that working transcript.

Transcript requests use the existing application envelope/schema. `work` identifies the expected active workspace, `revision` detects concurrent changes, `change` names a validated editing operation, `confirmClear` explicitly allows dependent-record removal, and `replace` explicitly allows re-transcription over existing work. Local application error codes `DEPENDENCIES_EXIST` and `REVISION_CONFLICT` do not change Python error contracts. See the protocol README for command details.

- **Configuration** loads settings and supplies them to factories. Paths, model choices, enabled filter categories, and service connection settings belong in configuration rather than being scattered through command-line arguments or modules.
- **Storage** owns filesystem operations and the layout of each title workspace. It receives its settings from Configuration. Persisted data objects use Storage rather than reaching into the filesystem themselves.
- **Persisted data classes** represent each kind of state stored on disk. A title has child data objects for its manifest, transcript, edits, reports, and output information as needed. Each object loads its own state and saves its own changes through Storage.
- **JobQueue** owns the list of `JobTitleRequest` objects and controls which request can advance. It restores its saved queue on startup.
- **JobTitleRequest** represents requested work for one title. It persists its state and contains an ordered list of `JobItem` objects.
- **JobItem** represents one stage of work, such as extraction, transcription, detection and rewriting, dubbing, or assembly. It persists its state and progress so completed work can be skipped and interrupted work can be resumed safely.
- **Pipeline stage classes** perform one stage each. They receive the data objects and service clients they need, update persisted state through those objects, and report outcomes to their JobItem.
- **STT and TTS clients** connect to the Python services over persistent WebSocket connections and use the shared message protocol.
- **Communication** packages and validates messages at connection boundaries. It is used for both the v0 client connection and the model-service connections.
- **WebSocket server** is the front door for client commands and application events. It passes validated messages to the Orchestrator and sends responses and events back through Communication.
- **Orchestrator** interprets commands and coordinates the JobQueue, title data, pipeline stages, review actions, and reports. It does not contain the media-processing implementations.
- **Filter and edit classes** apply configured language categories and create proposed edit records. Categories are data and can be enabled or disabled independently.
- **Review and report classes** manage proposed, approved, rejected, and hand-rewritten edits. Family reports carry a reason and may include a rewritten line. Approved edits are not silently regenerated.
- **Assembly** creates an edited output as a separate artifact while preserving the original.
- **`clients/v0`** is a minimal web-based command sender and event receiver over WebSocket. It has no CSS and does not own processing or persisted state.

### Python services

- **STT** accepts an audio artifact path and transcription options, runs speech recognition and alignment, and writes a transcript artifact.
- **TTS** accepts replacement text, a voice-reference audio path, generation options, and an output audio path, then writes generated audio.
- Services own model execution, not title state, queue scheduling, review decisions, or title workspace records. They validate every incoming request and return a validated result, progress event, or error.

WhisperX is the current STT implementation and Chatterbox is the current TTS implementation from the proof of concept. Implementations sit behind service interfaces so they can be replaced independently. Topic rewriting and deterministic phrase replacement are pipeline responsibilities; the specific provider and deployment details for topic rewriting are configuration and implementation choices to settle.

## Data objects and persistence

Every kind of application data that needs to be stored on disk has a corresponding class. Examples include Title, Manifest, Transcript, Edits, Reports, output metadata, JobTitleRequest, JobItem, and JobQueue state.

Persisted objects own their state. When an object is loaded, it reads its own saved state through a Storage instance configured from the settings passed to its factory. A Title constructs its child data objects, such as its Manifest and Transcript, so code can work with them as objects rather than untracked dictionaries.

Changes to persisted data save through the owning object. For example, assigning a valid value to `title.manifest.season` updates and persists the Manifest. Changes to collections use controlled methods such as `addEdit()` so validation and persistence cannot be bypassed by mutating an exposed array. A save failure must be surfaced to the caller; an unsaved change must not be treated as durable.

The original media remains untouched. Generated transcripts, proposed edits, reports, voice references, intermediate audio, and final outputs live separately in the title workspace. The title's saved record and its child data objects are the source of truth, not a WebSocket connection or in-memory queue alone.

Writes should avoid presenting incomplete artifacts as complete. Large stage outputs are written to a temporary path and moved into their final workspace path only when complete. JobItem state is marked complete only after the expected output is present and validated. Stage operations should be safe to retry after interruption.

## Class construction and contracts

- Classes are the primary units of use. Their methods receive the data and dependencies they need; a module should not reach outside itself for hidden state.
- Each class provides a static `ClassName.fromObject({ ... })` factory. It applies defaults and constructs required child or dependency objects before calling the constructor.
- For custom class instances, `new ClassName(...)` is used only inside that class's `fromObject()` factory. Other code calls the factory.
- Constructors receive explicit arguments and validate required invariants. Mutable properties validate in setters to avoid duplicating the same validation in construction and later updates.
- Use private fields and read-only getters for state that must not be changed directly. Use validated setters or methods for state that can change.
- Plain JavaScript has no compile-time type system. Runtime validation and JSDoc contracts are used at object and service boundaries.
- Defaults live in factories, not scattered through constructors or call sites.

### Example: message data class

This example shows the intended JavaScript shape. The class uses descriptive names internally, while `toObject()` and `fromObject()` map to compact protocol keys. The constructor validates its required state, and `fromObject()` owns defaults and is the only place that constructs the class.

```js
class TranscribeRequest {
    #requestId;
    #inputAudioPath;
    #outputTranscriptPath;
    #language;

    constructor(requestId, inputAudioPath, outputTranscriptPath, language) {
        if (typeof requestId !== 'string' || requestId.length === 0)
            throw new TypeError('TranscribeRequest requestId must be a non-empty string.');
        if (typeof inputAudioPath !== 'string' || inputAudioPath.length === 0)
            throw new TypeError('TranscribeRequest inputAudioPath must be a non-empty string.');
        if (typeof outputTranscriptPath !== 'string' || outputTranscriptPath.length === 0)
            throw new TypeError('TranscribeRequest outputTranscriptPath must be a non-empty string.');
        if (typeof language !== 'string' || language.length === 0)
            throw new TypeError('TranscribeRequest language must be a non-empty string.');

        this.#requestId = requestId;
        this.#inputAudioPath = inputAudioPath;
        this.#outputTranscriptPath = outputTranscriptPath;
        this.#language = language;
    }

    get requestId() { return this.#requestId; }
    get inputAudioPath() { return this.#inputAudioPath; }
    get outputTranscriptPath() { return this.#outputTranscriptPath; }
    get language() { return this.#language; }

    toObject() {
        return {
            id: this.#requestId,
            in: this.#inputAudioPath,
            out: this.#outputTranscriptPath,
            lang: this.#language,
        };
    }

    static fromObject(obj) {
        if (typeof obj !== 'object' || obj === null || Array.isArray(obj))
            throw new TypeError('TranscribeRequest.fromObject() expects an object.');

        return new TranscribeRequest(
            obj.id,
            obj.in,
            obj.out,
            obj.lang ?? 'en',
        );
    }
}
```

In use, Node code passes `TranscribeRequest` instances between JS modules. Communication calls `toObject()` before JSON serialization. On receipt, Communication validates the JSON object and calls `TranscribeRequest.fromObject()` to create the JS instance. Python validates the same compact fields on its side and maps them into its own request representation. A persisted data class follows the same construction and validation rules, with its load/save behavior routed through Storage.

This example illustrates class construction and field conversion; its object shape is not a complete protocol message. Actual transmitted messages must use the envelope below, with request identity on the envelope and operation-specific fields in its data payload. Payload classes and fields are refined during development with the owner involved.

## Message protocol

The browser client, Node.js orchestrator, and Python services use one JSON-based envelope and protocol. The message types differ by operation, but the envelope shape and validation approach are shared.

Inside JavaScript, messages are instances of message classes with descriptive property names. Each message class provides `toObject()` to map its properties to compact JSON keys for transmission, and `fromObject()` to validate received JSON and construct the class. Python validates received JSON on its side and maps it into its own request or result objects. Each side validates messages at its boundary; neither side trusts a parsed JSON payload merely because it is syntactically valid.

### Shared protocol definitions

`src/protocol/v1/` is the single source of truth for the transmitted protocol. Node and both Python services load the same JSON Schema Draft 2020-12 files from the repository. Do not maintain separate copies of the schemas in each service.

- `envelope.schema.json` defines the common envelope and its message types.
- `service.schema.json` defines common service messages, including status and error payloads.
- `stt.schema.json` defines STT request, event, and result payloads.
- `tts.schema.json` defines TTS request, event, and result payloads.

The schemas define required fields, data types, allowed operations, option names, and value constraints. Validation must check both the envelope and the payload appropriate to its operation and message type. Node uses Ajv and Python uses `jsonschema`, configured for the same schema draft. Schema references resolve to the shared local definitions.

Message and payload classes still exist in each language. Schemas define the common wire contract; classes supply private state, getters, behavior, and compact-field conversion. In JS, the envelope's `data` property is an operation-specific class instance. Nested `toObject()` and `fromObject()` conversions preserve that class-based model across serialization.

Configuration supplies selected option values, and JS factories apply defaults before sending explicit requests. The schemas declare allowed values; validators reject invalid values without silently coercing types or inserting defaults. Python must not independently choose different defaults for those requests.

### Approved envelope

Every protocol message has these five required fields:

| JSON key | JS property | Meaning |
| --- | --- | --- |
| `v` | `version` | Protocol version; initially the integer `1`. |
| `id` | `requestId` | Non-empty string identifying one request and all messages associated with it. |
| `t` | `messageType` | One of `req`, `ack`, `evt`, `res`, or `err`. |
| `op` | `operation` | Operation being performed, such as `stt.transcribe`. |
| `d` | `data` | Object containing the operation-specific payload. |

| Message type | Meaning |
| --- | --- |
| `req` | Request work or information. |
| `ack` | Request was validated and accepted; this does not mean the work is complete. |
| `evt` | Progress or another informational event associated with the request. |
| `res` | Successful final result. |
| `err` | Request was rejected or failed. |

All responses and events for a request retain its `id` and `op`. During normal operation a request produces exactly one terminal `res` or `err`; `ack` and `evt` are intermediate messages. A connection loss can prevent a terminal message from reaching Node, so recovery must reconcile state rather than assume failure.

Sender and destination fields are not required in the initial envelope: the WebSocket connection identifies the connected service. Node handles returning messages to the appropriate client. Changes to the envelope or these lifecycle rules are structural changes and require owner approval.

### Payload development and owner involvement

**The envelope and shared-schema structure above are agreed. Exact payload fields remain open for the implementing agents to determine as they develop each service. INCLUDE THE OWNER in the loop on payload additions and changes.**

When adding, removing, renaming, or changing a payload field or option, explain to the owner what is changing, why it is needed, and how it affects the sender and receiver. Do not silently evolve the protocol in an individual service. Agents may work out implementation details within the approved structure, but must keep the owner informed and involved in these contract decisions; structural changes still require approval.

Record each agreed payload definition in the shared schemas and update the corresponding classes, serializers, validators, and documentation on both sides together. This applies to requests, acknowledgments, progress events, results, status data, and errors. The JSON examples below illustrate the intended exchanges; they do not freeze every payload field, option, or value constraint.

### Example exchanges

An STT request carries artifact paths and explicit options. These paths are illustrative; real requests use full paths chosen by Node Storage.

```json
{
  "v": 1,
  "id": "req-42",
  "t": "req",
  "op": "stt.transcribe",
  "d": {
    "in": "C:/library/title-7/dialogue.wav",
    "out": "C:/library/title-7/attempt-1/transcript.json",
    "opts": { "lang": "en", "batch": 8 }
  }
}
```

After validating and accepting the request, STT acknowledges it:

```json
{"v":1,"id":"req-42","t":"ack","op":"stt.transcribe","d":{}}
```

Progress can describe a phase and, when measurable, completed and total units:

```json
{
  "v": 1,
  "id": "req-42",
  "t": "evt",
  "op": "stt.transcribe",
  "d": { "phase": "aligning", "done": 3, "total": 10, "unit": "chunks" }
}
```

Progress counts and their unit are optional as a group. A model call may only report its phase; do not invent percentages when progress is unknown. A successful result is sent after the output file has been completely written and finalized:

```json
{
  "v": 1,
  "id": "req-42",
  "t": "res",
  "op": "stt.transcribe",
  "d": {
    "out": "C:/library/title-7/attempt-1/transcript.json",
    "segments": 842,
    "duration": 5231.614
  }
}
```

A TTS request uses the same envelope:

```json
{
  "v": 1,
  "id": "req-43",
  "t": "req",
  "op": "tts.generate",
  "d": {
    "text": "Unfortunately, no.",
    "ref": "C:/library/title-7/references/speaker-2.wav",
    "out": "C:/library/title-7/attempt-1/edit-42.wav",
    "opts": { "exag": 0.5, "cfg": 0.5 }
  }
}
```

The TTS result reports the finalized output path and useful audio metadata, such as natural duration, sample rate, and channel count. The dubbing stage can handle take selection and fitting generated audio to its edit window.

Error payloads use one shared shape across operations, carrying a machine-readable code, a human-readable message, and an indication of whether retrying the work might succeed. For example:

```json
{
  "v": 1,
  "id": "req-43",
  "t": "err",
  "op": "tts.generate",
  "d": {
    "code": "INPUT_NOT_FOUND",
    "msg": "The reference audio file does not exist.",
    "retry": false
  }
}
```

JobQueue decides whether and when to retry. Shared error-code examples include `INVALID_MESSAGE`, `UNSUPPORTED_VERSION`, `UNKNOWN_OPERATION`, `BUSY`, `INPUT_NOT_FOUND`, and `PROCESSING_FAILED`. Exact payload fields, the error-code list, and handling of messages too malformed to identify a request must be settled in the shared definitions with the owner involved.

### Service lifecycle and recovery

- `service.status` reports service identity, a startup instance ID, state (`loading`, `ready`, `busy`, or `error`), supported operations, and its active request ID if any. Node requests it on connection and reconnection. Exact payload keys remain open as described above.
- Each Python service accepts one active processing request at a time. It rejects additional processing work with `BUSY`; waiting work belongs to JobQueue. Status requests remain available while processing runs.
- JobQueue still coordinates GPU-heavy work across both services, even though both servers can run simultaneously.
- Pause works at saved stage or chunk boundaries: finish the current unit and stop dispatching more. Interrupting a model in the middle of a call is not required initially.
- A dropped connection leaves the processing outcome uncertain. Node checks the service's status and saved artifacts before dispatching a replacement request. Service status is not a durable job database.
- Every retry gets a new request ID and output path so an older attempt cannot overwrite the newer attempt. Node validates an output before adopting it into persisted title state.
- Protocol version `v` and transcript file `schema_version` are independent. Envelope changes must not force regeneration of existing transcripts.

Schema validation checks message structure. Services must also check operational conditions such as input existence and output permissions. Node must validate output artifacts and their association with the requested work before marking a JobItem complete.

Large media and artifacts are not sent inside WebSocket JSON messages. Messages carry commands, options, progress, errors, metadata, and filesystem paths to artifacts. This keeps transport separate from media storage and avoids holding large audio or video payloads in memory for message handling.

## Artifact paths and service communication

The initial service deployment assumes Node.js and both Python services run on the same machine and can access the same title workspace filesystem. Storage creates the workspace and chooses the input and output paths. A service is given only the paths it needs for a request; it reads designated input files and writes designated output files.

For example, an STT request carries an input dialogue-audio path, an output transcript path, and transcription settings. STT writes the transcript and returns a small result containing status, the output path, and useful metadata. A TTS request carries replacement text, a reference-audio path, an output audio path, and generation settings. TTS writes the audio and returns status and metadata. Audio samples, video frames, and complete files are not embedded in the WebSocket messages.

Node owns title and job state. Services do not choose artifact paths or update title records. The Node-side client validates returned paths and metadata before marking a JobItem complete. Services accept the full artifact paths supplied in each request, including paths on external drives, and do not know the title workspace layout. They validate that requested inputs exist and that the output directory is available. Temporary output files are finalized only after a successful write.

If services later run on separate machines, this shared-filesystem assumption must be replaced with an explicit shared storage or file-transfer design. That is not part of the first version.

## Job queue and restart behavior

The JobQueue contains a list of persisted JobTitleRequest objects. Each JobTitleRequest contains an ordered list of JobItems, one for each required stage. A request and its items record enough state to restore the queue after Node.js restarts, continue from the last completed stage, and resume an interrupted stage without treating partial output as complete.

The Orchestrator submits and controls requests through JobQueue. JobQueue owns scheduling policy, including ensuring only one appropriate GPU-heavy task runs at a time. It can continue processing other title requests after one title encounters an error. Pausing stops at a safe stage or chunk boundary, records progress, and leaves the request resumable.

The service connections are transport, not state storage. A dropped connection or restarted service must not erase title state or queue state. A JobItem can be retried using the persisted request and artifact paths.

## Processing and review flow

The intended replaceable stage flow is:

1. Extract audio from the supplied source into the title workspace while retaining the untouched original.
2. Transcribe and align dialogue through the STT service; persist the transcript.
3. Detect language edits using configured categories and available rewrite mechanisms; persist each proposed edit.
4. Present every proposed change for owner review. Store approval, rejection, or hand rewrite in the edit data.
5. Generate replacement audio through TTS for approved edits, using selected voice-reference audio.
6. Assemble a separate output using approved edits and preserve access to the original.

Stages operate on saved title artifacts and data objects so that they can be retried or replaced without restructuring the orchestrator. Visual filtering is deferred. User roles, access control, dashboards, cover art, playback clients, per-viewer settings, richer reporting, and unattended background operation are also deferred.

### Voice reference construction

`VoiceReferenceBuilder` is an importable Node service, also exposed by the `reference` CLI command. It receives source and output paths, an audio track ordinal, and either transcript segment IDs or explicit time ranges. It produces a mono WAV and a `VoiceReference` JSON record of the source, stream, selections, applied boundaries, settings, and duration. The record saves and loads through Storage. Source order is preserved; padding is bounded and overlapping selected intervals are rejected. This service does not identify speakers or make review decisions.

See [the manual commands](src/main/README.md#voice-references) and [testing learnings](testing-learnings.md) for the approved follow-up order. Both dialogue muting and cutting video/audio intervals are wanted eventually as explicit reviewer choices. Detailed removal implementation remains deferred.

### Contextual rewriting and transcript correction

`PhraseReplacer` supplies deterministic detections and candidate wording. `TopicRewriter` receives original dialogue, phrase windows, timing, and configured substitute/lip guidance. It can refine a phrase window or return a whole-line rewrite; `EditPlanner` reconciles these proposals and preserves reviewed edits. Unresolved phrase detections remain explicit warnings. AI response fields are described in the manual commands documentation; the STT/TTS protocol is unchanged.

`TranscriptCorrections` stores validated segment corrections separately from the original transcript, bound to its fingerprint. It saves and loads through Storage and applies its snapshots when the transcript is loaded. Text and boundary changes clear obsolete word alignment unless new words are supplied. `TranscriptCorrector` coordinates correction validation and flags affected saved edits/dubs before committing the correction record. The original transcript and generated media are preserved.

Edits record source-segment fingerprints, and dubs record their producing edit's fingerprint. Corrected source data marks affected edits stale; approved wording and status remain saved but require explicit review of timing before reuse. The manual dub and patch commands reconcile saved source information and reject stale or unverified artifacts. This is stage-level checking; it does not yet provide a job database or automatic regeneration of movie exports.

## Decisions still to settle

The first manually operated server is implemented using `ApplicationServer`, `Orchestrator`, `ServiceProcessManager`, and the persisted `Title` model. It serves the plain `clients/v0` test page and the shared-envelope WebSocket endpoint. Node starts each Python service with its own executable, checks readiness, maintains model-service connections, and shuts down only children it owns. Existing reachable speech services can be attached instead.

This first server handles one open workspace and one active mutation/processing operation. Title records retain artifact pointers, references, and attempt state; each new attempt gets separate output paths. It restores the last workspace and marks interrupted attempts for review, without automatic retries or automatic adoption of uncertain model results. Durable JobQueue/JobTitleRequest/JobItem scheduling remains a later implementation step, preserving their approved responsibilities above. The server allocates artifacts and calls stage classes directly; it does not shell out to the manual CLI.

Application commands and payloads are documented in `src/protocol/v1/app.schema.json` and its README. The envelope and the Python operation contracts are unchanged. The server also checks soundtrack/output fingerprints so that changed edits cannot silently reuse an earlier assembled soundtrack.

The architecture establishes responsibilities and boundaries; it does not yet define every MVP behavior. Before implementing the affected parts, settle:

- The exact set of persisted data classes and the title workspace manifest/record format.
- The concrete first-version title intake and disc-ripping behavior.
- The review interaction and how voice references are selected and stored.
- The exact JobTitleRequest and JobItem fields, retry rules, and pause/resume boundaries.
- The exact payload fields, options, result metadata, progress details, error codes, and validation constraints in the shared schemas. Implementing agents must include the owner in additions and changes; the envelope itself is agreed above.
- Python service startup and configuration details, plus the concrete status payload within the agreed lifecycle.
- The specific topic rewrite provider and configuration.

These decisions must preserve the approved structure. A structural change requires owner approval before code is written.

## Existing transcript compatibility example

This is the transcript format already generated for a title. Transcription can take hours for a movie, so importing and using an existing transcript in this shape is a key compatibility requirement. Do not require regenerating it merely to adopt the new architecture. Preserve segment IDs, timing precision, word-level timing and scores, and speaker confidence when loading and saving this data. This example is included as a temporary reference and may be removed once compatibility is established.

```json
{
  "schema_version": 1,
  "segments": [
    {
      "id": "seg-00000042",
      "start": 141.614,
      "end": 142.374,
      "text": "Unfortunately, no.",
      "words": [
        {
          "word": "Unfortunately,",
          "start": 141.614,
          "end": 142.154,
          "score": 0.908
        },
        {
          "word": "no.",
          "start": 142.214,
          "end": 142.374,
          "score": 0.864
        }
      ],
      "speaker_confidence": 1.0
    }
  ]
}
```
