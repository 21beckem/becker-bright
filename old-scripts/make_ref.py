#!/usr/bin/env python3
"""Build a voice reference clip by stitching together lines from transcript.json.

Interactive (terminal UI):
    python make_ref.py --input clip.mkv --out ref_alice.wav

Keys:
    up/down, j/k    move          PgUp/PgDn   jump          g/G   top/bottom
    space           select/unselect the line (cursor moves down)
    p               play the line under the cursor (center channel)
    P               play the built reference (builds first)
    b / Enter       build the reference file now
    c               clear all selections
    q               quit

Non-interactive:
    python make_ref.py --input clip.mkv --select 3,7,12-15 --out ref_bob.wav

Needs ffmpeg/ffprobe on PATH (ffplay too, for previews). Python stdlib only.
"""
import argparse
import curses
import json
import shutil
import subprocess
import sys
import tempfile
import wave
from pathlib import Path

SR = 24000  # reference clip sample rate (mono)


# ----------------------------------------------------------------- audio
def probe_channels(src):
    out = subprocess.check_output([
        "ffprobe", "-v", "error", "-select_streams", "a:0",
        "-show_entries", "stream=channels", "-of", "csv=p=0", str(src)])
    return int(out.decode().strip().split(",")[0])


def dialogue_filter(channels):
    if channels >= 6:
        return "pan=mono|c0=c2"  # center channel (FC) in 5.1 / 7.1
    if channels == 2:
        return "pan=mono|c0=0.5*c0+0.5*c1"
    return "pan=mono|c0=c0"


def seg_window(seg, pad, duration=None):
    start = max(0.0, seg["start"] - pad)
    end = seg["end"] + pad
    return start, max(0.05, end - start)


def extract_segment(src, flt, start, dur, out_wav):
    fade = min(0.01, dur / 4)
    af = f"{flt},afade=t=in:d={fade:.3f},afade=t=out:st={dur - fade:.3f}:d={fade:.3f}"
    subprocess.run(
        ["ffmpeg", "-y", "-loglevel", "error", "-ss", f"{start:.3f}", "-t", f"{dur:.3f}",
         "-i", str(src), "-map", "0:a:0", "-af", af, "-ar", str(SR), "-ac", "1",
         "-c:a", "pcm_s16le", str(out_wav)], check=True)


def build_reference(src, segs, out_path, gap, pad):
    """Concatenate the segments (in time order) with `gap` seconds of silence."""
    flt = dialogue_filter(probe_channels(src))
    silence = b"\x00\x00" * int(gap * SR)
    pcm = bytearray()
    with tempfile.TemporaryDirectory() as td:
        for i, s in enumerate(segs):
            start, dur = seg_window(s, pad)
            tmp = Path(td) / f"{i}.wav"
            extract_segment(src, flt, start, dur, tmp)
            with wave.open(str(tmp), "rb") as w:
                pcm += w.readframes(w.getnframes())
            if i < len(segs) - 1:
                pcm += silence
    with wave.open(str(out_path), "wb") as w:
        w.setnchannels(1)
        w.setsampwidth(2)
        w.setframerate(SR)
        w.writeframes(bytes(pcm))
    return len(pcm) / 2 / SR


def total_duration(segs, gap, pad):
    if not segs:
        return 0.0
    return sum(seg_window(s, pad)[1] for s in segs) + gap * (len(segs) - 1)


# ----------------------------------------------------------------- selection parsing
def parse_select(text, valid_ids):
    ids = set()
    for part in text.split(","):
        part = part.strip()
        if not part:
            continue
        if "-" in part:
            a, b = part.split("-", 1)
            ids.update(range(int(a), int(b) + 1))
        else:
            ids.add(int(part))
    missing = ids - valid_ids
    if missing:
        sys.exit(f"ids not in transcript: {sorted(missing)}")
    return ids


# ----------------------------------------------------------------- TUI
class Player:
    """Plays audio with ffplay in the background; one sound at a time."""

    def __init__(self):
        self.proc = None
        self.available = shutil.which("ffplay") is not None

    def stop(self):
        if self.proc and self.proc.poll() is None:
            self.proc.terminate()
        self.proc = None

    def play(self, args):
        self.stop()
        self.proc = subprocess.Popen(
            ["ffplay", "-nodisp", "-autoexit", "-nostdin", "-loglevel", "quiet"] + args,
            stdin=subprocess.DEVNULL, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)


