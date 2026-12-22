# Protocol v1

The five-field envelope and shared-schema layout are approved in `architecture.md` and implemented by Node and both Python services. The shared schemas are authoritative for exact fields and constraints; the overview below describes their purpose. Application commands are documented in the final section.

All messages have `v`, `id`, `t`, `op`, and `d`. `v` is `1`. `id` correlates one request with its replies. `t` is `req`, `ack`, `evt`, `res`, or `err`. `op` names the operation. `d` is its payload. All replies retain the request's `id` and `op`. A processing request receives an `ack` only after validation and acceptance, may receive `evt` messages, and normally ends with exactly one `res` or `err`. A rejected request receives `err` without `ack`.

Both Node and Python validate the envelope first, then validate the complete message against the relevant schema. `service.schema.json` covers `service.status` and the common `ack` and `err` messages. `stt.schema.json` and `tts.schema.json` cover their respective requests, events, and results. The files use JSON Schema Draft 2020-12 and refer to the local `envelope.schema.json`. Validators must resolve these references from the shared `src/protocol/v1` directory. They must not coerce values or insert defaults.

## Operations and payloads

| Operation and type | `d` fields | Proposed meaning |
| --- | --- | --- |
| `service.status` `req` | `{}` | Query service state, including while processing is active. |
| `service.status` `res` | `service`, `instance`, `state`, `ops`, `active` | Service name (`stt` or `tts`), unique startup instance ID, state (`loading`, `ready`, `busy`, `error`), supported processing operations, and active processing request ID or `null`. |
| Processing `ack` | `{}` | The service accepted the request. This is not completion. |
| `stt.transcribe` `req` | `in`, `out`, `opts` | Prepared audio path, unique transcript output path, and explicit options. `opts` contains `lang`, `model`, and `batch`. `lang` is a language code or `auto`; `batch` is a positive integer. |
| `stt.transcribe` `evt` | `phase`; optional `done`, `total`, `unit` together | Phase is `loading_audio`, `transcribing`, `aligning`, or `writing`. Counts are emitted only when actually measurable. |
| `stt.align` `req` | `in`, `out`, `text`, `opts: {lang}` | Force-align supplied known text against generated audio. Uses the same path validation/guard as transcription, without a speech-recognition pass. `lang` is explicit rather than auto. |
| `stt.align` `evt/res` | Same event/result shapes as `stt.transcribe` | Reports loading/aligning/writing; writes aligned words into a new transcript artifact. Service status advertises `stt.align`. |
| `stt.transcribe` `res` | `out`, `segments`, `duration`, `lang` | Final transcript path, segment count, input audio duration in seconds, and resolved language. |
| `tts.generate` `req` | `text`, `ref`, `out`, `opts` | Replacement text, voice reference path, unique output audio path, and explicit options. `opts` contains `exag` and `cfg`. |
| `tts.generate` `evt` | `phase`; optional `done`, `total`, `unit` together | Phase is `loading_model`, `generating`, or `writing`. |
| `tts.generate` `res` | `out`, `duration`, `rate`, `channels` | Final generated audio path, natural duration in seconds, sample rate in Hz, and channel count. Fitting audio to an edit window remains a pipeline task. |
| Any operation `err` | `code`, `msg`, `retry` | Machine code, readable explanation, and whether a later retry might succeed. JobQueue decides whether to retry. |

`service.status` gets a direct `res` or `err`; it does not need an `ack`. It remains responsive during model work. Each service accepts one processing request at a time and rejects another with `BUSY`. The startup `instance` changes whenever the service restarts. `active` is `null` unless a processing request is running; a busy service reports that request's ID.

The proposed error codes are `INVALID_MESSAGE`, `UNSUPPORTED_VERSION`, `UNKNOWN_OPERATION`, `BUSY`, `INPUT_NOT_FOUND`, `OUTPUT_NOT_ALLOWED`, and `PROCESSING_FAILED`. A retryable flag describes possibility, not a command to retry. A request with recognizable `id` and `op` may receive a v1 `err` even if its request version is unsupported. If malformed JSON or a missing/invalid `id` or `op` makes correlation impossible, the service closes that WebSocket connection with a protocol error instead of inventing an ID. Other requests on other connections continue.

