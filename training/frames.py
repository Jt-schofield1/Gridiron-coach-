#!/usr/bin/env python3
"""
Turn the public-domain media (training/sources/*: files.json) into frames for pseudo-labelling.

    python -m training.frames --files /tmp/ft/commons/files.json [--files ...] --out /tmp/ft/frames \
        --heldout-phash /tmp/ft/heldout-phash.json [--max-seconds 120]

Videos are decoded with ffmpeg at 10 fps (what the ByteTrack confirmation in pseudolabel.py is tuned
for) and split into shots where consecutive frames stop looking alike, so a track never spans a
cut. Every 5th frame (2 fps) is a training candidate; candidates and photos are deduplicated by
pHash and anything near a held-out eval image is dropped. Writes <out>/frames.json (paths relative to --root, so the bundle can move to Kaggle):
    {"clips": [{"id", "game", "title", "fps", "frames": [...], "segments": [[a, b), ...], "train": [i, ...]}],
     "stills": [{"path", "game", "title"}], "stats": {...}}
"""
from __future__ import annotations

import argparse
import json
import shutil
import subprocess
import sys
from pathlib import Path
from typing import Any

from training import leakage

TRACK_FPS = 10
TRAIN_FPS = 2
CUT_DISTANCE = 22  # pHash bits that change between consecutive 10 fps frames at a hard cut


def extract(video: Path, out_dir: Path, fps: int = TRACK_FPS, max_seconds: float = 0, width: int = 1280) -> list[Path]:
    """ffmpeg -> JPEG frames at `fps`, at most `width` px wide. Returns the frame paths in order."""
    out_dir.mkdir(parents=True, exist_ok=True)
    cmd = ["ffmpeg", "-nostdin", "-loglevel", "error", "-y", "-i", str(video)]
    if max_seconds:
        cmd += ["-t", str(max_seconds)]
    cmd += ["-vf", f"fps={fps},scale='min({width},iw)':-2", "-q:v", "3", str(out_dir / "%06d.jpg")]
    subprocess.run(cmd, check=True)
    return sorted(out_dir.glob("*.jpg"))


def split_segments(hashes: list[int], cut_distance: int = CUT_DISTANCE, min_len: int = 1) -> list[tuple[int, int]]:
    """Half-open [start, end) shots: a new shot starts where consecutive frames differ by > cut_distance bits."""
    if not hashes:
        return []
    segs, start = [], 0
    for i in range(1, len(hashes)):
        if leakage.hamming(hashes[i - 1], hashes[i]) > cut_distance:
            segs.append((start, i))
            start = i
    segs.append((start, len(hashes)))
    return [s for s in segs if s[1] - s[0] >= min_len]


def train_indices(n: int, every: int = TRACK_FPS // TRAIN_FPS, segments: list[tuple[int, int]] | None = None) -> list[int]:
    """Every `every`-th frame (10 fps -> 2 fps), counted from the start of each shot."""
    segs = segments or [(0, n)]
    return [i for a, b in segs for i in range(a, b, every)]


def main(argv: list[str] | None = None) -> int:
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("--files", type=Path, action="append", required=True)
    ap.add_argument("--out", type=Path, required=True)
    ap.add_argument("--heldout-phash", type=Path)
    ap.add_argument("--max-seconds", type=float, default=45, help="per video (spread the budget over more games)")
    ap.add_argument("--max-total-frames", type=int, default=9000, help="10 fps frames over all videos (Kaggle dataset size, teacher time)")
    ap.add_argument("--max-clips", type=int, default=0)
    ap.add_argument("--root", type=Path, help="paths in frames.json are relative to this (default: parent of --out)")
    a = ap.parse_args(argv)
    root = (a.root or a.out.parent).resolve()
    rel = lambda p: str(Path(p).resolve().relative_to(root))  # noqa: E731
    if not shutil.which("ffmpeg"):
        raise SystemExit("ffmpeg is not installed")
    held = leakage.load(a.heldout_phash) if a.heldout_phash and a.heldout_phash.exists() else {}
    items: list[dict[str, Any]] = []
    for f in a.files:
        if f.exists():
            items += json.loads(f.read_text())
    clips, stills = [], []
    cand: dict[str, int] = {}  # "clip:<i>:<frame>" / "still:<i>" -> hash, in priority order (stills first)
    for i, it in enumerate(x for x in items if x["kind"] == "image"):
        p = Path(it["path"])
        if p.exists():
            try:
                cand[f"still:{len(stills)}"] = leakage.phash_file(p)
                stills.append({"path": rel(p), "game": it["game"], "title": it["title"]})
            except Exception as e:  # noqa: BLE001
                print(f"unreadable {p}: {e}", file=sys.stderr)
    videos = [x for x in items if x["kind"] == "video"]
    if a.max_clips:
        videos = videos[: a.max_clips]
    total = 0
    for vi, it in enumerate(videos):
        left = a.max_total_frames - total
        if left < TRACK_FPS * 2:
            print(f"frame budget spent; {len(videos) - vi} videos not decoded", file=sys.stderr)
            break
        d = a.out / "clips" / f"clip{vi:04d}"
        try:
            frames = extract(Path(it["path"]), d, max_seconds=min(a.max_seconds, left / TRACK_FPS))
        except subprocess.CalledProcessError as e:
            print(f"ffmpeg failed on {it['title']}: {e}", file=sys.stderr)
            continue
        if not frames:
            continue
        total += len(frames)
        hashes = [leakage.phash_file(p) for p in frames]
        segs = split_segments(hashes)
        tr = train_indices(len(frames), segments=segs)
        for t in tr:
            cand[f"clip:{len(clips)}:{t}"] = hashes[t]
        clips.append({"id": f"clip{vi:04d}", "game": it["game"], "title": it["title"], "fps": TRACK_FPS,
                      "frames": [rel(p) for p in frames], "segments": segs, "train": tr})
        print(f"{it['title']}: {len(frames)} frames, {len(segs)} shots, {len(tr)} training candidates", file=sys.stderr)
    leaks = leakage.find_leaks(cand, held) if held else {}
    kept = set(leakage.dedupe({k: v for k, v in cand.items() if k not in leaks}))
    stills = [s for i, s in enumerate(stills) if f"still:{i}" in kept]
    for ci, c in enumerate(clips):
        c["train"] = [t for t in c["train"] if f"clip:{ci}:{t}" in kept]
    stats = {"candidates": len(cand), "heldout_matches": len(leaks), "duplicates": len(cand) - len(leaks) - len(kept),
             "stills": len(stills), "clips": len(clips), "clip_frames": sum(len(c["frames"]) for c in clips),
             "train_frames": sum(len(c["train"]) for c in clips)}
    a.out.mkdir(parents=True, exist_ok=True)
    (a.out / "frames.json").write_text(json.dumps({"clips": clips, "stills": stills, "stats": stats}, indent=1))
    print(f"FRAMES {json.dumps(stats)}")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
