# Bright Studio: annotated screen layouts

This is a collaborative planning draft based on [Bright Studio](Bright%20Studio.md), updated with the owner's layout direction.

## Shared frame

```text
┌─────────────────────────────────────────────────────────────────────┐
│ Bright Studio                    Library Transcript Edit Dub Review │
├─────────────────────────────────────────────────────────────────────┤
│                               │                                     │
│       Info / options          │       Preview (when applicable)     │
│                               │                                     │
├─────────────────────────────────────────────────────────────────────┤
│                    Full-width timeline                              │
│                    (bottom half of view)                            │
└─────────────────────────────────────────────────────────────────────┘
```

Bright Studio sits at the top left. The five views run across the top, aligned right. In views with a preview, it sits at top right while information and options sit at top left. The timeline spans the full width of the bottom half.

Preview uses server-rendered windows and the same audio-composition behavior as export. Dub opacity and original-dialogue opacity are complementary at every instant; outside dub blocks the original dialogue is full. The user is responsible for covering the intended words.

Implementation proceeds one view at a time, starting with Library, with the owner verifying each view before proceeding to the next.

## 1. Library

```text
┌ Library ────────────────────────────────────────────────────────────┐
│ Search titles…                          [Add title]                 │
├─────────────────────────────────────────────────────────────────────┤
│ Title                         Workspace status       Last activity  │
│ [poster] Movie A              Ready                  Review         │
│ [poster] Episode B            Transcript available   Yesterday      │
│ [poster] Movie C              Needs attention        3 days ago     │
└─────────────────────────────────────────────────────────────────────┘
```

Select a row to open that title at its most recently used view. “Add title” begins intake; exact intake and disc-ripping behavior remain an architecture decision outside this layout.

## 2. Original Transcript

```text
┌ Original Transcript ────────────────────────────────────────────────┐
│ [Transcribe / Re-transcribe] [Add ignore] [Add segment]  ┌────────┐ │
│ Selected word/segment options and information            │PREVIEW │ │
│                                                          │   ▶   │ │
│                                                          └────────┘ │
├─────────────────────────────────────────────────────────────────────┤
│ Segment track  [      Segment 1    ][   Segment 2  ]                │
│ Word track     [Hi][there,][friend!][How][are][you?]                │
│ Time ruler     12:30        12:35        12:40        12:45         │
└─────────────────────────────────────────────────────────────────────┘
```

Word selection opens precise timing controls. There is no segment text editor: words are added or removed. Clicking anywhere on the timeline below a segment creates a word at that location. Dragging on the word track creates a word across the dragged interval; dragging in the ignore-section area creates an ignore section. When a segment has no words, typing a whole line into its inspector and leaving the field creates evenly spaced estimated word blocks. A normal word text field accepts one word only; it never automatically splits typed text into several words. Pressing Delete removes a word immediately unless it is included in an edit, in which case the user confirms before dependent downstream work is cleared. If the word's segment is included in a dub, show a warning that something may be stale; do not clear or mark anything stale. Nonempty segment edges always match the first and last word. Resizing transfers whole words between segments; natural silence may remain between the resulting word-anchored extents. Words cannot overlap, and no word may be orphaned. Segment edges snap to word boundaries. Each segment shows a plus icon at either end on hover when it can expand in that direction; clicking it adds the next word to that segment and adjusts the neighboring segment at the same time. A segment can expand across the full span of another segment, taking over its space and merging the two. Ignore sections cannot overlap segments; a resize that would create overlap is canceled, and segments likewise cannot be resized into ignore sections. Re-transcription over corrected material asks whether to replace it and keeps the previous version recoverable. While transcription runs, a gray overlay blocks this view and displays progress.

## 3. Edit

```text
┌ Edit ───────────────────────────────────────────────────────────────┐
│ [Run automatic editing] Filters: [category toggles]      ┌────────┐ │
│ Selected edit: source span, replacement, warning         │ PREVIEW│ │
│                                                          │audio A/B││
│                                                          └────────┘ │
├─────────────────────────────────────────────────────────────────────┤
│ Edit track      ─────[replacement text ✎]──────────────            │
│ Segment track   ────(dim original segment)──────────────            │
│ Word track      [word][word][word][word][word][word]                │
│                 [✎]   [✎]   [✎]   [✎]   [✎]   [✎]              │
└─────────────────────────────────────────────────────────────────────┘
```

Pencils appear only on source spans that can be edited without conflict. Creating a whole-segment edit disables its words; creating word edits disables only those words and prevents a whole-segment edit. Selecting an edit exposes replacement text and delete. Unresolved phrase detections remain visible as warnings. Automatic editing adds proposals and does not pause for approval.

Click the first source word and Shift-click the last to select a consecutive phrase within one segment, then choose Create edit. The inspector also offers source-word buttons with the same selection behavior. Source tracks and edit timing remain read-only here. New manual edits start with the source text and an unchanged-wording warning; their replacement field accepts free-form dialogue, including multiple words.

Category toggles control detection and enabled saved edits. Disabled edits stay visible, keep their word reservations and dubs, and can be re-enabled. An edit assigned to several categories applies when any is enabled. Manual edits start in Manual; the inspector supports multiple category assignments. Strong, Mild, Sexual content, and Manual start enabled, with Religious available but off. Automatic reruns preserve all saved edits and add only non-conflicting replacements. The warning panel shows unresolved detections and skipped proposals without an approval gate. For this milestone the preview plays original audio; replacement audio is introduced by Dub.