## Artifact and recovery rules

Node Storage chooses full input and unique output paths, which may be on external drives. The service checks input existence, requires a preexisting output directory and a new output path, and does not know the title workspace layout. The service writes to a temporary file in the output directory, validates the artifact, and finalizes it before sending `res`. A failed attempt does not present an incomplete file at the final path. Each retry uses a new request ID and output path. Node compares returned paths with its request and validates the output artifact before updating title and JobItem state.

After a disconnect, Node requests `service.status` and examines saved artifacts before it sends replacement work. The service does not maintain a durable job database. Transcript file `schema_version` is independent of protocol `v`; loading existing compatible transcripts must preserve segment IDs, full available timing precision, word scores, and speaker confidence.

## Questions for owner review

1. Should `model` be sent with every STT request, as proposed, or fixed in STT service configuration? The proposal keeps Node Configuration in control of model choice.
2. Are `duration` and resolved `lang` useful STT result fields? They allow Node to check the output against the request and display basic job metadata.
3. Are the error codes and retry meaning sufficient for the first implementation? More specific failures can be added to the shared schema with both sides updated together.

Any payload field change should be recorded here and in the shared schemas, then reflected in both languages' message classes, serializers, and validators. Changing the approved envelope or lifecycle rules requires separate owner approval.
# Node application commands

`app.schema.json` extends the shared schema set for the Node server and its browser/POC clients. The envelope is unchanged. Python services continue validating their existing operations against their original schemas. Application payloads use `ProtocolMessage` and operation-specific data classes in Node; JSON validation happens before messages enter the orchestrator and before they are sent.

## Studio Library commands

Library uses the same envelope and `d: { "result": { ... } }` response wrapper. `library.*` payloads are validated by `app.schema.json`; Python contracts are unchanged. Paths refer to the server filesystem, not uploaded browser files. The Studio client is served at `/`, and the prior processing client at `/legacy`.

| Operation | Request `d` | Result |
| --- | --- | --- |
| `library.list` | `{}` | `titles` summaries, configured `workspaceDirectory`, and `selectedWork` (current server workspace or null). Available while processing is busy. |
| `library.inspect` | `input` video path | Resolved `input`, duration in seconds or null, and `tracks`: zero-based audio `index`, absolute stream `streamIndex`, codec, channels, language, and name. Requires video and audio streams. |
| `library.add` | Either `input` and optional zero-based `track` (default 0), or `work` for an existing title workspace | `title` summary and `duplicate` boolean. A new video gets a separate generated workspace. Does not select the title or start processing. Workspace registration requires `title.json`. |
| `library.open` | Registered title `id` | `title` summary after restoring the workspace and persisting its last-opened time and server selection. A missing source fails without changing the active title. |

Each title summary includes `id`, `work`, `addedAt`, `lastOpenedAt`, `name`, `input`, `track`, `status`, `issue`, and `lastActivity`. `input` and `track` may be null when the workspace is unavailable; `lastOpenedAt` and `issue` may also be null. Status describes available artifacts or an availability/processing problem; it is not an approval or freshness guarantee. The library stores workspace registration metadata; the workspace title record remains authoritative for title contents. Duplicate registration returns the existing entry. Save failures return the common error and never report success; uncertain disconnected operations must be reconciled with `library.list` before retrying.

Inspect/add/open share the existing single-operation mutation guard. List uses bounded per-title summaries and does not embed transcripts or recordings. UI search filters the returned list locally.

## Studio Transcript commands

These application operations retain the same envelope. All require `work`, the expected current title workspace, so a request from an old view cannot affect a different active title. Mutations also require the last observed nonnegative integer `revision`. A conflicting revision returns the application-only `REVISION_CONFLICT` code; the client must reload rather than blindly replaying changes. Python contracts are unchanged.

