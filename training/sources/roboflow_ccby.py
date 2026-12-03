#!/usr/bin/env python3
"""
List, vet, download and merge CC BY 4.0 American-football player sets from Roboflow Universe.

    ROBOFLOW_API_KEY=... python -m training.sources.roboflow_ccby --out /tmp/ft/roboflow \
        --heldout-phash /tmp/ft/heldout-phash.json [--thumbs 4] [--max-images 0]

Per candidate project: the licence is read from the Roboflow API (never assumed), then
training.licences.vet_roboflow decides (licence, held-out, broadcast/league/Hudl/YouTube/soccer
signs, manual review). Accepted sets are downloaded as COCO, every class is mapped onto the single
`player` class (training.coco.target_class), images are deduplicated across sets by pHash and any
image matching the held-out eval set is dropped. Writes:
    <out>/train|valid/_annotations.coco.json + images
    <out>/roboflow-manifest.json   one decision per candidate, with reasons and image counts
    <out>/ATTRIBUTION.md           credit for every CC BY set used

`--thumbs N` prints N small JPEG samples per licence-clean set as `THUMB <project> <base64>` lines,
for a human to check that the footage is not ripped broadcast (artifacts are not always reachable).
Needs network access to api.roboflow.com: run it in GitHub Actions, not the dev sandbox.
"""
from __future__ import annotations

import argparse
import base64
import io
import json
import os
import sys
import time
import urllib.error
import urllib.parse
import urllib.request
import zipfile
from pathlib import Path
from typing import Any

from training import coco as C
from training import leakage, licences

# Candidates. Seeded from scripts/detector/roboflow.mjs (the eval sets), the old README seed and a
# Universe search for American-football player sets. The licence and footage checks decide; this
# list only says where to look. Soccer sets are listed so their refusal is recorded too.
CANDIDATES = [
    # eval sets (scripts/detector/roboflow.mjs)
    "fh-technikum-wien-m15r2/american-football-player-detection",  # held out
    "elexoft/nfl_player_roles_detection",
    "darshana/nfl-player-detection-06af8",
    # previous README seed
    "bronkscottema/football-players-zm06l",
    "bronkscottema/high-school-football",
    # Universe search: American football players
    "americanfootballcv/american_football_detector",
    "jonathan-kerbelis-h8vqg/high-school-football-yyjqo",
    "sam-stewart-2wjuq/football-players-nfwcz",
    "anikeya1/csci-566-football_player_detection",
    "football-player-identification/football-player-detection-jdtdh",
    "max-schneider-t7ycs/player-detection-e9ek8",
    "otronto/object-detection-football-player",
    "learntracking/football-wjqzr",
    "sciarc/footballplayerdetection-hrz85",
    "football-tkegx/football1-udxft",
    "gaurav-wani-vcqg5/footballandplayerdetection-bxrn4",
    "practice-uvcxz/football-players-detection-ngpgq",
    "dan-fzhxf/football-players-detection-gjtpl",
    "mohaned/football-players-detection-xzfcs",
    "utasshinas/football-players-custom-data",
    "school-research/football-and-player-detection-ef0dh",
    "university-of-michigan-28vnm/sportslocationtracking_players",
    "school-lxm26/nfl_dataset",
    "test-cm1hp/nfl-detection-e42di",
]
SEARCH_TERMS = ["american football players", "american football", "football players", "high school football"]
API = "https://api.roboflow.com"


def _get(url: str, key: str, retries: int = 4) -> Any:
    sep = "&" if "?" in url else "?"
    full = f"{url}{sep}api_key={urllib.parse.quote(key)}"
    for attempt in range(retries):
        try:
            with urllib.request.urlopen(urllib.request.Request(full, headers={"User-Agent": "gridiron-coach-training"}), timeout=60) as r:
                return json.loads(r.read())
        except urllib.error.HTTPError as e:
            if e.code in (400, 401, 403, 404):
                raise
            if attempt == retries - 1:
                raise
            if e.code == 429:  # Universe rate limit: back off properly, longer if the server asks for it
                ra = e.headers.get("Retry-After") if e.headers else None
                time.sleep(max(30.0 * (attempt + 1), min(float(ra), 300.0) if ra and ra.isdigit() else 0.0))
        except (urllib.error.URLError, TimeoutError):
            if attempt == retries - 1:
                raise
        time.sleep(3 * (attempt + 1))
    raise RuntimeError("unreachable")


def search(key: str) -> list[str]:
    """Best effort: Roboflow has no documented Universe search API, so try the known shapes and log what answers."""
    found: list[str] = []
    for term in SEARCH_TERMS:
        for url in (f"{API}/universe/search?q={urllib.parse.quote(term)}", f"{API}/search?q={urllib.parse.quote(term)}&type=dataset"):
            try:
                res = _get(url, key, retries=1)
            except Exception as e:  # noqa: BLE001 - logged, not fatal
                print(f"search {url.split('?')[0]} {term!r}: {e}", file=sys.stderr)
                continue
            items = res.get("results") or res.get("projects") or res.get("data") or []
            for it in items if isinstance(items, list) else []:
                slug = it.get("url") or it.get("id") or ""
                slug = "/".join(str(slug).replace("https://universe.roboflow.com/", "").strip("/").split("/")[:2])
                if slug.count("/") == 1 and slug not in found:
                    found.append(slug)
            print(f"search {term!r}: {len(items) if isinstance(items, list) else 0} results", file=sys.stderr)
    return found


