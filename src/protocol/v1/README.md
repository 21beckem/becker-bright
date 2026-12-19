# Protocol v1 payload proposal

**Status: draft for owner review.** The five-field envelope and shared-schema layout are already approved in `architecture.md`. The payload fields and rules below are proposed decisions. No service or Node implementation uses them yet.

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