| Operation | Request `d` | Result |
| --- | --- | --- |
| `transcript.get` | `work` | `title: {work,name}`, full working `transcript`, `hasTranscript`, `hasBackup`, last transcript error or null, and `active` operation or null. Available while processing. |
| `transcript.preview` | `work`, `time` in movie seconds | Original preview window `start`, `duration`, `movieDuration`, and registered media `url`. Available independently of mutations. The URL is scoped to the active workspace and supports byte ranges. |
| `transcript.change` | `work`, `revision`, `change`, optional `confirmClear` | Updated working snapshot, plus an optional broad downstream warning. |
| `transcript.transcribe` | `work`, `revision`, optional `replace`, optional `confirmClear` | Updated snapshot after successful recognition/validation. `replace: true` is required over an existing transcript. Retains one prior working transcript, without restoring any cleared edits/dubs. |
| `transcript.restore` | `work`, `revision`, optional `confirmClear` | Restores the previous working transcript at a new revision, with the usual dependency checks. |

`change` is a discriminated object with a `type`: `addWord` (`text,start,end`), `updateWord` (`id` and changed `text,start,end`), `deleteWord` (`id`), `addSegment` (`start,end`), `fillSegment` (`id,text`), `deleteSegment` (`id`), `mergeSegments` (`id,otherId`), `splitSegment` (`id,time`), `resizeSegment` (`id,edge,time`, edge `start`/`end`), `addIgnore` (`start,end`), `updateIgnore` (`id,start,end`), or `deleteIgnore` (`id`). Word text contains one word; `fillSegment` is the explicit whole-line shortcut for an empty segment. Server validation enforces finite in-movie ranges, no word/segment overlap, no orphan words, word-anchored nonempty segment edges, and non-overlapping ignore sections.

The working transcript snapshot has `schema_version: 2`, `duration`, `revision`, `segments`, and `ignoreSections`. Segments retain their IDs and words have stable `id` values. Estimated source timing has `timingEstimated: true`. Older source artifacts keep their original schema and are not rewritten.

When dependent edits/dubs would be removed, the server returns application-only `DEPENDENCIES_EXIST` before changing the workspace. The browser asks the user, then submits a fresh request with the same expected revision and `confirmClear: true` if confirmed. A concurrent change still fails revision validation. These two additional error codes are scoped to the app schema, not added to Python service errors.

Transcription reports the existing phase event shape, including `preparing_audio` with real region counts and speech-service phase events. Long-running requests continue across browser disconnects, are not automatically retried, and are reconciled through `transcript.get`. The page blocks editing during transcription. Server restart marks an unfinished attempt interrupted and keeps the previous committed state.

StudioConnection supports progress callbacks and disables its terminal-response timeout for transcription and preview rendering. Autosave commits one operation after text debounce, timing change, or drag release; the empty-segment text shortcut commits on leaving its field. Title artifact pointers commit only after all new working artifacts are saved.

## Studio Edit commands

These commands use the existing five-field envelope, application schema, progress shape, and result wrapper. `edits.get` requires `work` and remains available while processing. Mutations require `work`, the current edit `revision`, and `transcriptRevision`. Either revision changing returns `REVISION_CONFLICT`; a client must reload rather than overwrite a newer view.

| Operation | Request `d` | Result |
| --- | --- | --- |
| `edits.get` | `work` | Title summary, working transcript, Studio edits, category definitions, active planning flag, and last edit-operation error or null. |
| `edits.change` | `work`, `revision`, `transcriptRevision`, `change`, optional `confirmClear` | Updated Edit snapshot and `createdEditId` for a newly created edit, or null. |
| `edits.plan` | `work`, `revision`, `transcriptRevision`, optional `useAi` (default true) | Updated Edit snapshot after incremental detection/rewriting. Existing edits remain unchanged. `useAi: false` provides explicit phrase-table suggestions with warnings for manual testing/fallback. |

`change.type` is `add` (`segmentId`, `scope` words/segment, consecutive `wordIds` for word scope, optional `replacement`/`categories`), `update` (`id`, changed `replacement` and/or `categories`), `delete` (`id`), or `setCategories` (`enabledCategories`). The server derives source timing and rejects timing fields, cross-segment/nonconsecutive word ranges, empty replacement wording, and overlapping word ownership. New manual wording defaults to the original selected text and category Manual. Whole-segment scope binds all source words. Disabled edits keep reservations.

Studio edits have `schema_version: 2`, `revision`, `enabledCategories`, `planningWarnings`, and `edits`. Each edit includes source `segmentId`, `wordIds`, `scope`, start/end, original wording, replacement text, categories, stable edit identity, and warning/provenance fields. Snapshot entries additionally derive `enabled`; that value is not a client-controlled setting. Category IDs are strong, mild, religious, topic (Sexual content), and manual. Any enabled assigned category enables an edit. Manual edits may carry several categories. Existing legacy records are adapted without rewriting original files; rejected legacy edits are not silently activated.