def project_meta(project: str, key: str) -> dict[str, Any]:
    info = _get(f"{API}/{project}", key)
    p = info.get("project") or {}
    versions = [v for v in info.get("versions") or [] if isinstance(v, dict)]
    nums = sorted(int(str(v.get("id", "")).split("/")[-1]) for v in versions if str(v.get("id", "")).split("/")[-1].isdigit())
    return {
        "license": p.get("license") or info.get("license"),
        "name": p.get("name"),
        "annotation": p.get("annotation"),
        "type": p.get("type"),
        "images": p.get("images"),
        "classes": p.get("classes") or {},
        "workspace_name": (info.get("workspace") or {}).get("name"),
        "versions": nums or list(range(int(p["versions"]), 0, -1)) if isinstance(p.get("versions"), int) and not nums else nums,
        "version_images": {int(str(v["id"]).split("/")[-1]): v.get("images") for v in versions if str(v.get("id", "")).split("/")[-1].isdigit()},
    }


def download_coco(project: str, version: int, key: str, dest: Path) -> Path:
    link = None
    for _ in range(40):
        ex = _get(f"{API}/{project}/{version}/coco", key)
        link = (ex.get("export") or {}).get("link")
        if link:
            break
        time.sleep(5)
    if not link:
        raise RuntimeError(f"no COCO export link for {project}/{version}")
    dest.mkdir(parents=True, exist_ok=True)
    with urllib.request.urlopen(link, timeout=600) as r:
        data = r.read()
    with zipfile.ZipFile(io.BytesIO(data)) as z:
        for m in z.namelist():  # zip-slip guard: only plain relative names
            if m.startswith("/") or ".." in Path(m).parts:
                raise RuntimeError(f"unsafe path in export zip: {m}")
        z.extractall(dest)
    return dest


