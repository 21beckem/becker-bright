# Bright Studio

## Vision and status

Bright Studio is the owner's editing workspace for making the family's movies watchable. Automation supplies useful first guesses; the user can inspect, correct, regenerate, compare, and choose what works in each individual scene. Manual control remains essential even as automatic processing improves.

This document records the agreed user experience for later design and implementation. It does not approve backend integration, new object boundaries, or structural changes. Those are planned separately under the project's architecture principles.

The original movie is always preserved. Changes and their settings remain visible. Experiments must not silently overwrite a chosen result. All editing views save automatically.

## Shared experience

- Views 2–4 include a video preview and a real-time playhead moving over the timeline during playback.
- Where applicable, an original/new audio toggle allows comparison at the same playback position.
- Preview plays the current composition against the movie before any final patch or export is required.
- The user can move between source correction, wording changes, and dub adjustment.
- Segment colors consistently identify related original words, segments, and edits.
- The studio assumes every existing edit is approved when generation is requested. There is no separate approval gate and the system does not stop the user to enforce review. Reviewing the result is the user's responsibility.
- Missing audio, outdated results, and timing issues may remain visible without becoming an approval workflow.

## 1. Library / title selector

Show the library and let the user select a new title or continue editing an existing one.

## 2. Original Transcript view

This view handles original material only, independently of dubbing and replacement editing.

### Transcription

- Provide a transcribe / re-transcribe button.
- While transcription runs, a gray overlay prevents other interaction in this view.
- Generated transcription is optional. A transcript can be created manually.
- Model-generated and user-created or corrected text live in the same working transcript and have the same editing capabilities.
- Re-transcribing an existing corrected transcript needs an explicit replacement decision and a recoverable previous version.

### Timeline

Two tracks, from top to bottom:

1. Segment track.
2. Word track.

The user can:

- Add ignore sections for intros, credits, or other material. Transcription skips these regions, and their original audio and video remain completely untouched by subsequent edits.
- Add words.
- Edit transcript text.
- Precisely trim word start and end times.
- Add segments and resize them, including separating multiple speakers initially recognized in one segment.

Every word belongs to exactly one segment. Segment edges snap to word starts and ends; segment resizing does not need fine timing control. A segment spans from the start of its first word to the end of its last word. Changing the timing of a boundary word updates the segment's displayed extent.

The exact handling of words displaced by segment resizing remains to be specified. Moving them into a neighboring segment was proposed; words must never become orphaned.

## 3. Edit view

This view creates replacement dialogue. Every edit requires a dub; manual audio muting is deferred.

### Automatic editing

An AI edit button runs contextual rewriting and profanity filters. Its edits are added automatically and considered approved, just like manually created edits. The studio does not impose a review gate before dubbing or use.

### Timeline

Three tracks, from top to bottom:

1. Edit track.
2. Original segment track.
3. Original word track.

Original word blocks show their text. Related blocks share their segment's color. Initially the edit track is empty. Original segment and word tracks are dimmed because original text and timing cannot be edited here.

### Creating and deleting edits

- Available original word and segment blocks have a pencil icon.
- Clicking the pencil creates a replacement block in the edit track and disables the covered original span. The disabled original loses its color and becomes more dimmed.
- Clicking an edit block allows editing its replacement text.
- Edit blocks cannot be resized in this view.
- Delete an edit to free its original words for a new edit.
- Original word and segment blocks have no trash or restore icons.
- Editing an entire segment disables all its original words for further edits.
- Editing one or more individual words prevents creating a conflicting whole-segment edit. Several separate word edits in a segment are allowed.
- Each original word can be covered by at most one edit.

The originally proposed trash action meant audible removal of dialogue. That feature is explicitly left out for now.

## 4. Dub view

This view selects references, generates takes, and fits generated audio to the original movie.

### Timeline and navigation

Four tracks, from top to bottom:

1. Dub track.
2. Edit track.
3. Original segment track.
4. Original word track.

The bottom three tracks are dimmed. Unlike the preceding views, this view shows edit neighborhoods rather than the entire film: each edit plus 30 seconds before and after, expanded outward to segment boundaries.

Overlapping neighborhoods should merge. Separate neighborhoods have visible breaks, original movie timestamps, and clear playback jumps.

### Generation