Wording changes and deletion return `DEPENDENCIES_EXIST` before committing when dependent dubs exist. Only explicit retry with `confirmClear: true` clears those dub records. Reclassification/category toggles preserve recordings. Current output pointers are invalidated only if the active edit composition changes. Active category settings are also honored by legacy dubbing/patching.

Automatic planning uses configurable segment batches and emits real batch counts in phase events. Model requests include full original segment context, stable word IDs/times, phrase suggestions, fixed existing wording, occupied words, and selected categories. Model proposals identify consecutive source words or a whole segment; they never select filesystem output paths or supply trusted timestamps. Invalid/conflicting proposals and unresolved detections are recorded as warnings, not approval states. All existing edits, including disabled edits, are retained. Planning/provider failures and failed final saves preserve the previous committed state. Work is not automatically replayed after reconnect.

## Studio Dub commands

`dubs.get` requires `work`. All other Dub requests require `work`, dub `revision`, `editRevision`, and `transcriptRevision`. Stale state returns `REVISION_CONFLICT`; requests are not replayed after disconnect. Read and preview requests remain available while processing. Operation names remain lowercase under the unchanged envelope.

| Operation | Additional request fields | Result |
| --- | --- | --- |
| `dubs.get` | None | Edit/transcript snapshot, version-2 dubs with all take identities/arrangements, selected-take words/waveform, references/selections, merged neighborhoods, defaults, active operation, last error. |
| `dubs.reference` | `change` | Updated snapshot. `select` has `editId,segmentIds,repeat`; `name` has `editId,name`; `use` has `editId,referenceId,link`; `unlink` has `editId,keep`. Linked selections update their shared reference. |
| `dubs.audition` | `editId` | Updated snapshot plus registered `auditionUrl`. Builds the selected/repeated reference and records its assembled duration. |
| `dubs.generate` | `editId` | Updated snapshot plus `generatedEditIds`. First generation copies one synthesized/aligned clean line to compatible undubbed same-segment edits; regeneration affects one edit. Incompatible explicit references are preserved for separate generation. |
| `dubs.change` | `change` | Updated snapshot. Types are `settings` (`editId,settings:{fit,exag,cfg}`), `take` (`editId,takeId`), `block` (`editId,blockId` and changed placement fields), `place` (`editId` and placement fields for an unplaced take), `split` (`editId,blockId,time`), or `delete` (`editId,blockId`). |
| `dubs.fit` | `editId,mode` | Refit selected recording with `phrase`, `words`, `pieces`, or `segment`, without TTS. Old takes remain unchanged. Conflicting fits reject without committing. |
| `dubs.preview` | `time,mode` (`original`/`new`) | Cached MP4 window with original-movie `start,duration,movieDuration,url`. New mode uses selected active pieces and the export composer. |

Placement fields are `start,sourceStart,sourceEnd,speed,fadeIn,fadeOut,gain`. Manual speed is finite and positive with no automatic tempo cap. Server validation rejects source-bound violations, invalid fades, ignore overlap, and active-piece overlap. Shortening a piece can proportionally shrink its fades. Cuts preserve shared recording identity and meet at their source/movie boundaries. Initial matched level is retained through cuts; gain is a separate user multiplier.

Dub workspace records have `schema_version:2,revision,dubs`. Each edit retains all takes and a selected ID; takes keep immutable full-line recordings, text, alignment, reference/settings provenance, waveform, and their own mutable piece arrangements. Regeneration appends. A valid recording that cannot be placed is stored with `unplacedBlocks`; the old selection remains active until the reviewer selects/places it. Snapshot timing/reference notices are advisory. Disabled categories retain all takes and do not contribute to composition. Missing/unplaced dubs retain original audio in preview; final patch still requires a placed dub for each enabled edit.