def tui(stdscr, args, segs):
    curses.curs_set(0)
    curses.use_default_colors()
    curses.init_pair(1, curses.COLOR_GREEN, -1)
    curses.init_pair(2, curses.COLOR_YELLOW, -1)
    curses.init_pair(3, curses.COLOR_CYAN, -1)

    flt = dialogue_filter(probe_channels(args.input))
    player = Player()
    selected = set()
    cur = 0
    top = 0
    status = "space = select, p = play line, b = build, q = quit"

    def chosen():
        return [s for s in segs if s["id"] in selected]

    def build():
        c = chosen()
        if not c:
            return "nothing selected"
        try:
            d = build_reference(args.input, c, args.out, args.gap, args.pad)
        except subprocess.CalledProcessError as e:
            return f"ffmpeg failed: {e}"
        return f"wrote {args.out} ({d:.1f}s from {len(c)} lines)"

    while True:
        stdscr.erase()
        h, w = stdscr.getmaxyx()
        list_h = max(1, h - 4)
        if cur < top:
            top = cur
        if cur >= top + list_h:
            top = cur - list_h + 1

        total = total_duration(chosen(), args.gap, args.pad)
        head = f" {Path(args.input).name}  |  selected {len(selected)}  |  total {total:.1f}s  |  gap {args.gap}s"
        stdscr.addnstr(0, 0, head.ljust(w), w - 1, curses.A_REVERSE)

        for row in range(list_h):
            i = top + row
            if i >= len(segs):
                break
            s = segs[i]
            mark = "[x]" if s["id"] in selected else "[ ]"
            line = f" {mark} {s['id']:>4} {s['start']:>7.1f}s {s['end'] - s['start']:>4.1f}s  {s['text']}"
            attr = curses.A_NORMAL
            if s["id"] in selected:
                attr |= curses.color_pair(1)
            if i == cur:
                attr |= curses.A_REVERSE
            stdscr.addnstr(1 + row, 0, line, w - 1, attr)

        hint = " Chatterbox likely uses only ~10 s of a reference; 10-20 s is plenty" if total > 20 else ""
        stdscr.addnstr(h - 3, 0, hint, w - 1, curses.color_pair(2))
        stdscr.addnstr(h - 2, 0, " " + status, w - 1, curses.color_pair(3))
        keys = " j/k move  space select  p play line  P play built  b build  c clear  q quit"
        stdscr.addnstr(h - 1, 0, keys.ljust(w), w - 1, curses.A_REVERSE)
        stdscr.refresh()

        k = stdscr.getch()
        if k in (ord("q"), 27):
            player.stop()
            return
        elif k in (curses.KEY_DOWN, ord("j")):
            cur = min(cur + 1, len(segs) - 1)
        elif k in (curses.KEY_UP, ord("k")):
            cur = max(cur - 1, 0)
        elif k == curses.KEY_NPAGE:
            cur = min(cur + list_h, len(segs) - 1)
        elif k == curses.KEY_PPAGE:
            cur = max(cur - list_h, 0)
        elif k == ord("g"):
            cur = 0
        elif k == ord("G"):
            cur = len(segs) - 1
        elif k == ord(" "):
            sid = segs[cur]["id"]
            selected.symmetric_difference_update({sid})
            cur = min(cur + 1, len(segs) - 1)
        elif k == ord("c"):
            selected.clear()
            status = "selection cleared"
        elif k == ord("p"):
            if not player.available:
                status = "ffplay not found; install ffmpeg's ffplay to preview"
            else:
                start, dur = seg_window(segs[cur], args.pad)
                player.play(["-ss", f"{start:.3f}", "-t", f"{dur:.3f}", "-af", flt, str(args.input)])
                status = f"playing line {segs[cur]['id']}"
        elif k in (ord("b"), 10, 13, curses.KEY_ENTER):
            status = build()
        elif k == ord("P"):
            if not player.available:
                status = "ffplay not found; install ffmpeg's ffplay to preview"
            else:
                status = build()
                if status.startswith("wrote"):
                    player.play([str(args.out)])


# ----------------------------------------------------------------- main
def main():
    p = argparse.ArgumentParser(description=__doc__,
                                formatter_class=argparse.RawDescriptionHelpFormatter)
    p.add_argument("--input", required=True, help="source .mkv/.mp4")
    p.add_argument("--transcript", default="work/transcript.json")
    p.add_argument("--out", default="ref.wav")
    p.add_argument("--gap", type=float, default=0.25, help="silence between lines, seconds")
    p.add_argument("--pad", type=float, default=0.05, help="extra audio kept around each line, seconds")
    p.add_argument("--select", help="skip the UI: ids like 3,7,12-15")
    args = p.parse_args()

    transcript = json.loads(Path(args.transcript).read_text(encoding="utf-8"))
    segs = transcript.get("segments") if isinstance(transcript, dict) else transcript
    if not isinstance(segs, list):
        sys.exit("transcript must be a list or contain a 'segments' list")
    if not segs:
        sys.exit("transcript is empty")

    if args.select:
        ids = parse_select(args.select, {s["id"] for s in segs})
        chosen = [s for s in segs if s["id"] in ids]
        d = build_reference(args.input, chosen, args.out, args.gap, args.pad)
        print(f"wrote {args.out} ({d:.1f}s from {len(chosen)} lines)")
        return

    curses.wrapper(tui, args, segs)
    if Path(args.out).exists():
        print(f"reference clip: {args.out}")


if __name__ == "__main__":
    main()