- There is no automatic or bulk dub button: references must be selected for the edits first.
- Each edit block has a generate / regenerate icon and a reference-pencil icon.
- Generation creates a dub block above the edited span.
- Regeneration replaces the block's audio source while preserving its placement and adjustments where possible.
- Keep previous takes available for comparison and selection. Repeated generation must not destroy a take the user wants to keep.
- If a new recording cannot support existing trim settings, show the issue for adjustment rather than silently changing the result.

### Dub blocks and tools

- Show a visible waveform on each dub.
- Show aligned generated words within the dub where useful for locating sounds and boundaries.
- A clock indicator at the upper left shows playback speed, such as 1.00x.
- Draggable dots at the upper left and right adjust fade-in and fade-out duration.
- Dragging the body moves the dub without changing its trim or speed.
- Selecting a dub opens its toolbar or inspector.
- Word snap can be toggled on or off to snap to word starts and ends.
- With the trim tool selected, dragging an edge trims or extends the selected source audio.
- With the scale tool selected, dragging an edge changes playback speed to fit that window without adding or removing source content.
- Expose fitting the replacement as one whole phrase versus fitting with individual word timing targets.
- Keep generation context separate from the replacement span: an entire line may be generated while only a word or phrase is inserted.

### Reference selection panel

Clicking an edit block's reference pencil opens a panel containing:

- A plain text list of every original segment in the film, automatically scrolled to the current segment. These are selectable text lines, not special cards.
- Clicking a line toggles its highlight and includes or excludes it from the reference clip.
- A searchable, typeable dropdown at the top for named references.
- A link icon beside the dropdown, lit when the edit shares a named reference.
- Total reference duration and a play button to audition the assembled reference.
- A repeat control for the reference.

Typing a new custom name saves the current selections under that name and links the edit to that reference.

When linked, changing the segment selections edits the shared reference for every edit linked to that name.

Clicking the active link icon offers:

1. Break link and clear the selections.
2. Break link and keep the selections as a private copy for this edit.

Selecting an existing named reference when the edit already has selections offers only:

1. Clear the current selections and link to the named reference.
2. Replace the current selections with a copy from the named reference, without linking.

There is no option in this selection dialog to overwrite the named reference with the edit's current selections. Shared references are changed through their linked selection list.

When a shared reference changes, existing dubs made from it are marked "reference changed" and their audio is preserved. Updated reference content is used only when the user explicitly regenerates.

## 5. Review view

- A large movie preview plays the current composition.
- If no dub occurs in the next ten seconds, show a "skip to next dub" button.
- Skipping lands five seconds before the next dub.
- Once there are no remaining dubs, indicate that there are no more edits.
- Original/new audio comparison retains playback position.
- No save button is needed because work in the other views saves automatically.

## Dubbing approach and experiments

### Agreed direction

Generate the full clean line to give the speech model context, then use forced alignment to locate the replacement words in the generated audio. Extract only the intended replacement span and fit it to the original window.

Use forced alignment with the known generated text. Do not add re-transcription now; reconsider it later only if needed.

Word boundaries need listening checks, small adjustments, and fades because adjacent words blend together. Sometimes a slightly wider replacement phrase may flow better than one isolated word. Both original timing and generated alignment can be imperfect.

### Fitting experiment

Compare fitting a replacement as one phrase with fitting using original word timestamps as local targets. One original word may map to several replacement words, which then share its overall window.

Strict independent stretching of every word may sound choppy. An alternative is to use unchanged words as anchors, stretch short phrases smoothly between them, and adjust actual pauses separately. This remains an experiment rather than a settled automatic algorithm.

### Reference experiment

Compare:

1. An existing voice reference.
2. The original line once.
3. The original line repeated to around ten seconds with clean joins.

The original line may better supply the actor's recording conditions and delivery, but faithful emotion transfer is not guaranteed. Repetition adds no new voice information and is an option to test, not a requirement. Ten seconds has not been established as a minimum reference length.

First compare references using full-line generation and extraction; then compare fitting methods using the most convincing reference. Keep multiple takes and judge the inserted result in movie context.

## Remaining planning work

- Create annotated screen layouts and settle interaction details before backend integration.
- Define displaced-word behavior during segment resizing, transcript text-to-word editing behavior, and ignore-boundary interactions.
- Define exact word-snap targets, source extension limits, and fitting controls.
- Define how later transcript or edit changes flag existing dubs for attention while preserving selected audio and settings.
- Agree on object responsibilities and structural changes with the owner before implementation.