Media URLs use registered `key=take&id=TAKE_ID&work=...` and `key=referencePreview&id=AUDITION_ID&work=...`; composed windows use `key=preview`. No command accepts a client-selected media/output path. Mutations save new attempt artifacts and atomically commit pointers. Failed generation/alignment/write does not replace saved work. Confirmed upstream clearing removes the affected edit's complete take history while independent recordings survive. Shared-reference selection changes preserve recordings and supply a reference-changed notice.

## Application processing commands

Studio Review adds `review.get` (`work`) and `review.export` (`work,revision,editRevision,transcriptRevision`) under the same envelope. Both return the Dub snapshot plus `outputCurrent,outputUrl,exportError` and the export `active` flag. Get remains available during export. Export reports `composing_soundtrack`, `assembling_movie`, and `saved`; no timed-out request should be automatically replayed. It validates placed dubs for enabled edits, writes a separate attempt, and commits all output pointers only after assembly succeeds. `key=reviewExport&work=...&download=1` serves only the current composition from the active workspace. Original/New preview continues using revision-bound `dubs.preview` with no neighborhood range in the Review client.

Connect to `ws://127.0.0.1:8787/ws`. Every accepted request produces `ack`, optional phase `evt` messages, and one terminal `res` or `err`, retaining its `id` and `op`. Successful application responses use `d: { "result": { ... } }`. Errors keep the common `code`, `msg`, `retry` shape. Use fresh IDs per connection; duplicate IDs close the connection because their outcomes would be ambiguous. Work continues if its client disconnects.

| Operation | Request `d` | Result |
| --- | --- | --- |
| `app.status` | `{}` | Active request, speech-service status/ownership, startup recovery error if any. |
| `title.open` | `work`, optional `input`, optional zero-based `track` | Opens/creates a persisted title; `input` is required for a new workspace. |
| `title.get` | Optional `transcriptOffset`, `editOffset` (default 0), `limit` (default 30, maximum 100) | Current title metadata, bounded corrected transcript/edit pages, dubs for the edit page, and whether the saved output is current. |
| `title.extract` | `{}` | Extract selected audio track into new artifacts. |
| `title.transcribe` | `{}` | Transcribe extracted dialogue; refuses to replace an existing transcript. |
| `title.import` | `kind` (`transcript` or `reference`), `path` | Validate/copy a transcript or build an imported voice reference. |
| `title.plan` | Optional booleans `ai`, `topics` (both default true) | Plan contextual edits or table-only suggestions. |
| `title.correct` | `corrections` array of `segmentId` and changed `text`, `start`, `end`, or `words` | Save separate transcript corrections and flag affected edits/dubs. |
| `title.reference` | `segmentIds` or `ranges` (exclusively), optional `name` | Build/register a voice reference. |
| `title.review` | `editId`, `status` (`approved`/`rejected`), optional `replacement`, `start`, `end`, `referenceId` | Save review. Stale approvals require explicit timing. `referenceId: null` clears a per-edit override. |
| `title.dub` | Optional `referenceId` for the default voice | Generate approved dubs; each edit may override the reference. |
| `title.patch` | `{}` | Verify dub/edit fingerprints and patch a new soundtrack. |
| `title.assemble` | `{}` | Verify the patched soundtrack is current and assemble a separate movie. |

Mutations return the same snapshot shape as `title.get`, starting at offset 0. Transcript pages include `totalSegments`, `offset`, and `limit`; edit pages include `totalEdits`, `offset`, and `limit`. Title metadata contains the latest 20 operations plus `totalOperations`; full operation history remains in `title.json`. Complete transcript files and audio/video samples are not embedded in the protocol. The server reserves artifact paths; clients never invent model output paths. Data paths are on the server machine. Media is served separately at `/media?key=source`, `output`, `originalAudio`, `dialogueAudio`, or `patchedAudio`; `key=reference&id=...` and `key=dub&id=EDIT_ID` address registered audio. These routes support byte ranges and `download=1`. They do not accept arbitrary filesystem paths.

Example:

```json
{"v":1,"id":"open-1","t":"req","op":"title.open","d":{"work":"C:/Movies/test-work","input":"C:/Movies/test.mkv","track":0}}
```

The first server has one open title and one active mutation/processing request. Additional work receives `BUSY`; status/snapshot requests stay available. This is a manual testing bridge to the approved durable queue design, not an implementation of that queue. No requests are automatically retried after disconnect or restart.
