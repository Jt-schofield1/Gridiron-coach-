#!/usr/bin/env python3
"""
US-military football photos and video from DVIDS (dvidshub.net), gated on DVIDS_API_KEY.

    DVIDS_API_KEY=... python -m training.sources.dvids --out /tmp/ft/dvids [--max-images 300] [--max-videos 30]

DVIDS media made by service members on duty are US-government works (public domain). Items
credited "courtesy" (supplied by a school, a network or a team) are not, and are skipped, as are
items naming a network or news agency (training.licences.vet_dvids). Without a key this prints a
note and exits 0, so the pipeline runs on the other sources. Output layout matches commons.py:
    <out>/images, <out>/videos, <out>/files.json, <out>/dvids-manifest.json
"""
from __future__ import annotations

import argparse
import json
import os
import sys
import time
import urllib.error
import urllib.parse
import urllib.request
from pathlib import Path
from typing import Any

from training import coco as C
from training import licences
from training.sources.commons import download, safe_name

API = "https://api.dvidshub.net"
QUERIES = ["football game", "Army Navy game", "football Academy", "high school football", "flag football"]


def _get(path: str, params: dict[str, Any], key: str) -> dict[str, Any]:
    q = urllib.parse.urlencode({**params, "api_key": key}, doseq=True)
    for attempt in range(4):
        try:
            with urllib.request.urlopen(urllib.request.Request(f"{API}/{path}?{q}", headers={"User-Agent": "gridiron-coach-training"}), timeout=60) as r:
                return json.loads(r.read())
        except (urllib.error.URLError, TimeoutError, json.JSONDecodeError) as e:
            print(f"DVIDS retry {attempt + 1}: {e}", file=sys.stderr)
            time.sleep(3 * 2**attempt)
    raise RuntimeError(f"DVIDS {path} failed")


def credit_text(asset: dict[str, Any]) -> str:
    c = asset.get("credit")
    if isinstance(c, list):
        return "; ".join(str(x.get("name") if isinstance(x, dict) else x) for x in c)
    return str(c or "")


def best_video_file(asset: dict[str, Any]) -> str | None:
    files = [f for f in asset.get("files") or [] if isinstance(f, dict) and str(f.get("type", "video/mp4")).startswith("video")]
    files = [f for f in files if (f.get("width") or 0) <= 1920] or files
    if not files:
        return None
    return max(files, key=lambda f: f.get("width") or 0).get("src")


def main(argv: list[str] | None = None) -> int:
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("--out", type=Path, required=True)
    ap.add_argument("--pages", type=int, default=4)
    ap.add_argument("--max-images", type=int, default=300)
    ap.add_argument("--max-videos", type=int, default=30)
    ap.add_argument("--max-video-mb", type=int, default=400)
    a = ap.parse_args(argv)
    key = os.environ.get("DVIDS_API_KEY")
    if not key:
        print("DVIDS_API_KEY is not set: skipping DVIDS (free key at https://api.dvidshub.net)")
        return 0
    (a.out / "images").mkdir(parents=True, exist_ok=True)
    (a.out / "videos").mkdir(parents=True, exist_ok=True)
    seen: set[str] = set()
    decisions: list[licences.Decision] = []
    files: list[dict[str, Any]] = []
    n_img = n_vid = 0
    for q in QUERIES:
        for page in range(1, a.pages + 1):
            res = _get("search", {"q": q, "type[]": ["image", "video"], "max_results": 50, "page": page}, key)
            items = res.get("results") or []
            for it in items:
                aid = str(it.get("id"))
                if aid in seen:
                    continue
                seen.add(aid)
                asset = (_get("asset", {"id": aid}, key).get("results") or {})
                asset = {**it, **asset, "credit": credit_text(asset) or credit_text(it)}
                d = licences.vet_dvids(asset)
                kind = "video" if aid.startswith("video") else "image"
                d.extra.update({"kind": kind, "query": q})
                decisions.append(d)
                if not d.accepted:
                    continue
                game = C.game_key(str(asset.get("title") or aid))
                if kind == "image" and n_img < a.max_images and asset.get("image"):
                    dest = a.out / "images" / (safe_name(aid) + ".jpg")
                    if download(asset["image"], dest, 50_000_000):
                        n_img += 1
                        files.append({"path": str(dest), "title": asset.get("title"), "kind": kind, "game": game, "url": asset.get("url")})
                elif kind == "video" and n_vid < a.max_videos:
                    src = best_video_file(asset)
                    dest = a.out / "videos" / (safe_name(aid) + ".mp4")
                    if src and download(src, dest, a.max_video_mb * 1_000_000):
                        n_vid += 1
                        files.append({"path": str(dest), "title": asset.get("title"), "kind": kind, "game": game, "url": asset.get("url")})
            if len(items) < 50:
                break
    licences.write_manifest(decisions, a.out / "dvids-manifest.json")
    (a.out / "files.json").write_text(json.dumps(files, indent=1))
    print(f"DVIDS vetted {len(decisions)}, usable {sum(d.accepted for d in decisions)}, downloaded {n_img} images, {n_vid} videos")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
