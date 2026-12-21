#!/usr/bin/env python3
"""Trim silence from the beginning and end of audio files.

Uses ffmpeg (no Python packages needed): the silenceremove filter cuts leading
silence, then the clip is reversed, cut again and reversed back to remove the
trailing silence. Silence inside the clip is left alone.

    python utils/trim_silence.py public/*.mp3 --in-place
    python utils/trim_silence.py clip.wav -o trimmed/
    python utils/trim_silence.py public/*.mp3 --dry-run

Lossy formats (MP3, OGG, AAC) are re-encoded at the original bitrate.
"""

from __future__ import annotations

import argparse
import json
import shutil
import subprocess
import sys
import tempfile
from pathlib import Path


def probe(ffprobe: str, path: Path) -> dict:
    out = subprocess.run(
        [ffprobe, "-v", "error", "-show_entries", "format=duration,bit_rate", "-of", "json", str(path)],
        check=True,
        capture_output=True,
        text=True,
    ).stdout
    return json.loads(out)["format"]


def trim_filter(threshold_db: float, min_silence: float) -> str:
    cut = f"silenceremove=start_periods=1:start_duration={min_silence}:start_threshold={threshold_db}dB:detection=peak"
    return f"{cut},areverse,{cut},areverse"


def trim(ffmpeg: str, ffprobe: str, src: Path, dst: Path, threshold_db: float, min_silence: float) -> tuple[float, float]:
    """Write the trimmed `src` to `dst`; returns (old, new) duration in seconds."""
    info = probe(ffprobe, src)
    cmd = [ffmpeg, "-hide_banner", "-loglevel", "error", "-y", "-i", str(src), "-af", trim_filter(threshold_db, min_silence)]
    # Keep the bitrate of lossy sources instead of ffmpeg's default.
    if src.suffix.lower() in {".mp3", ".ogg", ".m4a", ".aac", ".opus"} and info.get("bit_rate"):
        cmd += ["-b:a", str(round(int(info["bit_rate"]) / 1000)) + "k"]
    # Drop cover art and other non-audio streams; keep the tags.
    cmd += ["-map", "0:a", "-map_metadata", "0", str(dst)]
    subprocess.run(cmd, check=True)
    return float(info["duration"]), float(probe(ffprobe, dst)["duration"])


def main() -> int:
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("files", nargs="+", type=Path, help="audio files to trim")
    where = ap.add_mutually_exclusive_group(required=True)
    where.add_argument("--in-place", action="store_true", help="overwrite each file with its trimmed version")
    where.add_argument("-o", "--out-dir", type=Path, help="write trimmed files here (same names)")
    where.add_argument("--dry-run", action="store_true", help="only report how much would be trimmed")
    ap.add_argument("-t", "--threshold", type=float, default=-60.0, help="silence is quieter than this, in dBFS (default -60)")
    ap.add_argument("-m", "--min-silence", type=float, default=0.0, help="ignore silences shorter than this many seconds (default 0)")
    ap.add_argument("--ffmpeg", default=shutil.which("ffmpeg"), help="path to ffmpeg")
    args = ap.parse_args()

    if not args.ffmpeg:
        ap.error("ffmpeg not found on PATH; install it or pass --ffmpeg")
    ffprobe = str(Path(args.ffmpeg).with_name("ffprobe"))
    if not Path(ffprobe).exists():
        ffprobe = shutil.which("ffprobe") or ap.error("ffprobe not found next to ffmpeg or on PATH")
    if args.out_dir:
        args.out_dir.mkdir(parents=True, exist_ok=True)

    failed = 0
    with tempfile.TemporaryDirectory() as tmp:
        for src in args.files:
            if not src.is_file():
                print(f"skip  {src}: not a file", file=sys.stderr)
                failed += 1
                continue
            out = Path(tmp) / src.name
            try:
                before, after = trim(args.ffmpeg, ffprobe, src, out, args.threshold, args.min_silence)
            except subprocess.CalledProcessError as e:
                print(f"fail  {src}: {e.stderr or e}", file=sys.stderr)
                failed += 1
                continue
            if after <= 0.01:
                print(f"skip  {src}: the whole file is below {args.threshold} dB; left unchanged", file=sys.stderr)
                continue
            if not args.dry_run:
                dst = src if args.in_place else args.out_dir / src.name
                shutil.move(str(out), dst)
            print(f"{'would trim' if args.dry_run else 'trimmed'}  {src}: {before:.3f}s -> {after:.3f}s (-{before - after:.3f}s)")
    return 1 if failed else 0


if __name__ == "__main__":
    sys.exit(main())
