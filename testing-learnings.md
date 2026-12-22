# Lessons from the first manual clip test

The owner verified that the current Node processing sequence is functional and added `.env` support. Reference creation was the only operation that still required an old Python script. The owner subsequently approved the implementation order below and confirmed that both muting and cutting time are wanted eventually. Other proposed class boundaries and payloads still need the involvement required by the architecture.

The guiding priority remains: the family can watch its movies without the bad stuff. Clean dialogue, believable delivery, visible changes, manual review, and preservation of the original all matter.

## Observations and intended direction

1. **One startup command.** The eventual Node/npm entry point should start the STT and TTS Python servers as child processes. Each must use its own Python environment. Independent manual startup is undesirable. A process lifecycle module should own startup, readiness checks, logs, failure reporting, and shutdown of processes it started. Background installation as an operating-system service remains separate deferred work.

2. **Reference creation is missing.** Add the previously proposed `VoiceReferenceBuilder` service, without a TUI or GUI. It should accept an explicit audio track and selected transcript segments or time ranges, apply bounded padding and fades, and concatenate selections with configurable silence into a reference WAV. Preserve the selections used to build it. Use the full-quality dialogue source rather than the 16 kHz transcription derivative when possible. No automatic speaker selection is required.

3. **Profanity replacement needs context.** The observed line "It's cold, damn cold" became "It's cold, wow cold" because the phrase table dictates a final replacement. The owner wants the table to supply suggestions and the AI to choose the final wording in context. Proposed flow: retain the original transcript, mark detected phrases and categories, provide table suggestions and timing to the AI, validate its proposals, and retain a reviewer-visible warning for unresolved detections. Do not force the same table replacements over AI output afterward. Phrase-only operation can remain a useful explicit fallback, with suggestions requiring review.

4. **Mouth movement matters.** "Holy shit!" became "Oh my word!" and visibly mismatched the actor's mouth. The owner suggested "Oh shoot!" as a potentially better candidate. Generate alternatives with attention to syllables, stress, sound shapes, rhythm, and duration, while keeping meaning and cleanliness. Prompt improvements are a small first step; dependable phonetic scoring or video-based matching is a separate research task. The current table notes forbid substitutes including "shoot"; the new example signals a preference to revisit that policy, not blanket authorization for every minced oath.

5. **Emotion is missing.** A terrified actor's shouted line became calm speech. Nearby dialogue did not offer plentiful yelling reference material. Try the original line itself as a short reference and compare generation settings per edit. Treat these as experiments, not a guaranteed fix. Existing TTS requests carry `exag` and `cfg`, but the dubber currently selects takes by duration, not delivery. Let the reviewer choose a take in the eventual review flow. Faithful transfer of pitch, rhythm, shouting, and emotion may require a different model capability or workflow. Increasing volume alone does not reproduce a shout.

6. **Multiple actors need separate references.** Keep the current one-reference CLI interface. `Dubber` already checks `edit.reference` before the supplied default. Later provide saved reference selection per edit, with an optional actor/speaker-to-reference mapping. Existing STT does not perform diarization, so automatic speaker assignment must not be assumed.

7. **Transcripts need manual correction.** Both recognized text and timings can be wrong. Preserve the original STT artifact and save corrections separately. Text changes must also replace or clear stale word data; word-based phrase detection otherwise continues using the old words. Validate timing corrections and mark affected proposed edits and generated dubs stale. Preserve reviewed edits and require explicit decisions about affected approvals. Full word realignment is a separate capability from correcting segment boundaries.

8. **Manual removal is wanted as an alternative to dubbing.** The owner confirmed that both muting dialogue while preserving video duration and cutting video and audio intervals are wanted eventually. Movies differ, so the reviewer must be able to choose the right action for each edit. Audio muting is the smaller extension, but background audio in the affected channel can be lost. Removing video and audio changes the timeline and affects subtitles, chapters, subsequent edit positions, and cut accuracy. Keep removals manual and visible; do not infer automatic visual filtering. Detailed cut design and implementation remain deferred.

9. **Server control is the next integration goal.** Expose existing services, review actions, progress, results, and errors through the approved WebSocket envelope so POC clients can be built. Establish persisted title state and validated models before making clients responsible for workflows. Start with one title and one active operation if useful; durable queue, retry, and recovery behavior remains necessary for the eventual library workflow. Payload additions must be discussed with the owner.

## Approved implementation order

1. Implement the reference builder and its manual test entry point.
2. Revise edit planning so AI receives original language plus phrase suggestions; include basic lip/rhythm guidance and explicit unresolved detections. Confirm acceptable substitute vocabulary.
3. Implement validated transcript correction and tracking of affected artifacts.
4. Design and implement Node service-process startup alongside the first server-controlled title workflow. Use the existing protocol and keep command execution in the service classes.
5. Experiment on the actual shouted line with reference choice, settings, and manually selected takes before committing to a larger emotion-transfer design.
6. Design manual removal with both mute and timeline cut actions, as explicit reviewer choices.

The first item is implemented: `VoiceReferenceBuilder`, the `VoiceReference` model, and `node src/main/cli.js reference`. It accepts segment IDs or time ranges and saves the applied selections alongside the WAV. Automated checks cover source preservation, center-channel audio, padding and gaps, CLI track/segment selection, invalid requests, overwrite protection, and cleanup when metadata saving fails.

