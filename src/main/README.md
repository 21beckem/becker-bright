# Manual Node processing

Run `npm start` from the repository root, then open [Bright Studio](http://127.0.0.1:8787). The first Studio view is Library. The existing [processing test page](http://127.0.0.1:8787/legacy) remains available; the server invokes the classes below directly. The CLI remains available for individual tests.

## Studio Library

Library can run independently of the speech services: use `npm run start:node` for Library-only testing. Node and FFprobe on `PATH` are required to validate video files. Adding a title does not start processing.

1. Click **Add title**, enter the full path of an existing video on the server computer, and click **Check video**. Quoted paths copied from Explorer are accepted.
2. Select the audio track and click **Add to library**. Repeat for your second video.
3. Click either title name to open its workspace. The side panel shows the original path, audio-track number, workspace path, and last-opened time. Search filters by title name.
4. To register existing work, choose **Existing workspace** and enter the folder containing its `title.json`. This preserves its saved artifacts. Bare CLI folders without a title record can first be opened through the processing test page with their source video and correct audio track, creating the title record.
5. Refresh the page and restart the server. Registered titles, their identifiers, and last-opened times persist. The last selected title is restored when its workspace is available.

The index is `library.json` in the configured `stateDirectory` (default `work/server`). New title folders go under `workspaceDirectory` (default `work/titles`). Originals stay in their original locations. Paths refer to the server machine; this milestone uses path entry rather than uploading movie files. Duplicate workspaces and repeat imports of the same source/audio-track pair return the existing entry.

Missing sources/workspaces remain in the list with an availability message; reconnect the drive or restore the path and click **Refresh**. A failed open preserves the current selection. Save and connection failures appear above the list. If registration created a workspace but the library index could not be saved, the error includes that workspace path so it can be registered after resolving the disk problem. Disconnected requests are never automatically retried.

Opening a Library title enters Original Transcript or its most recently used editing view in this browser. Edit and Dub are available after selecting a title. Review remains disabled until its implementation milestone. Cover art and disc intake remain deferred.

Verification: `node src/main/tests/library.test.js` generates two tiny videos and exercises actual FFprobe, registration, track selection, duplicate detection, workspace preservation, unavailable files, corrupted indexes, simulated disk-full failures, the WebSocket protocol, and server restart. Fixtures use temporary folders and do not alter your library.

## Studio Original Transcript

Restart the server after updating, then open a title from Library. Use `npm start` (or `begin.bat`) for transcription with the supervised Python speech service. `npm run start:node` supports manual editing and previews, and transcription if an STT service is already running separately. FFmpeg/FFprobe must be on `PATH`.

- **Preview:** Play/Pause, ±5 seconds, click the timeline ruler, or enter a movie position in seconds and click Go. Time displays are original movie timestamps. The server renders browser-playable original windows using the title's selected audio track; first playback/seeking may briefly show Preparing preview. The next window is prefetched during playback. `previewWindowSeconds` config defaults to 90. Previews are cached separately under the title's `previews` folder.
- **Manual words:** Click Add word at the playhead, or click/drag an empty part of the word track, then type its text. Each block contains one word; adding/removing separate words is manual. Text autosaves after a short pause. Select a word for precise start/end values, or drag its edges on the timeline. Words cannot overlap.
- **Segments:** A word automatically joins its enclosing segment or creates its own segment. Nonempty segment boundaries follow the first/last word. Empty segments remain valid placeholders. Add an empty segment, type a whole line in its inspector, and leave the field to create evenly spaced estimated word blocks. Drag segment edges to transfer whole words, use the plus controls, or drop a segment onto another to merge. Split at playhead uses the next word start. No word is orphaned. Empty-segment timing is editable directly; nonempty timing snaps to word boundaries. Shrinking transfers released words to a neighbor or creates a segment to retain them.
- **Ignore:** Add an ignore section at the playhead or drag on the ignore track. Edit its numeric times or drag its boundaries. Ignore sections cannot overlap segments or each other. Transcription receives only non-ignored audio, with results mapped back to movie time. Ignore does not cut or mute the original movie.
- **Transcription:** Transcribe extracts the selected audio automatically and runs the existing speech service. A gray progress overlay locks this view. Re-transcription asks before replacement and retains one previous working transcript, including manual corrections and ignore sections, available through Restore previous transcript. Failed or interrupted work does not replace the saved transcript. On reconnect, the page checks ongoing work rather than replaying the request.
- **Saved work:** Autosaves use a title identity and expected revision. Conflicting requests require reload. Save errors remain visible and do not claim success. Navigation flushes pending edits. Invalid/unsaved fields must be corrected or explicitly discarded with Reload; browser navigation warns about pending work. The original transcript is preserved; a separate working transcript has stable segment/word identities. Missing or overlapping source timing is visibly marked as estimated for correction.
- **Dependencies:** A change that removes the validity of existing edits/dubs asks before clearing them. Confirmed clearing removes dependent records from the active workspace without a restore feature, preserves unrelated word edits, and invalidates dependent output pointers. Other dubs/references may produce a broad listening warning. Transcript replacement recovery contains transcript data only, not removed edits or dubs.

Suggested manual check: create a word, adjust its timing, add/fill an empty segment, merge/split segments, add an ignore region in a gap, reload, transcribe, then re-transcribe and restore. Check that the preview and moving playhead agree, and that the same words/timing return after restarting the server. Automated checks: `node src/main/tests/transcript-studio.test.js`; these use real FFmpeg and a fake speech client. Real recognition quality still needs a listening check.

## Studio Edit View

Restart the server and refresh Studio after updating, select a title, then choose **Edit**. Preview remains original audio during this milestone. Generation and audible replacement fitting belong to Dub.

- Click a pencil on an available word or segment to create a replacement block. For a phrase, select its first word and Shift-click the last word in the same segment, then click **Create edit**. Source-word buttons in the inspector support the same selection. Covered words and whole segments with existing word edits have no available pencil. Disabled edits still reserve their source words.
- A manual edit starts with the original wording in the **Manual** category. Enter replacement dialogue in the inspector; it autosaves after a short pause and may contain multiple words. The source text/timing is read-only and edit blocks cannot be resized. Empty replacement text is rejected. Delete an edit to choose a different source span.
- **Enabled categories** control automatic detection and which saved edits apply. Strong language, Mild language, Sexual content, and Manual start enabled; Religious language starts off. Assign one or more categories to each edit. Any enabled assigned category enables that edit. Turning categories off preserves saved edits and generated recordings; turning them back on restores their use. `studioEditCategories` config supplies defaults for new workspaces.
- **Run automatic editing** receives original dialogue and fixed existing replacements, uses phrase suggestions in context, and adds only replacements that do not overlap saved work. It processes configurable batches (`editPlanningBatchSegments`, default 60). Existing manual/automatic/disabled edits are preserved on reruns. Source detections left unresolved and conflicting/invalid AI proposals appear in Warnings. Warnings do not impose an approval gate.
- Changing wording or deleting an edit asks before clearing its dependent dub records. Category changes preserve audio. Transcript changes continue to use scoped clearing; whole-segment edits depend on the whole segment, and adding a word inside an edited phrase invalidates that phrase's coverage. Unrelated word edits remain.
- Edits persist in the title workspace and use both transcript and edit revisions to reject stale requests. **Reload** can discard unsaved text after confirmation. A failed save or provider request preserves the last saved work. Automatic work continues after browser disconnect; reconnect checks saved state instead of replaying requests.

Filter vocabulary and topic files now default to `config/filters/swears.json` and `config/filters/topics.txt`. Existing explicit `phraseTablePath`/`topicsPath` overrides are still honored; old-scripts copies remain for legacy compatibility. The default vocabulary was copied unchanged. Use the existing rewrite-provider configuration for actual automatic editing. Tests and browser verification use a fake provider and do not establish real wording quality.

Suggested check: create a word edit and a Shift-selected phrase edit, change wording/categories, turn a category off/on, reload, run automatic editing twice, and verify saved manual wording remains. Also create a whole-segment edit in a separate segment and confirm its source words become unavailable for new edits. Automated checks: `node src/main/tests/edit-studio.test.js`.

## Studio Dub View

Restart with `npm start` (or `begin.bat`), refresh Studio, open a title, and choose **Dub**. Both supervised speech services are needed: TTS generates the line and STT force-aligns its known text without re-transcription. Restart any separately running older STT service so it supports `stt.align`.

1. Select an edit and open **Reference**. Choose original segment lines or **Use current segment**. Audition the assembled reference; Repeat is a count. Typing a new name and leaving the field saves/links it. Existing names offer linking or a private copy; the lit link offers clear/private-copy unlinking. Shared selection changes preserve generated audio with a reference-changed notice.
2. Click **Generate**. First generation synthesizes the full clean line once, aligns it, and copies the full recording into independent sources for compatible undubbed edits in the same segment. Unassigned siblings receive private reference selections. Different explicit references are respected. **Regenerate** creates one take for that edit only. The dropdown restores old takes and their arrangements.
3. Listen to **New audio** and compare **Original audio** at the same position. Missing/unplaced dubs play original audio. Server windows use the export composer, pause while refreshing, and stop at neighborhood breaks. Previous/Next jumps between merged neighborhoods (30 seconds each side, expanded to segment boundaries).
4. Drag a dub body to move it. **Trim** changes source boundaries; **Scale** changes speed. Fade dots/numeric fields adjust complementary original/dub fades. Word snap attracts edges to generated-word boundaries. Numeric speed accepts any finite positive value, independently of automatic fitting limits. Volume multiplies the initial matched level.
5. **Split at playhead** or **Cut** creates pieces sharing the recording. **Split into word pieces**, phrase/word-target refits, and **Fit full segment** explicitly replace only this take's arrangement without generating speech. A full-segment fit may conflict with another dub; resolve that yourself. Trims stay inside the recording. There is no persisted undo.
6. Active pieces cannot overlap; rejected adjustments preserve saved state. If a new recording cannot be placed at default speed, it is kept **unplaced** while the previous take remains selected. Select it and adjust start/speed to place it. Regeneration never removes old takes.
7. Reload/restart to check persistence. Upstream wording/dependency changes confirm before clearing the affected edit's take history. Unrelated takes survive; category changes retain recordings. Supported surround sources replace the center channel. Stereo also fades music/effects mixed into its channels; source separation is not included.

Verification: `node src/main/tests/dub-studio.test.js` uses real FFmpeg, fake speech generation/alignment, actual WebSocket commands, and isolated movies. It covers independent sources/regeneration, take restoration, references, fitting/cuts, overlap/revision protection, unplaced takes, failures/restart, preview/export consistency, and disconnect recovery. Python STT tests cover forced alignment without recognition. Actor likeness, delivery, and real alignment quality need the owner's listening check. Tests make no paid AI calls.

## Studio Review and export

Restart the server and refresh Studio, select a title, and choose **Review**. The large preview plays the whole movie with selected takes in enabled categories. Original/New retains movie position. **Skip to next dub** appears when the next dub is over ten seconds away and lands five seconds before it; the page indicates when no edits remain. Click the read-only timeline or a change summary to seek. There is no save/approval button.

**Export movie** creates a new MKV in a separate workspace attempt, using the same composer as preview. Video is copied, edited audio is default, and original audio is included as another track. The existing assembler retains subtitles, attachments, metadata, and chapters. Missing placed dubs for enabled edits must be completed before export; preview still plays original dialogue there and shows the missing count. Disabling all categories exports unchanged dialogue.

When export finishes, **Download MKV** becomes available. Refresh/reconnect checks server state without replaying export; work continues after disconnection. Editing the composition hides stale download links. Failed export preserves the last successful artifact. Source media is never overwritten. Verification: `node src/main/tests/review-studio.test.js` exercises real composition/assembly, original preservation, revisions, restart, stale downloads, and failure recovery with isolated test movies.

## Processing commands

The Studio dubbing workflow above is independent of these older batch commands.

Node 22 and FFmpeg/FFprobe on `PATH` are required. Services are importable classes in `modules/services/`; `cli.js` provides manual commands. All paths supplied to Python services must be absolute. Use a separate `--work` folder for each title.

```
node src/main/cli.js extract --input C:\movie\clip.mkv --work C:\movie\work
node src/main/cli.js transcribe --input C:\movie\work\dialogue.wav --work C:\movie\work
node src/main/cli.js plan --transcript C:\movie\work\transcript.json --work C:\movie\work
```

`phrase` and `topic` run those services separately and write `phrase-edits.json` and `topic-edits.json`. `plan` combines phrase detection with contextual AI rewriting. For AI rewriting, copy the root `.env.example` to `.env` and replace the placeholder with your Gemini key. The `.env` file is ignored by Git. Set `--topics false` on `plan` to disable topic detection while retaining AI refinement of phrase suggestions. Set `--ai false` for table-only suggestions without contacting AI.

Review `edits.json`. Accept each edit with the review command (substitute its actual ID):

```
node src/main/cli.js review-edit --edit EDIT_ID --status approved --work C:\movie\work
```

Use `--status rejected` to reject it, or `--replacement "Your corrected dialogue."` to choose different wording. Then:

```
node src/main/cli.js dub --edits C:\movie\work\edits.json --audio C:\movie\work\original.wav --reference C:\movie\voice.wav --work C:\movie\work
node src/main/cli.js patch --audio C:\movie\work\original.wav --dubs C:\movie\work\dubs.json --work C:\movie\work
node src/main/cli.js assemble --input C:\movie\clip.mkv --audio C:\movie\work\patched.wav --output C:\movie\clean.mkv --work C:\movie\work
```

Configuration can be supplied with `--config path.json`; it overrides the defaults in `Configuration.js`. Each service has a `fromObject()` factory and can be called directly from Node.

## Contextual rewriting and review

AI receives the original transcript plus marked phrase windows, table suggestions, categories, and durations. Table suggestions are optional wording; AI may refine a marked window or replace its whole line. Whole-line rewrites retain the categories of their phrase matches. The prompt asks for natural grammar, similar syllables/stress/rhythm, and similar mouth sounds where practical. This is text guidance, not measured lip synchronization or emotion transfer.

`rewriteSubstituteGuidance` config controls substitute vocabulary. Its default acknowledges the owner's suggested "shoot" without treating every minced oath as acceptable. `geminiModel` selects the provider model. Provider calls and the existing credential loader are unchanged.

The AI reply retains `id`, `replacement`, and `reason`, and now supports `scope` (`phrase` or `line`), `suggestionIndex` (the supplied phrase-window index), and a boolean `topic` flag for category attribution. These are AI response fields, not additions to the STT/TTS WebSocket protocol. Unknown segments, invalid windows, and duplicate responses fail validation before saving.

Saved edits now include `sourceFingerprint`. Unresolved detections include `unresolved` and `warnings`: missing AI responses, remaining table matches, or table-only suggestions require explicit review. No deterministic replacement pass overwrites AI wording. The `review-edit` command records the owner's decision and clears these warnings. Changing only `status` in JSON cannot approve an unresolved or stale edit.

Planning preserves approved/rejected edits. A source change flags saved edits as `stale`, preserving their wording and status for review. To approve a stale edit, supply the intended window explicitly in source seconds:

```
node src/main/cli.js review-edit --edit EDIT_ID --status approved --start 12.5 --end 14.2 --replacement "It is really cold." --work C:\movie\work
```

Legacy edit files without a recorded source require `--transcript C:\movie\work\transcript.json` when reviewed. Their timing must be explicitly confirmed because the old record cannot prove which transcript it used. Existing old dub records without edit fingerprints must be regenerated once before using the guarded `patch` command.

## Transcript corrections

Write a changes file, for example `changes.json`:

```json
{
  "corrections": [
    { "segmentId": "seg-00000003", "text": "It is damp and cold.", "start": 12.5, "end": 14.2 }
  ]
}
```

All fields except `segmentId` are optional; include at least one of `text`, `start`, `end`, or `words`. Times are seconds in the original audio timeline. Apply it with:

```
node src/main/cli.js correct-transcript --transcript C:\movie\work\transcript.json --changes C:\movie\changes.json --work C:\movie\work
```

This preserves the STT file and saves a separate `transcript-corrections.json` containing a source fingerprint, revision, and corrected segment snapshots. Later changes merge into that record. Text or boundary changes clear old word alignment unless you supply corrected `words`. Supplied words must match the corrected text; provided timings must be ordered and inside the segment. Automatic realignment is not performed. Without word timing, phrase processing uses whole-line windows.

`plan`, `phrase`, `topic`, and transcript-based `reference` automatically apply the correction file in `--work`; use `--corrections path.json` for a different file. A source fingerprint mismatch fails rather than applying corrections to another transcript. Imported code can use `Transcriber.load(originalPath, correctionsPath)`.

The correction command flags affected records in the workspace's `edits.json` and `dubs.json` as stale. Supply `--edits` and `--dubs` when those records live elsewhere; other workspaces are not searched. Invalidation writes occur before the correction is committed: a save failure can conservatively leave artifacts flagged stale, but it does not commit corrections while treating those artifacts as current. Original audio, previous takes, and movie exports remain available.

Saved plans record transcript/correction paths. `dub` and `patch` reload that source to detect changed transcripts. Dubs include the edit's fingerprint, and `patch` verifies it against the current approved edits. Re-review affected edits, regenerate dubs, then rerun patching and assembly. Regeneration uses new attempt directories, preserving earlier takes. Already-exported movies must be rebuilt explicitly; they are not automatically changed.

## Server and browser testing

`npm start` (or `begin.bat`) starts the Node HTTP/WebSocket server and supervises both Python services. `init.bat` includes Node dependency setup; `npm run setup:node` installs only Node dependencies. The default page is `http://127.0.0.1:8787`. Logs share one terminal. Service status is available from the page while model work runs.

1. Enter the movie path, workspace, and zero-based audio track. Open the workspace. Reopening the same workspace restores saved artifacts; an existing CLI workspace can be adopted.
2. Extract audio, then transcribe or import an existing transcript. An existing transcript is kept authoritative: use corrections, or a new workspace for another transcription.
3. Plan edits. The AI and topic checkboxes mirror the service options. Leave AI off for table-only testing.
4. Select transcript lines from one actor and build a reference, use explicit ranges, or import an existing voice reference. Listen on the page.
5. Review each edit's text and timing. A reference can be assigned per edit, or a default chosen when generating dubs. Approvals and rejections save immediately.
6. Generate approved dubs and audition them. Patch the soundtrack, then assemble the movie. The page identifies an earlier output when edits or dubs have changed since it was built.

Transcript rows expose text and segment boundaries. To supply corrected word timings, use `title.correct` in the raw command panel or the CLI changes-file format above. Film-length transcripts are paginated. This is a plain testing client with no CSS; it does not own title state. Browser codecs may not support your original movie; the output download and reference/dub audio remain available.

One workspace is active for all connected clients. Refresh state after changing clients; this first version is intended for one reviewer at a time. The same-page WebSocket endpoint is `/ws`. Only one processing/mutation request runs at a time; `app.status` and `title.get` remain available. A disconnected client does not cancel work. Reconnect and refresh rather than blindly repeating a command.

`title.json` stores source/track, adopted artifact paths, references, and operation records. Each attempt has a generated directory under `attempts/`. Saved state changes after successful artifact finalization; old attempt files remain available. The server remembers the last title in `stateDirectory/last-title.json`. Interrupted operations are marked for attention on reopening. If a completed STT artifact was not adopted before a crash, inspect the saved attempt and explicitly import it into the workspace; automatic adoption/retry is not implemented.

Server configuration adds `serverHost` (`127.0.0.1`), `serverPort` (`8787`), `stateDirectory`, `startPython` (`true`), `serviceStartupTimeoutMs` (`60000`), and `pythonServices` (`name`, `executable`, `args`). Speech URLs are `sttUrl` and `ttsUrl`; they must match each Python service's `config.json`. Paths in the default configuration are based on the repository location, so startup also works outside the repository directory. Prefer full movie/workspace paths.

A reachable speech service is reused after its identity/status is checked. The server stops only subprocesses it started. On Ctrl+C it waits for active work to finish; signal a second time to force shutdown. Forced shutdown may interrupt work, which remains flagged on the next start. Startup failures are shown on the page, allowing imported-transcript and other offline tests to continue. `npm run start:node` disables subprocess creation.

The server binds to loopback by default and accepts same-origin browser WebSocket connections. Remote access, authentication, background installation, durable JobQueue scheduling, and automated retries are not provided by this testing server.

## Voice references

Create a voice reference from selected lines spoken by one actor. Supply the source movie (or the full-quality extracted `original.wav`), not the 16 kHz transcription audio when a higher-quality source is available. No Python server is required.

```
node src/main/cli.js reference --input C:\movie\work\original.wav --transcript C:\movie\work\transcript.json --select seg-00000003,seg-00000007 --output C:\movie\voice.wav
```

Or select explicit ranges in seconds:

```
node src/main/cli.js reference --input C:\movie\clip.mkv --track 0 --ranges 12.5:15.2,30:34 --output C:\movie\voice.wav
```

`--track` is the zero-based audio track ordinal. Use exactly one of `--select` and `--ranges`. Segment IDs are the existing string IDs in the transcript. Selections are sorted into source order; duplicates, overlaps, invalid times, and selections outside the audio are rejected. Padding is bounded by the source duration and divided between neighboring selections when it would overlap. Surround inputs need a supported layout with a center channel; stereo is averaged to mono. This extracts the dialogue-bearing channel, without removing background sound mixed into it.

Output is a mono PCM WAV plus `voice.wav.json`, which records source/track, selected segment IDs or ranges, applied boundaries, settings, and output duration. Both paths must be new. The builder finalizes the audio after validation and saves metadata; if metadata saving fails, it removes its new audio. A process crash between these steps may leave an orphan WAV; choose a new output path or remove the incomplete artifact before retrying.

Publication uses hard links to avoid replacing existing files, so the output filesystem must support hard links (for example, NTFS).

Config settings: `referenceSampleRate` (24000), `referencePadSeconds` (0.05), `referenceGapSeconds` (0.25), and `referenceFadeSeconds` (0.01).

The imported service accepts the same inputs without parsing command arguments:

```js
import { VoiceReferenceBuilder } from './modules/services/VoiceReferenceBuilder.js';

const builder = VoiceReferenceBuilder.fromObject();
const reference = await builder.build({
  source: 'C:/movie/work/original.wav',
  output: 'C:/movie/voice.wav',
  ranges: [{ start: 12.5, end: 15.2 }, { start: 30, end: 34 }],
});
console.log(reference.outputPath, reference.duration);
```
