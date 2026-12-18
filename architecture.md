# Becker Bright Architecture

## Purpose and direction

Becker Bright processes one movie or one episode at a time, proposing language edits for a person to review and producing a separate edited output. The original media is preserved. The system is designed to resume work after a stop or restart, and a failure on one title must not prevent other titles from being processed.

The application runtime and orchestrator are Node.js plain JavaScript. Python is used for the local speech-to-text (STT) and text-to-speech (TTS) model services. TypeScript is not used. Classes are the main units of use; factories construct them with their dependencies, and the entry script remains thin.

The main structural decisions in this document have been approved. Details marked as not yet settled must be decided before the corresponding behavior is implemented.

## Project layout

```text
root/
  src/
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
      modules/                 JavaScript classes and modules
      server.js                application entry point
  readme.md
  agents.md
  architecture.md
  ...
```

The STT service is the replacement name for the old proof-of-concept ASR environment. The two Python environments are independent and can run at the same time as the Node.js application. Environment folders are local runtime artifacts, not source code to check in.

## Responsibilities

### Node.js application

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

## Message protocol

The browser client, Node.js orchestrator, and Python services use one JSON-based envelope and protocol. The message types differ by operation, but the envelope shape and validation approach are shared.

Inside JavaScript, messages are instances of message classes with descriptive property names. Each message class provides `toObject()` to map its properties to compact JSON keys for transmission, and `fromObject()` to validate received JSON and construct the class. Python validates received JSON on its side and maps it into its own request or result objects. Each side validates messages at its boundary; neither side trusts a parsed JSON payload merely because it is syntactically valid.

The transmitted JSON uses short, documented keys to keep messages compact. For example, the protocol may use `v` for version, `id` for correlation, `op` for operation, and `d` for data. These are examples, not a finalized field list. Message operations, required fields, progress events, error shape, and version behavior must be documented before implementation.

Large media and artifacts are not sent inside WebSocket JSON messages. Messages carry commands, options, progress, errors, metadata, and filesystem paths to artifacts. This keeps transport separate from media storage and avoids holding large audio or video payloads in memory for message handling.

## Artifact paths and service communication

The initial service deployment assumes Node.js and both Python services run on the same machine and can access the same title workspace filesystem. Storage creates the workspace and chooses the input and output paths. A service is given only the paths it needs for a request; it reads designated input files and writes designated output files.

For example, an STT request carries an input dialogue-audio path, an output transcript path, and transcription settings. STT writes the transcript and returns a small result containing status, the output path, and useful metadata. A TTS request carries replacement text, a reference-audio path, an output audio path, and generation settings. TTS writes the audio and returns status and metadata. Audio samples, video frames, and complete files are not embedded in the WebSocket messages.

Node owns title and job state. Services do not choose arbitrary workspace paths or update title records. The Node-side client validates returned paths and metadata before marking a JobItem complete. Services validate that requested inputs exist and that output paths are within the workspace or output area assigned for that request. Temporary output files are finalized only after a successful write.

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

## Decisions still to settle

The architecture establishes responsibilities and boundaries; it does not yet define every MVP behavior. Before implementing the affected parts, settle:

- The exact set of persisted data classes and the title workspace manifest/record format.
- The concrete first-version title intake and disc-ripping behavior.
- The review interaction and how voice references are selected and stored.
- The exact JobTitleRequest and JobItem fields, retry rules, and pause/resume boundaries.
- The exact JSON envelope keys, operations, result and progress messages, errors, and validation rules.
- Python service startup, health checking, and configuration details.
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