The second and third items are implemented: contextual AI rewriting receives original dialogue plus optional phrase suggestions and basic lip/rhythm guidance; missing or unresolved phrase changes stay visible for explicit review. `TranscriptCorrections` and `TranscriptCorrector` save manual text/timing changes separately, clear obsolete word alignment, and flag affected edits/dubs for review. Manual commands are `correct-transcript` and `review-edit`. These features do not provide automatic alignment, measured lip synchronization, or emotion transfer. Focused automated tests use a fake AI provider; real dialogue quality still needs the owner's listening/viewing check.

The first server-controlled workflow is implemented. `npm start` (also `begin.bat`) starts Node and supervises the Python services. A plain browser test page operates the processing stages and review/correction flow through the shared message envelope. `Title` saves the workspace and attempts, one mutation runs at a time, and interrupted work is flagged on restart. Durable queue/retry scheduling remains deferred. Integrated tests use real FFmpeg and fake speech/AI execution, including process ownership, connection reuse, browser disconnect, stale output protection, and restart recovery.

The processing code previously pointed to `old-scripts/swears.json` and `old-scripts/topics.txt`. Edit View moved the default configuration data to `config/filters/`, copying the existing vocabulary unchanged. Explicit old-path configuration and fallback remain supported; old-scripts data copies therefore still serve legacy compatibility.

## Studio Transcript implementation

After owner verification of Library, the owner approved Original Transcript with word-anchored segment extents, non-overlapping words, expandable one-word segments, and manual addition/removal of word blocks (no automatic split when typing spaces in a word field). The approved objects and current command contracts are recorded in architecture.md and the protocol README.

Studio now supports original preview windows, a shared timeline/playback controller, manual words/segments/ignore regions, autosave with revision checks, transcription of non-ignored regions, confirmed replacement, and restoring one previous working transcript. The original media and raw recognition artifacts are retained. Confirmed upstream dependency clearing removes affected active edit/dub records without a recovery UI; this supersedes the earlier stale-approval workflow for Studio-owned transcripts. Legacy correction commands remain available for older workspaces.

Automated integration checks use real FFmpeg/FFprobe and fake recognition. Browser checks exercise manual creation/timing, empty-segment entry, original-time seeking between preview windows, recognition through a fake speech WebSocket service, replacement/restore, and reload persistence. Actual model recognition quality and full-film playback still require the owner's manual test. No emotion-transfer or dubbing fitting capability is added by this view.

## Studio Edit implementation

The owner approved the Edit responsibilities and interaction recommendations after verifying Transcript. Edit supports word/whole-segment pencils, Shift-selected consecutive phrases, autosaved replacement wording, category assignment, and category toggles that control detection/application while retaining saved edits/dubs/reservations. Default enabled categories preserve strong/mild/sexual-content filtering and add Manual; Religious starts off. An edit with several categories applies when any is enabled. No Studio approval gate is added.

Automatic editing keeps all saved wording and adds only non-conflicting source-word replacements. Full original context and fixed existing replacements are supplied to AI; invalid/conflicting output and unresolved phrase detections remain warnings. Wording changes/deletion confirm before removing dependent dubs. Whole-segment and word-range membership changes are included in transcript dependency checks. Metadata changes that leave active audio unchanged preserve existing output pointers.

Automated integration uses real FFmpeg with fake AI, and browser checks cover phrase selection, whole-segment creation, timeline pencils, autosave between views, category off/on behavior, AI reruns, invalid-empty-text recovery, and reload persistence. Real AI wording quality and future replacement-audio preview still need the owner's test/Dub milestone. Tests do not make paid AI requests.

## Studio Dub implementation

The Dub milestone is implemented with owner-approved independent recording copies on first generation, per-edit regeneration and preserved takes, named/private references, forced alignment without recognition, phrase/word fitting and cuts, unrestricted manual positive speed, complementary fades, and server-rendered original/new comparison. New recordings that cannot be placed are retained unplaced for manual adjustment. Dub pieces cannot overlap; upstream clearing includes moved pieces intersected by a new ignore region.

Dub integration checks use real FFmpeg with fake generation/alignment and cover copied-source independence, take restoration, reference sharing/audition, failures, persistence, fitting, overlap/revision guards, unplaced takes, disconnect recovery, and sample-level preview/export consistency. Browser checks cover generation, earlier-take restoration, speed changes, splitting, original/new position, named references/audition, dragging and fade handles, and neighborhood navigation. Actual TTS delivery and WhisperX word boundaries still require the owner's listening check. The app continues to rely on the existing center/stereo-channel approach; background separation is not added.

## Studio Review/export implementation

The owner verified Dub and approved the final Review/export view without further design input. Review reuses composed previews and adds full-movie navigation, a read-only timeline, visible changes, next-dub skipping, and a single export operation. Export tests use real FFmpeg with fake speech fixtures and verify a copied-video MKV with default edited and secondary original audio, original preservation, restart, invalid/stale requests, stale download withdrawal, disabled categories, and retention of a successful export after assembly failure.

## Research note

The upstream [Chatterbox README](https://github.com/resemble-ai/chatterbox) documents CFG and exaggeration tuning and notes that higher exaggeration can accelerate speech. These controls justify a focused listening experiment; they do not establish reliable reproduction of this movie's shouted delivery. Verify against the installed model version when implementing experiments.
