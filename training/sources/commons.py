#!/usr/bin/env python3
"""
Public-domain (US-government) American-football photos and video from Wikimedia Commons.

    python -m training.sources.commons --out /tmp/ft/commons [--max-images 400] [--max-videos 40] [--list-only]

Searches the File namespace through the MediaWiki API, then reads each file's licence from its
`extmetadata` (never assumed from the search) and keeps only PD-USGov* works without a "courtesy"
or network credit (training.licences.vet_commons). The held-out eval photos listed in
scripts/detector/commons-pd.json are refused by title, and the pipeline's pHash check catches
re-uploads of them. Writes:
    <out>/images/*.jpg     1280 px wide renders of accepted photos
    <out>/videos/*         accepted video files (original upload; size-capped)
    <out>/files.json       [{path, title, kind, game, url}] for frames.py / pseudolabel.py
    <out>/commons-manifest.json  every decision with reasons
Nothing here is committed: it runs in GitHub Actions (the dev sandbox cannot reach Commons).
"""
from __future__ import annotations

import argparse
import json
import re
import sys
import time
import urllib.error
import urllib.parse
import urllib.request
from pathlib import Path
from typing import Any, Iterator

from training import coco as C
from training import licences

API = "https://commons.wikimedia.org/w/api.php"
UA = "gridiron-coach-training/1.0 (GitHub Actions; detector fine-tuning)"
REPO = Path(__file__).resolve().parents[2]
# Plain full-text searches in the File namespace. The licence filter does the real work; these only
# have to find US-government football media (service academies, base teams, DoD photo desks).
QUERIES = [
    "Army Navy game football",
    "Navy Midshipmen football",
    "Army Black Knights football",
    "Air Force Falcons football",
    "Naval Academy football game",
    "Military Academy football game",
    "Air Force Academy football game",
    "Coast Guard Academy football",
    "Merchant Marine Academy football",
    "Marine Corps football game",
    "high school football game Marine",
    "high school football base",
    "football game Fort",
    "Commander-in-Chief's Trophy football",
    "football kickoff Navy",
    "football scrimmage Army",
    "football filetype:video",
    "American football filetype:video",
    "Army Navy filetype:video",
]


def heldout_titles() -> set[str]:
    f = REPO / "scripts/detector/commons-pd.json"
    if not f.exists():
        return set()
    return {im["title"] for im in json.loads(f.read_text())["images"]}


def _get(params: dict[str, str]) -> dict[str, Any]:
    url = f"{API}?{urllib.parse.urlencode({**params, 'format': 'json', 'formatversion': '2'})}"
    for attempt in range(6):
        time.sleep(1.0 if attempt == 0 else 2.0 * 2**attempt)  # Commons rate-limits bursts
        try:
            with urllib.request.urlopen(urllib.request.Request(url, headers={"User-Agent": UA}), timeout=60) as r:
                return json.loads(r.read())
        except (urllib.error.URLError, json.JSONDecodeError, TimeoutError) as e:
            print(f"retry {attempt + 1}: {e}", file=sys.stderr)
    raise RuntimeError(f"Commons API failed: {url[:120]}")


def search_files(query: str, limit: int) -> Iterator[dict[str, Any]]:
    """Yield page records (title + imageinfo with extmetadata) for a File-namespace search."""
    cont: dict[str, str] = {}
    got = 0
    while got < limit:
        res = _get({"action": "query", "generator": "search", "gsrsearch": query, "gsrnamespace": "6", "gsrlimit": "50",
                    "prop": "imageinfo", "iiprop": "url|extmetadata|size|mime|mediatype", "iiurlwidth": "1280", **cont})
        pages = (res.get("query") or {}).get("pages") or []
        for p in pages:
            got += 1
            yield p
        if "continue" not in res or not pages:
            return
        cont = {k: str(v) for k, v in res["continue"].items()}


