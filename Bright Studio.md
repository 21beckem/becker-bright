# Bright Studio

## Vision and status

Bright Studio is the owner's editing workspace for making the family's movies watchable. Automation supplies useful first guesses; the user can inspect, correct, regenerate, compare, and choose what works in each individual scene. Manual control remains essential even as automatic processing improves.

This document records the agreed user experience for later design and implementation. It does not approve backend integration, new object boundaries, or structural changes. Those are planned separately under the project's architecture principles.

The original movie is always preserved. Changes and their settings remain visible. Experiments must not silently overwrite a chosen result. All editing views save automatically.

## Shared experience

- Views 2–4 include a video preview and a real-time playhead moving over the timeline during playback.
- Where applicable, an original/new audio toggle allows comparison at the same playback position.
- Preview uses server-rendered windows of the current composition before any final patch or export is required. Preview and export must use the same audio-composition behavior.
- Dub placement determines original-dialogue suppression. At each instant, dub opacity and original-dialogue opacity are complementary: for example, 40% dub means 60% original dialogue. Outside dub blocks the original dialogue is full. Covering the intended words is the user's responsibility.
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

Every word belongs to exactly one segment, but a segment may have no words. A new word wholly inside an existing segment belongs to that segment. Creating a word outside existing segments also creates a segment with the same extent. Segments can be merged by dragging them over one another; words must never become orphaned. Segment edges snap to word boundaries. Nonempty segment extents always run from the start of the first word to the end of the last word. Words cannot overlap, including at segment boundaries. A normal word text field represents one word; the user adds/removes other word blocks manually. One-word segments may expand and merge like other segments.

Upstream changes warn before clearing dependent downstream work. After confirmation, remove that dependent work without a recovery feature. Clearing remains scoped to dependencies; unrelated work is preserved. The original movie remains untouched. This does not remove the separate requirement for a recoverable transcript version when explicitly replacing a transcript by re-transcribing.

## 3. Edit view

This view creates replacement dialogue. Every edit requires a dub; manual audio muting is deferred.

### Automatic editing

An AI edit button runs contextual rewriting and profanity filters. Its edits are added automatically and considered approved, just like manually created edits. The studio does not impose a review gate before dubbing or use.

Automatic editing adds replacements only in uncovered source spans and preserves all existing edits, including category-disabled edits. Conflicting or invalid proposals and unresolved detections remain visible as warnings. AI receives full original segment context and existing replacement wording, while the saved edit covers only its selected source words. Re-running automatic editing never silently replaces saved wording.

Category toggles control detection and application of saved edits. Disabling a category preserves its edits, dubs, and source-word reservations. An edit with several categories applies when any assigned category is enabled. Manual edits start in the Manual category; the inspector can assign one or more categories. Initial enabled categories are Strong language, Mild language, Sexual content, and Manual; Religious language is available but initially off. Defaults live in configuration.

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
- To select a phrase, click its first word and Shift-click its last word within the same segment, then choose Create edit. Source words in the inspector support the same selection.
- A new manual block starts with the source wording and shows an unchanged-wording warning until corrected. Replacement text can contain several words; empty replacement text does not represent muting.
- Whole-segment edits depend on the whole segment. Word-range edits depend on their selected words and their consecutive ownership; inserting a new word inside that range requires the usual dependency-clearing decision.
- Changing replacement wording or deleting an edit asks before removing its dependent dubbing work. Category changes preserve generated recordings.
- This milestone previews original audio; audible replacement preview belongs to the Dub milestone.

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
- On first generation, synthesize the full line with its enabled replacements once, then copy the full recording into independent sources for other undubbed edits in that segment using the same reference. Unassigned siblings receive a private copy of the chosen reference selections. An explicitly different reference is respected and generated separately. Regenerating any one edit subsequently changes only that edit.
- Each click creates one take. A dropdown beside Generate selects previous takes and restores their own arrangements. A successful new take is selected; a recording that cannot be placed without overlap or leaving the movie is retained as an unplaced take while the previous selected take remains active. Selecting that recording exposes its placement fields.
- Regeneration creates a new take and fits it afresh using the configured fitting option, rather than carrying adjustments over from the previous take.
- Keep previous takes available for comparison and selection. Repeated generation must not destroy a take the user wants to keep.
- Each take retains its own arrangement and adjustments. Selecting a previous take restores that take's arrangement.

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
- Whole-phrase fitting is the default. Word targets use corresponding words and unchanged-word anchors; unmatched many-to-many runs share a phrase window. Automatic fitting retains the current 0.75–1.35× defaults without discarding replacement speech. Manual speed has no configured minimum/maximum beyond being a finite positive number. Fades shrink proportionally when a shorter trim or faster speed needs the space.
- Dub pieces cannot overlap other active pieces. Conflicting moves, trims, scales, take selections, and refits leave the saved arrangement intact. Disabled categories preserve takes and arrangements; enabling a conflicting arrangement requires resolving the overlap first.
- Automatic refitting can restore a phrase, apply word targets, split replacement words into independent pieces, or fit the full generated recording to its original segment. Refitting changes only the selected take and never calls TTS. A full-segment fit that overlaps another dub is rejected.
- Automatic volume matching supplies an initial level, retained when a block is split. Each piece has a separate user volume multiplier. Supported surround sources replace the center channel; stereo replaces both channels, including music/effects mixed into them. Source separation is not included.
- Keep generation context separate from the replacement span: an entire line may be generated while only a word or phrase is inserted.

### Reference selection panel

Clicking an edit block's reference pencil opens a panel containing:

- A plain text list of every original segment in the film, automatically scrolled to the current segment. These are selectable text lines, not special cards.
- Clicking a line toggles its highlight and includes or excludes it from the reference clip.
- A searchable, typeable dropdown at the top for named references.
- A link icon beside the dropdown, lit when the edit shares a named reference.
- Total reference duration and a play button to audition the assembled reference.
- A repeat control for the reference.

Selections start empty, with an explicit Use current segment shortcut. Repeat is a count, initially one. Audition reports the assembled duration and can loop independently. Movie preview and reference audition never play simultaneously.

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

Preview pauses and clears the old window while rendering a saved adjustment. Original/New comparison retains movie position. Neighborhood playback stops at visible breaks; Previous/Next jumps explicitly to the next neighborhood. Edits without placed dubs retain original audio and remain visibly marked as needing a dub.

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

- Implement and verify one view at a time, starting with Library.
- Use the annotated layouts as the interaction direction; settle remaining boundary cases before the corresponding view is implemented.
- Original Transcript interaction rules are settled: word-anchored nonempty segments, no overlapping words, expandable one-word segments, and no automatic splitting of a word text field.
- Define fitting controls and server-rendered preview-window behavior in detail before implementing playback and dubbing.
- Define dependency-scoped clearing without recovery for upstream changes; retain the separate named-reference change behavior described above.
- Agree on object responsibilities and structural changes with the owner before implementation.
