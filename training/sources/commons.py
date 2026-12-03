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
    <out>/videos/*         accepted videos (720p/480p transcode, else the original; size-capped)
    <out>/files.json       [{path, title, kind, game, url}] for frames.py / pseudolabel.py
    <out>/commons-manifest.json  every decision with reasons
Nothing here is committed: it runs in GitHub Actions (the dev sandbox cannot reach Commons).
"""
from __future__ import annotations

import argparse
import json
import re
import shutil
import sys
import time
import urllib.error
import urllib.parse
import urllib.request
from pathlib import Path
from typing import Any, Callable, Iterator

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
    "Army Navy football filetype:video",
]
# A file must say it is about football (title, description or categories). Search hits on "Army" / "Navy"
# alone brought in band concerts, hospital and aircraft footage (kernel v8: most of its 40 videos).
FOOTBALL = re.compile(r"football|gridiron|touchdown|quarterback|kickoff|kick-off|scrimmage|line of scrimmage|fumble|end zone", re.I)


def about_football(title: str, ext: dict[str, Any]) -> bool:
    v = lambda k: str((ext.get(k) or {}).get("value", "") if isinstance(ext.get(k), dict) else ext.get(k) or "")  # noqa: E731
    return bool(FOOTBALL.search(" ".join((title, v("ImageDescription"), v("ObjectName"), v("Categories")))))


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
            ra = e.headers.get("Retry-After") if isinstance(e, urllib.error.HTTPError) and e.headers else None
            if ra and ra.isdigit():
                time.sleep(min(float(ra), 120.0))  # the API's own rate-limit hint, on top of the backoff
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


class Downloader:
    """Polite fetcher for upload.wikimedia.org, which answers bursts with HTTP 429.

    Spaces requests `interval` seconds apart, honours Retry-After, and trips a breaker after
    `max_fails` files in a row fail on 429s (or once `budget` seconds are spent), so a rate limit ends
    the download phase with what was fetched instead of retrying every remaining file until the
    Actions job times out (run 46784248940).
    """

    def __init__(self, interval: float = 1.5, max_fails: int = 6, budget: float = 0,
                 sleep: Callable[[float], None] = time.sleep, clock: Callable[[], float] = time.monotonic,
                 opener: Callable[..., Any] = urllib.request.urlopen):
        self.interval, self.max_fails, self.budget = interval, max_fails, budget
        self.sleep, self.clock, self.opener = sleep, clock, opener
        self.start = clock()
        self.last = -1e9
        self.fails = 0
        self.stopped = ""

    def _wait(self) -> None:
        gap = self.interval - (self.clock() - self.last)
        if gap > 0:
            self.sleep(gap)
        self.last = self.clock()

    def get(self, url: str, dest: Path, max_bytes: int) -> bool | None:
        """True = saved, False = skipped (too large / missing), None = gave up on rate limits."""
        if self.stopped:
            return None
        if self.budget and self.clock() - self.start > self.budget:
            self.stopped = f"time budget of {self.budget / 60:.0f} min spent"
            return None
        limited = False
        for attempt in range(4):
            self._wait()
            try:
                with self.opener(urllib.request.Request(url, headers={"User-Agent": UA}), timeout=300) as r:
                    size = int(r.headers.get("Content-Length") or 0)
                    if max_bytes and size > max_bytes:
                        print(f"skip (too large, {size / 1e6:.0f} MB): {url}", file=sys.stderr)
                        self.fails = 0
                        return False
                    with open(dest, "wb") as f:
                        shutil.copyfileobj(r, f, 1 << 20)
                    self.fails = 0
                    return True
            except urllib.error.HTTPError as e:
                if e.code == 404:
                    return False
                limited = e.code == 429
                ra = e.headers.get("Retry-After") if e.headers else None
                wait = min(float(ra), 120.0) if ra and ra.isdigit() else 5.0 * 2**attempt
                print(f"download retry {attempt + 1}: HTTP {e.code}, waiting {wait:.0f} s", file=sys.stderr)
                self.sleep(wait)
            except (urllib.error.URLError, TimeoutError, OSError) as e:
                print(f"download retry {attempt + 1}: {e}", file=sys.stderr)
                self.sleep(3 * 2**attempt)
        dest.unlink(missing_ok=True)
        if limited:
            self.fails += 1
            if self.fails >= self.max_fails:
                self.stopped = f"{self.fails} files in a row refused with HTTP 429"
            return None
        return False


def video_urls(url: str) -> list[str]:
    """Commons' 720p/480p WebM transcodes first (a fraction of the original's size; frames.py
    decodes at most 1280 px wide anyway), then the original upload."""
    m = re.match(r"(https://upload\.wikimedia\.org/wikipedia/commons)/([0-9a-f])/([0-9a-f]{2})/([^/?#]+)", url)
    if not m:
        return [url]
    base, a, ab, name = m.groups()
    t = f"{base}/transcoded/{a}/{ab}/{name}/{name}"
    return [f"{t}.720p.vp9.webm", f"{t}.480p.vp9.webm", url]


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
    ap.add_argument("--interval", type=float, default=1.5, help="seconds between file downloads (Commons rate-limits bursts)")
    ap.add_argument("--budget-min", type=float, default=45, help="stop downloading after this many minutes (0 = no limit)")
    a = ap.parse_args(argv)

    held = heldout_titles()
    seen: set[str] = set()
    decisions: list[licences.Decision] = []
    files: list[dict[str, Any]] = []
    n_img = n_vid = 0
    dl = Downloader(interval=a.interval, budget=a.budget_min * 60)
    stop_note = ""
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
            if d.accepted and not about_football(title, info.get("extmetadata") or {}):
                d.accepted, d.used_for, d.reasons = False, "none", ["off-topic: title, description and categories never mention football"]
            d.extra.update({"kind": kind, "mime": mime, "width": info.get("width"), "height": info.get("height"), "query": q})
            decisions.append(d)
            if not d.accepted:
                continue
            n_q += 1
            if a.list_only:
                continue
            if dl.stopped:
                if not stop_note:
                    stop_note = dl.stopped
                    print(f"COMMONS downloads stopped: {stop_note}; keeping {n_img} images, {n_vid} videos", file=sys.stderr)
                continue  # keep vetting for the manifest
            if kind == "image" and n_img < a.max_images:
                dest = a.out / "images" / (safe_name(Path(title).stem) + ".jpg")
                if dl.get(info.get("thumburl") or info["url"], dest, 50_000_000):
                    n_img += 1
                    files.append({"path": str(dest), "title": title, "kind": kind, "game": C.game_key(title), "url": d.url})
            elif kind == "video" and n_vid < a.max_videos:
                dest = a.out / "videos" / safe_name(title)
                for u in video_urls(info["url"]):
                    ok = dl.get(u, dest, a.max_video_mb * 1_000_000)
                    if ok or ok is None:
                        break
                if ok:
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
          f"downloaded {n_img} images, {n_vid} videos" + (f" (downloads stopped early: {stop_note})" if stop_note else ""))
    for r, n in sorted(reasons.items(), key=lambda x: -x[1])[:12]:
        print(f"COMMONS refused {n}: {r}")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