## 4. Dub

The owner approved implementation with one-click/one-take generation and a take dropdown next to Generate. First generation shares synthesis effort within a segment but copies the complete recording into separate per-edit sources; regeneration is independent. Explicitly different references stay separate. The reference panel starts empty, offers Use current segment, and supports repeat count and audition. Manual speed is unrestricted by automatic fitting limits. Active dub pieces cannot overlap.

The inspector exposes source in/out, movie start, speed, fades, and volume, plus explicit refits and automatic word splitting. An overlong recording that cannot be placed is kept as an unplaced take; its fields allow manual placement while the previous take stays active. Original/New retains position, and playback pauses while the server renders a changed composition. Neighborhood navigation stops at breaks.

```text
┌ Dub ────────────────────────────────────────────────────────────────┐
│ Neighborhood 2/4 00:12:05–12:48 [Original/New]          ┌────────┐  │
│ Take [1/3] [prev] [next] [generate]                     │PREVIEW │  │
│ [Reference] [Split at playhead] [Cut tool] [Trim] [Scale] [Snap]    │
├─────────────────────────────────────────────────────────────────────┤
│ Dub track       1.00x  ◉──fade──[waveform / aligned words]──fade──◉│
│ Edit track      ─────────────[replacement phrase]────────────       │
│ Segment track   ───────────(dim original segment)───────────        │
│ Word track      [dim word][dim word][dim word][dim word]            │
└─────────────────────────────────────────────────────────────────────┘
```

The timeline shows one merged edit neighborhood at a time, extending 30 seconds around edits and outward to segment boundaries. Previous/next neighborhood controls cross visible breaks and show original timestamps. The reference panel opens from the selected edit’s pencil; it contains the segment list, named-reference dropdown, link state, total duration, audition, and repeat controls defined in the main studio plan. Selecting a dub opens its inspector. The dub recording contains the whole clean line, even when the inserted edit replaces only one word. The user can split at the playhead with a button or activate the cut tool and click a point. The system can also split automatically when asked, either into individual word pieces or fitted to the whole segment. A split creates two dub blocks that both reference the same generated recording. Their source trims meet at the cut point, and the blocks are aligned edge to edge on the timeline so they appear split. This lets each piece be timed independently while retaining the shared source. Automatic cuts use the same representation. Trim cannot extend beyond the start or end of the generated recording; moving a block's body changes placement only. Each generated take remains selectable. Undo may be offered for cuts, but any history is UI-only and is not stored or understood by the backend. Without undo, a cut can be reversed by deleting one half and extending the other.

## 5. Review

```text
┌ Review ─────────────────────────────────────────────────────────────┐
│ Next dub in 00:18 [Skip to next dub]                   ┌──────────┐ │
│ Original audio / New audio                             │  LARGE   │ │
│                                                        │ PREVIEW  │ │
│                                                        │    ▶     │ │
│                                                        └──────────┘ │
├─────────────────────────────────────────────────────────────────────┤
│                   Full-width review timeline                        │
└─────────────────────────────────────────────────────────────────────┘
```

The preview plays the current composition. Skip appears when no dub occurs in the next ten seconds and lands five seconds before the next dub. When no dubs remain, replace the countdown and skip control with “There are no more edits.”

## Settled interactions

- Segments may be empty; words must belong to exactly one segment. Creating a word inside a segment assigns it to that segment. Creating a word outside segments also creates a segment of the same size. Segments can be merged by dragging them over one another. Nonempty segment edges are occupied by their boundary words. Word creation and timing changes must reject overlap with any existing word; a new word cannot cross segment boundaries. This supersedes the earlier assumption that every segment's extent is always derived from its words.
- Each take retains its own arrangement and adjustments. Regeneration creates a new take and fits it afresh using the configured fitting option; previous takes retain their adjustments.
- After confirmation of an upstream change, remove dependent downstream work without recovery. Preserve unrelated work. This supersedes earlier suggestions to retain cleared dependent work, but does not change the explicit recoverable transcript replacement or named-reference change rules.
- Word snap is a magnet to aligned generated-word starts and ends.
- A dub recording includes the full generated clean line, even if the inserted edit replaces only one word. Trim is bounded by the recording's start and end.
- A Cut operation creates two dub blocks sharing the same generated recording, trims them to meet at the cut point, and aligns them edge to edge on the timeline. Automatic word-level cuts use the same representation.
- A split can be made with a “Split at playhead” button or by clicking with the cut tool. The system can also split automatically when asked.
- Automatic splitting offers individual word pieces or a fit to the whole segment.
- Undo history, if provided, exists only in the UI. The backend does not know about or persist history.
- Clicking below a segment on the timeline creates a word at that position; dragging on the word track creates a word. Dragging in the ignore area creates an ignore section.
- Deleting a word included in an edit requires confirmation before downstream dependent work is cleared. If its segment is included in a dub, warn that something may be stale, but do not mark stale or clear anything.
- Ignore sections and segments cannot overlap. A resize that would overlap the other type is canceled.
- Editing upstream content that has downstream work prompts a warning. The user can cancel and inspect downstream work, or acknowledge and clear downstream work that relies on the changed item. The warning can be broad: do not spend time trying to infer exact staleness. Clearing is scoped to dependencies. For example, changing a transcript word warns when a segment edit exists; after confirmation, clear edits/dubs relying on that segment or word. A dub of a separate single word that likely does not depend on the changed word may be preserved, with warning shown but no stale marking or clearing.