def download(url: str, dest: Path, max_bytes: int) -> bool:
    req = urllib.request.Request(url, headers={"User-Agent": UA})
    for attempt in range(4):
        try:
            with urllib.request.urlopen(req, timeout=300) as r:
                size = int(r.headers.get("Content-Length") or 0)
                if max_bytes and size > max_bytes:
                    print(f"skip (too large, {size / 1e6:.0f} MB): {url}", file=sys.stderr)
                    return False
                dest.write_bytes(r.read())
                return True
        except (urllib.error.URLError, TimeoutError) as e:
            print(f"download retry {attempt + 1}: {e}", file=sys.stderr)
            time.sleep(3 * 2**attempt)
    return False


def safe_name(title: str) -> str:
    return re.sub(r"[^A-Za-z0-9._-]+", "_", title)[:150]


def main(argv: list[str] | None = None) -> int:
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("--out", type=Path, required=True)
    ap.add_argument("--per-query", type=int, default=200)
    ap.add_argument("--max-images", type=int, default=600)
    ap.add_argument("--max-videos", type=int, default=40)
    ap.add_argument("--max-video-mb", type=int, default=400)
    ap.add_argument("--list-only", action="store_true", help="vet and count, download nothing")
    a = ap.parse_args(argv)

    held = heldout_titles()
    seen: set[str] = set()
    decisions: list[licences.Decision] = []
    files: list[dict[str, Any]] = []
    n_img = n_vid = 0
    (a.out / "images").mkdir(parents=True, exist_ok=True)
    (a.out / "videos").mkdir(parents=True, exist_ok=True)
    for q in QUERIES:
        n_q = 0
        for page in search_files(q, a.per_query):
            title = page["title"].removeprefix("File:")
            if title in seen:
                continue
            seen.add(title)
            info = (page.get("imageinfo") or [{}])[0]
            mediatype = (info.get("mediatype") or "").upper()
            mime = info.get("mime") or ""
            kind = "video" if mediatype == "VIDEO" or mime.startswith("video/") else "image" if mediatype == "BITMAP" else None
            if kind is None:
                continue  # audio, pdf, svg...
            d = licences.vet_commons(title, info.get("extmetadata") or {}, held)
            d.extra.update({"kind": kind, "mime": mime, "width": info.get("width"), "height": info.get("height"), "query": q})
            decisions.append(d)
            if not d.accepted:
                continue
            n_q += 1
            if a.list_only:
                continue
            if kind == "image" and n_img < a.max_images:
                dest = a.out / "images" / (safe_name(Path(title).stem) + ".jpg")
                if download(info.get("thumburl") or info["url"], dest, 50_000_000):
                    n_img += 1
                    files.append({"path": str(dest), "title": title, "kind": kind, "game": C.game_key(title), "url": d.url})
            elif kind == "video" and n_vid < a.max_videos:
                dest = a.out / "videos" / safe_name(title)
                if download(info["url"], dest, a.max_video_mb * 1_000_000):
                    n_vid += 1
                    files.append({"path": str(dest), "title": title, "kind": kind, "game": C.game_key(title), "url": d.url})
        print(f"query {q!r}: {n_q} new usable files", file=sys.stderr)
    acc = [d for d in decisions if d.accepted]
    licences.write_manifest(decisions, a.out / "commons-manifest.json")
    (a.out / "files.json").write_text(json.dumps(files, indent=1))
    reasons: dict[str, int] = {}
    for d in decisions:
        if not d.accepted:
            reasons[d.reasons[0].split("(")[0].strip()] = reasons.get(d.reasons[0].split("(")[0].strip(), 0) + 1
    print(f"COMMONS vetted {len(decisions)} files: usable PD-USGov {len(acc)} "
          f"({sum(d.extra['kind'] == 'image' for d in acc)} images, {sum(d.extra['kind'] == 'video' for d in acc)} videos); "
          f"downloaded {n_img} images, {n_vid} videos")
    for r, n in sorted(reasons.items(), key=lambda x: -x[1])[:12]:
        print(f"COMMONS refused {n}: {r}")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
