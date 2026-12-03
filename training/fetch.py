#!/usr/bin/env python3
"""
Fetch every training input in one go (what the GitHub `data` job used to do), so it can run inside the
Kaggle kernel, which has internet, and spend no GitHub Actions minutes. It also runs on any machine
with network access and ffmpeg.

    ROBOFLOW_API_KEY=... [DVIDS_API_KEY=...] python -m training.fetch --root /tmp/gc/data [--smoke]

Writes, under --root:
    heldout/nfl-amfb/{train,valid,test}/   the held-out set (never trained on; test split = benchmark)
    heldout/commons/                       the Commons eval photos (scripts/detector/commons-pd.json)
    heldout-phash.json                     pHash of every held-out image (leakage check)
    roboflow/ commons/ dvids/ frames/      training inputs + *-manifest.json, ATTRIBUTION.md
Videos are deleted once decoded unless --keep-videos.
"""
from __future__ import annotations

import argparse
import json
import os
import shutil
import sys
import time
from pathlib import Path

from training import leakage

HELDOUT_PROJECT = "fh-technikum-wien-m15r2/american-football-player-detection"
HELDOUT_VERSION = 3
REPO = Path(__file__).resolve().parents[1]


def log(msg: str) -> None:
    print(f"[{time.strftime('%H:%M:%S')}] {msg}", flush=True)


def heldout_nfl(dest: Path, key: str) -> Path | None:
    """The nfl-amfb export (all splits). Returns the test split's COCO file."""
    from training.sources import roboflow_ccby as R

    ann = dest / "test" / "_annotations.coco.json"
    if not ann.exists():
        R.download_coco(HELDOUT_PROJECT, HELDOUT_VERSION, key, dest)
    return ann if ann.exists() else None


def heldout_commons(dest: Path) -> int:
    """1280 px renders of the Commons eval photos, so the leakage check can refuse re-uploads of them."""
    from training.sources import commons as CM

    f = REPO / "scripts" / "detector" / "commons-pd.json"
    if not f.exists():
        return 0
    titles = [im["title"] for im in json.loads(f.read_text())["images"]]
    dest.mkdir(parents=True, exist_ok=True)
    dl = CM.Downloader(interval=1.5)
    n = 0
    for t in titles:
        out = dest / (CM.safe_name(Path(t).stem) + ".jpg")
        if out.exists():
            n += 1
            continue
        try:
            res = CM._get({"action": "query", "titles": f"File:{t}", "prop": "imageinfo", "iiprop": "url", "iiurlwidth": "1280"})
            info = ((res.get("query") or {}).get("pages") or [{}])[0].get("imageinfo") or [{}]
            url = info[0].get("thumburl") or info[0].get("url")
        except RuntimeError as e:
            print(f"held-out photo lookup failed for {t}: {e}", file=sys.stderr)
            continue
        if url and dl.get(url, out, 50_000_000):
            n += 1
    return n


def main(argv: list[str] | None = None) -> int:
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("--root", type=Path, required=True)
    ap.add_argument("--sources", default="roboflow,commons,dvids")
    ap.add_argument("--max-videos", type=int, default=40)
    ap.add_argument("--thumbs", type=int, default=3, help="sample frames per licence-clean Roboflow set, printed for the footage check")
    ap.add_argument("--smoke", action="store_true", help="a handful of images and one short clip")
    ap.add_argument("--keep-videos", action="store_true")
    a = ap.parse_args(argv)
    root = a.root.resolve()
    root.mkdir(parents=True, exist_ok=True)
    key = os.environ.get("ROBOFLOW_API_KEY", "")
    t0 = time.time()

    held_dirs: list[Path] = []
    summary: dict[str, object] = {}
    if key:
        test = heldout_nfl(root / "heldout" / "nfl-amfb", key)
        held_dirs.append(root / "heldout" / "nfl-amfb")
        summary["heldout_test"] = str(test.relative_to(root)) if test else None
    else:
        log("ROBOFLOW_API_KEY is not set: no held-out nfl-amfb set and no CC BY sets")
    n = heldout_commons(root / "heldout" / "commons")
    if n:
        held_dirs.append(root / "heldout" / "commons")
    held = root / "heldout-phash.json"
    if held_dirs:
        leakage.main(["hash", "--out", str(held), *map(str, held_dirs)])
    else:
        leakage.save({}, held)
    log(f"held-out hashes written ({n} Commons photos)")

    if "roboflow" in a.sources and key:
        from training.sources import roboflow_ccby

        extra = ["--max-sets", "1", "--max-images", "12"] if a.smoke else []
        roboflow_ccby.main(["--out", str(root / "roboflow"), "--raw", str(root.parent / "roboflow-raw"),
                            "--heldout-phash", str(held), "--thumbs", str(a.thumbs), *extra])
        log("Roboflow CC BY sets done")
    if "commons" in a.sources:
        from training.sources import commons

        extra = (["--per-query", "25", "--max-images", "10", "--max-videos", "1", "--max-video-mb", "80"] if a.smoke
                 else ["--max-videos", str(a.max_videos)])
        commons.main(["--out", str(root / "commons"), *extra])
        log("Commons done")
    if "dvids" in a.sources and not a.smoke and os.environ.get("DVIDS_API_KEY"):
        from training.sources import dvids

        dvids.main(["--out", str(root / "dvids"), "--max-videos", str(a.max_videos)])
        log("DVIDS done")

    files = [f for f in (root / "commons" / "files.json", root / "dvids" / "files.json") if f.exists()]
    if files:
        from training import frames

        extra = ["--max-seconds", "3", "--max-clips", "1"] if a.smoke else []
        frames.main([*sum((["--files", str(f)] for f in files), []), "--out", str(root / "frames"), "--root", str(root),
                     "--heldout-phash", str(held), *extra])
    if not a.keep_videos:
        for d in (root / "commons" / "videos", root / "dvids" / "videos"):
            shutil.rmtree(d, ignore_errors=True)
    summary["minutes"] = round((time.time() - t0) / 60, 1)
    (root / "fetch-summary.json").write_text(json.dumps(summary, indent=1))
    log(f"FETCH {json.dumps(summary)}")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
