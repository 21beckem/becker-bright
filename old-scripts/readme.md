# Dialogue patch POC (v0)

Takes a short movie clip, finds lines that touch your "bad topics", has Gemini
rewrite them, then dubs the rewrites in the actor's voice (local cloning) and
splices them back into the center channel. Video is stream-copied, so there is
no re-encode.

## Pipeline

| # | Stage | Tool | Output (in `work\`) |
|---|-------|------|----------------------|
| 1 | `extract` | ffmpeg | `orig_audio.wav` (full multichannel), `dialogue_16k.wav` (center channel, mono) |
| 2 | `transcribe` | WhisperX | `transcript.json` (id, start, end, text) |
| 3 | `rewrite` | swear table + Gemini | `manifest.json` (proposed edits, each with `kind`, `approved`) |
| - | **you review** | text editor | flip `approved`, edit `replacement` |
| 4 | `dub` | Chatterbox | `dub\*_fit.wav` (cloned, time-fitted to each slot) |
| 5 | `splice` | numpy + ffmpeg | `patched.mkv` (edited track first, original kept as track 2) |

The whole transcript goes to Gemini in one request, so it can keep story
continuity across lines. Each replacement is asked to match the original word
count so the timing fits.

## Swear words (fixed table)

Swears are handled by a plain lookup table, `swears.json`, not by Gemini. Each
entry maps what the movie says to what the dub says, chosen to keep the
syllable count and the opening mouth shape (`fuck` -> `frick`, `shit` ->
`shoot`, `damn` -> `darn`, `son of a bitch` -> `son of a gun`).

- Matching ignores case and punctuation, keeps the original capitalization
  (`FUCKING` -> `FRICKING`), and prefers the longest multi-word match.
- Needs word timings, so **re-run `transcribe`** on existing work folders.
  Only the swear plus 2 neighbouring words is re-dubbed (`--swear-context N`;
  the neighbours give the voice model natural prosody). Without word timings
  the whole line is replaced and a note is printed.
- Gemini sees the already-cleaned transcript. If Gemini rewrites a line that
  also had a swear patch, Gemini's whole-line rewrite wins, and its text is
  run through the table as well.
- Categories: `strong` and `mild` are on by default; `religious` (`oh my god`,
  `Jesus Christ`, ...) is off. Use `--swear-categories strong,mild,religious`.
- Not in the table on purpose: `dick`, `cock`, `pussy`, `jackass` (names and
  ordinary words). Add your own entries, including any slurs.
- `python pipeline.py swearcheck` audits the table: it flags entries whose
  replacement changes the syllable count (`SYLLABLES`) or the opening or
  closing mouth shape (`~start`, `~end`). It is a heuristic; compound words
  such as `horseshit` can show false mismatches.
- `rewrite --no-gemini` runs only the table; `--no-swears` skips it.

## Setup

Needs `ffmpeg`\`ffprobe` on PATH and an NVIDIA GPU for reasonable speed.

WhisperX and Chatterbox can pin different torch versions, so use two venvs
(the script imports heavy libraries lazily):

```
python -m venv .\venv-asr && .\venv-asr\Scripts\pip install -r requirements-asr.txt
python -m venv .\venv-tts && .\venv-tts\Scripts\pip install -r requirements-tts.txt
```

Gemini keys (one or several; it moves to the next key if one fails, e.g. 429):

```
export GEMINI_API_KEYS="key_acct1,key_acct2,key_acct3,key_acct4"
```

## Run

```
# 1-3
.\venv-asr\Scripts\python pipeline.py extract    --input clip.mkv
.\venv-asr\Scripts\python pipeline.py transcribe
.\venv-asr\Scripts\python pipeline.py rewrite --gemini-model gemini-3.5-flash-lite

# 4
.\venv-tts\Scripts\python make_ref.py --input clip.mkv --out ref_actor_name.wav

# review work\manifest.json, then
# 5-6
.\venv-tts\Scripts\python pipeline.py dub    --ref ref.wav
.\venv-tts\Scripts\python pipeline.py splice --input clip.mkv --out patched.mkv
```

(If you get both stacks installed in one venv, `pipeline.py all --input clip.mkv --ref ref.wav`
runs everything and pauses for manifest review.)

Edit `topics.txt` to change what Gemini flags. `--gemini-model` takes any text
model from your AI Studio table.

## Tuning knobs

- `--takes 3`: generates N takes per line and keeps the one whose natural
  length is closest to the slot (less time-stretching, better sound).
- `--exaggeration` / `--cfg-weight`: Chatterbox emotion and pacing. Higher
  exaggeration plus lower cfg-weight gives more dramatic delivery.
- `--pad 0.05`: extra seconds replaced around each line, because Whisper
  boundaries are often a hair tight.
- Per-line `"ref"` in `manifest.json` overrides the reference clip, for
  multi-speaker scenes.

## Known v0 limits

- **One reference clip for all lines** unless you set per-line `ref`. No
  speaker diarization yet.
- **Stereo or mono sources** have no center channel, so the whole window is
  replaced and background audio in it is lost. 5.1 sources (MakeMKV) are the
  intended case. The splice step prints a warning.
- Center channel still carries some music/effects bleed. The old line is
  removed together with that bleed in the window, so listen for dips.
- Whole-line replacement only (no word-level edits).
- Time-stretch is clamped to 0.75x-1.35x. Lines outside that range are flagged
  in the log and may get clipped or padded with silence.
- Chatterbox output quality varies per take. Check by ear, then try
  `--exaggeration`, `--takes`, or a different reference clip before anything else.
- Gemini safety filters can reject transcripts with explicit language. The
  script sets them to `BLOCK_NONE`, but an empty/blocked response is reported
  and the next key is tried.
- Free-tier Gemini inputs may be used by Google for product improvement.

## Next steps (v1 ideas)

1. Diarization (pyannote via WhisperX) plus a speaker-to-reference map.
2. Voice-conversion pass (Seed-VC/RVC) on a plain TTS take for better
   prosody and emotion.
3. Whole-movie mode: chunk the transcript, run Gemini once per film, cache
   everything, and process only flagged windows.
4. Better window blending (ducking the center bleed with a short EQ'd gap).