def thumbs(split_dir: Path, n: int) -> list[str]:
    from PIL import Image

    out = []
    for p in sorted(x for x in split_dir.iterdir() if x.suffix.lower() in C.IMAGE_EXTS)[:: max(1, len(list(split_dir.iterdir())) // max(n, 1))][:n]:
        with Image.open(p) as im:
            im = im.convert("RGB")
            im.thumbnail((360, 360))
            buf = io.BytesIO()
            im.save(buf, "JPEG", quality=60)
            out.append(base64.b64encode(buf.getvalue()).decode())
    return out


def _fetch_set(project: str, d: licences.Decision, meta: dict[str, Any], key: str, raw: Path) -> Path | None:
    """Download a set's latest version; on failure mark the decision unused and return None."""
    version = max(meta["versions"]) if meta["versions"] else None
    if version is None:
        for v in range(6, 0, -1):
            try:
                _get(f"{API}/{project}/{v}", key, retries=1)
                version = v
                break
            except Exception:  # noqa: BLE001
                continue
    if version is None:
        d.accepted, d.used_for = False, "none"
        d.reasons.append("no downloadable version")
        return None
    d.extra["version"] = version
    try:
        return download_coco(project, version, key, raw / project.replace("/", "__"))
    except Exception as e:  # noqa: BLE001
        d.accepted, d.used_for = False, "none"
        d.reasons.append(f"download failed: {e}")
        return None


def _print_thumbs(project: str, dest: Path, n: int) -> None:
    for t in thumbs(next((dest / s for s in C.SPLITS if (dest / s).is_dir()), dest), n) if n else []:
        print(f"THUMB {project} {t}", flush=True)


def main(argv: list[str] | None = None) -> int:
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("--out", type=Path, required=True)
    ap.add_argument("--raw", type=Path, help="where exports are unpacked (default <out>/../roboflow-raw)")
    ap.add_argument("--heldout-phash", type=Path, help="leakage.py hash output for the held-out eval images")
    ap.add_argument("--projects", help="comma list to use instead of the built-in candidates")
    ap.add_argument("--no-search", action="store_true")
    ap.add_argument("--thumbs", type=int, default=0)
    ap.add_argument("--max-images", type=int, default=0, help="cap images per set (smoke runs)")
    ap.add_argument("--max-sets", type=int, default=0, help="cap accepted sets (smoke runs)")
    a = ap.parse_args(argv)

    key = os.environ.get("ROBOFLOW_API_KEY")
    if not key:
        print("ROBOFLOW_API_KEY is not set: no Roboflow sets (add a free key as a repository secret)", file=sys.stderr)
        return 2
    raw = a.raw or a.out.parent / "roboflow-raw"
    candidates = a.projects.split(",") if a.projects else list(CANDIDATES)
    if not a.no_search and not a.projects:
        for s in search(key):
            if s not in candidates:
                candidates.append(s)

    held = leakage.load(a.heldout_phash) if a.heldout_phash and a.heldout_phash.exists() else {}
    if not held:
        print("WARNING: no held-out hashes given; the leakage check cannot run", file=sys.stderr)
    decisions: list[licences.Decision] = []
    pool: list[tuple[str, str, Path, dict[str, Any], str]] = []  # (project, split, dir, coco, file_name)
    accepted_sets = 0
    review: list[tuple[str, licences.Decision, dict[str, Any]]] = []
    for project in candidates:
        try:
            meta = project_meta(project, key)
        except Exception as e:  # noqa: BLE001
            d = licences.Decision("roboflow", project, False, None, reasons=[f"API lookup failed: {e}"], used_for="none",
                                  url=f"https://universe.roboflow.com/{project}")
            decisions.append(d)
            print(f"VET {json.dumps({'project': project, 'accepted': False, 'reasons': d.reasons})}")
            continue
        d = licences.vet_roboflow(project, meta)
        d.extra = {"listed_images": meta["images"], "classes": meta["classes"], "versions": meta["versions"], "type": meta["type"]}
        decisions.append(d)
        print(f"VET {json.dumps({'project': project, 'accepted': d.accepted, 'licence': meta['license'], 'images': meta['images'], 'classes': meta['classes'], 'name': meta['name'], 'reasons': d.reasons})}")
        want = d.accepted and (not a.max_sets or accepted_sets < a.max_sets)
        # samples for the footage check: sets awaiting review, and accepted ones (to re-check)
        show = a.thumbs and (d.used_for == "pending-review" or d.accepted)
        if not (want or show):
            if d.accepted:
                d.accepted, d.used_for = False, "none"
                d.reasons.append(f"not used: --max-sets {a.max_sets} reached (smoke run)")
            continue
        if not want:
            # review samples only: fetched after every set we train on, so the export API's rate limit
            # (kernel v8: HTTP 429 on six review-only sets) never costs training data
            review.append((project, d, meta))
            continue
        dest = _fetch_set(project, d, meta, key, raw)
        if dest is None:
            continue
        _print_thumbs(project, dest, a.thumbs)
        time.sleep(2)  # be gentle with the export API
        accepted_sets += 1
        for split in C.SPLITS:
            f = dest / split / "_annotations.coco.json"
            if not f.exists():
                continue
            data = C.load(f)
            ims = data["images"][: a.max_images] if a.max_images else data["images"]
            for im in ims:
                pool.append((project, split, dest / split, data, im["file_name"]))
    for project, d, meta in review:
        dest = _fetch_set(project, d, meta, key, raw)
        if dest is not None:
            _print_thumbs(project, dest, a.thumbs)
            time.sleep(2)

    # Dedup across sets (first wins, so earlier candidates take precedence) and the held-out check.
    hashes: dict[str, int] = {}
    for i, (project, split, d_, _, name) in enumerate(pool):
        p = d_ / name
        if p.exists():
            try:
                hashes[str(i)] = leakage.phash_file(p)
            except Exception as e:  # noqa: BLE001
                print(f"unreadable {p}: {e}", file=sys.stderr)
    leaks = leakage.find_leaks(hashes, held) if held else {}
    kept = set(leakage.dedupe({k: v for k, v in hashes.items() if k not in leaks}))
    print(f"roboflow pool: {len(pool)} images, {len(leaks)} match held-out eval images (dropped), {len(hashes) - len(leaks) - len(kept)} near-duplicates dropped, {len(kept)} kept")

    out = {s: C.Coco() for s in ("train", "valid")}
    used: dict[str, int] = {}
    groups: dict[tuple[str, str], set[str]] = {}
    for i, (project, split, d_, data, name) in enumerate(pool):
        if str(i) in kept:
            groups.setdefault((project, split), set()).add(name)
    seen: set[tuple[str, str]] = set()
    for (project, split, d_, data, _) in pool:
        if (project, split) in seen or (project, split) not in groups:
            continue
        seen.add((project, split))
        target = "valid" if split == "valid" else "train"  # a set's own test split is training data for us
        n_img, _ = C.merge_into(out[target], a.out / target, data, d_, project.replace("/", "__") + f"__{split}", keep=groups[(project, split)], source=project)
        used[project] = used.get(project, 0) + n_img
    for s, c in out.items():
        problems = C.validate(c.to_dict())
        if problems:
            raise SystemExit(f"{s}: {problems[:5]}")
        c.info = {"description": f"CC BY 4.0 Roboflow Universe sets, single player class ({s})"}
        c.write(a.out / s / "_annotations.coco.json")
        print(f"{s}: {len(c.images)} images, {len(c.annotations)} boxes")
    for d in decisions:
        if d.accepted:
            d.images = used.get(d.id, 0)
            if not d.images:
                d.accepted, d.used_for = False, "none"
                d.reasons.append("no images left after dedup / held-out filtering")
    licences.write_manifest(decisions, a.out / "roboflow-manifest.json")
    licences.write_attribution(decisions, a.out / "ATTRIBUTION.md")
    for d in decisions:
        print(f"SET {'ACCEPT' if d.accepted else 'REFUSE'} {d.id} images={d.images} :: {'; '.join(d.reasons)}")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
