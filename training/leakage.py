"""
Perceptual-hash dedup and the held-out eval leakage check.

The held-out sets (nfl-amfb test split, the Commons photos in scripts/detector/commons-pd.json)
are what baseline and fine-tuned models are compared on, so no training or validation image may
be the same picture: not the same file, and not a re-encode, resize or near-identical frame.
Roboflow exports often contain the same frame in several sets and splits, so every candidate
image is compared by 64-bit pHash (imagehash, BSD-2-Clause) against every held-out hash, and the
training pool is deduplicated against itself the same way.

    python -m training.leakage hash --out heldout-phash.json DIR [DIR...]
    python -m training.leakage check --heldout heldout-phash.json DIR [DIR...]
"""
from __future__ import annotations

import argparse
import json
import sys
from pathlib import Path
from typing import Iterable

import numpy as np

# Hamming distance (of 64 bits) at or below which two images count as the same picture. pHash of a
# re-encode/resize is typically 0-4 apart; consecutive video frames 4-12; different shots 20+.
LEAK_DISTANCE = 8
DUP_DISTANCE = 4
IMAGE_EXTS = {".jpg", ".jpeg", ".png", ".webp", ".bmp"}


def phash_file(path: Path) -> int:
    import imagehash
    from PIL import Image

    with Image.open(path) as im:
        return int(str(imagehash.phash(im.convert("RGB"))), 16)


def phash_array(rgb: np.ndarray) -> int:
    import imagehash
    from PIL import Image

    return int(str(imagehash.phash(Image.fromarray(rgb))), 16)


def _popcount64(x: np.ndarray) -> np.ndarray:
    x = x.astype(np.uint64)
    c = np.zeros(x.shape, dtype=np.uint64)
    for shift in range(0, 64, 8):
        c += _POP8[((x >> np.uint64(shift)) & np.uint64(0xFF)).astype(np.intp)]
    return c


_POP8 = np.array([bin(i).count("1") for i in range(256)], dtype=np.uint64)


def hamming(a: int, b: int) -> int:
    return bin((a ^ b) & 0xFFFFFFFFFFFFFFFF).count("1")


def min_distances(query: Iterable[int], reference: Iterable[int]) -> np.ndarray:
    """For each query hash, the smallest Hamming distance to any reference hash (64 if no reference)."""
    q = np.array([int(h) for h in query], dtype=np.uint64)
    r = np.array([int(h) for h in reference], dtype=np.uint64)
    if len(q) == 0:
        return np.zeros(0, dtype=np.int64)
    if len(r) == 0:
        return np.full(len(q), 64, dtype=np.int64)
    out = np.empty(len(q), dtype=np.int64)
    for i in range(0, len(q), 512):
        block = q[i : i + 512, None] ^ r[None, :]
        out[i : i + 512] = _popcount64(block).min(axis=1).astype(np.int64)
    return out


def find_leaks(candidates: dict[str, int], heldout: dict[str, int], max_distance: int = LEAK_DISTANCE) -> dict[str, int]:
    """Candidate names whose image is within max_distance of any held-out image -> that distance."""
    names = list(candidates)
    d = min_distances((candidates[n] for n in names), heldout.values())
    return {n: int(v) for n, v in zip(names, d) if v <= max_distance}


def dedupe(hashes: dict[str, int], max_distance: int = DUP_DISTANCE) -> list[str]:
    """Keep the first of each group of near-identical images (insertion order). Returns kept names."""
    kept: list[str] = []
    kept_h: list[int] = []
    arr = np.zeros(0, dtype=np.uint64)
    for name, h in hashes.items():
        if len(arr) and int(_popcount64(arr ^ np.uint64(h)).min()) <= max_distance:
            continue
        kept.append(name)
        kept_h.append(h)
        arr = np.array(kept_h, dtype=np.uint64)
    return kept


def hash_dir(d: Path) -> dict[str, int]:
    out = {}
    for p in sorted(Path(d).rglob("*")):
        if p.suffix.lower() in IMAGE_EXTS and p.is_file():
            try:
                out[str(p)] = phash_file(p)
            except Exception as e:  # unreadable image: report, don't hash
                print(f"skip unreadable {p}: {e}", file=sys.stderr)
    return out


def save(hashes: dict[str, int], path: Path) -> None:
    path.write_text(json.dumps({k: f"{v:016x}" for k, v in hashes.items()}, indent=0))


def load(path: Path) -> dict[str, int]:
    return {k: int(v, 16) for k, v in json.loads(Path(path).read_text()).items()}


def main(argv: list[str] | None = None) -> int:
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    sub = ap.add_subparsers(dest="cmd", required=True)
    h = sub.add_parser("hash")
    h.add_argument("--out", type=Path, required=True)
    h.add_argument("dirs", nargs="+", type=Path)
    c = sub.add_parser("check")
    c.add_argument("--heldout", type=Path, required=True)
    c.add_argument("--max-distance", type=int, default=LEAK_DISTANCE)
    c.add_argument("dirs", nargs="+", type=Path)
    a = ap.parse_args(argv)
    if a.cmd == "hash":
        hashes: dict[str, int] = {}
        for d in a.dirs:
            hashes.update(hash_dir(d))
        save(hashes, a.out)
        print(f"{len(hashes)} held-out images hashed -> {a.out}")
        return 0
    held = load(a.heldout)
    cand: dict[str, int] = {}
    for d in a.dirs:
        cand.update(hash_dir(d))
    leaks = find_leaks(cand, held, a.max_distance)
    print(f"leakage check: {len(cand)} images against {len(held)} held-out, {len(leaks)} within distance {a.max_distance}")
    for n, v in sorted(leaks.items())[:50]:
        print(f"LEAK {v} {n}")
    return 1 if leaks else 0


if __name__ == "__main__":
    raise SystemExit(main())
