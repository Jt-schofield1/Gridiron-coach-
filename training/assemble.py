#!/usr/bin/env python3
"""
Build the student's training set: human-labelled CC BY sets + pseudo-labelled public-domain frames,
checked against the held-out eval images, then zoom-out mosaics.

    python -m training.assemble --part /data/roboflow --part /tmp/pseudo --out /tmp/dataset \
        --heldout-phash /data/heldout-phash.json [--mosaics 0.5]

Each --part is a directory with train/ and valid/ COCO splits (training.coco layout). Images are
copied (renamed by part) into <out>/train|valid; <out>/test is a link to valid (RF-DETR only reads it
with run_test). The held-out check is a hard failure: if any image is within the leak distance of an
eval image the build stops, because the baseline vs fine-tuned comparison would be meaningless.
"""
from __future__ import annotations

import argparse
import json
import os
import sys
from pathlib import Path

from training import coco as C
from training import leakage


def assemble(parts: list[Path], out: Path, heldout: dict[str, int], min_valid: int = 2) -> dict[str, int]:
    dst = {s: C.Coco() for s in ("train", "valid")}
    for part in parts:
        for s in ("train", "valid"):
            f = part / s / "_annotations.coco.json"
            if f.exists():
                n_img, n_box = C.merge_into(dst[s], out / s, C.load(f), part / s, part.name, source=part.name)
                print(f"{part.name}/{s}: {n_img} images, {n_box} boxes", file=sys.stderr)
    if not dst["train"].images:
        raise SystemExit(
            "no training images: no CC BY set was accepted (sets stay 'pending-review' until listed in licences.MANUAL) "
            "and no pseudo-labelled frame survived the field/track filters. Check the SET and PSEUDO lines in the log.")
    # tiny (smoke) builds may have no valid split: borrow a few train images so RF-DETR can validate
    if len(dst["valid"].images) < min_valid and len(dst["train"].images) > min_valid:
        boxes = dst["train"].boxes_by_image()
        for im in dst["train"].images[-min_valid:]:
            src = out / "train" / im["file_name"]
            (out / "valid").mkdir(parents=True, exist_ok=True)
            (out / "valid" / im["file_name"]).write_bytes(src.read_bytes())
            iid = dst["valid"].add_image(im["file_name"], im["width"], im["height"], source=im.get("source"), game="borrowed")
            for a in boxes[im["id"]]:
                dst["valid"].add_box(iid, a["bbox"])
        print(f"valid split was empty: borrowed {min_valid} train images (smoke-size data only)", file=sys.stderr)
    for s, c in dst.items():
        problems = C.validate(c.to_dict())
        if problems:
            raise SystemExit(f"{s} split invalid: {problems[:5]}")
        c.write(out / s / "_annotations.coco.json")
    test = out / "test"
    if not test.exists():
        os.symlink("valid", test)
    stats = {f"{s}_images": len(c.images) for s, c in dst.items()} | {f"{s}_boxes": len(c.annotations) for s, c in dst.items()}
    if heldout:
        cand = {str(p): leakage.phash_file(p) for s in ("train", "valid") for p in sorted((out / s).iterdir()) if p.suffix.lower() in C.IMAGE_EXTS}
        leaks = leakage.find_leaks(cand, heldout)
        stats["heldout_checked"] = len(cand)
        stats["heldout_leaks"] = len(leaks)
        if leaks:
            for n, d in list(leaks.items())[:20]:
                print(f"LEAK {d} {n}", file=sys.stderr)
            raise SystemExit(f"{len(leaks)} training/validation images match held-out eval images: refusing to train")
    else:
        print("WARNING: no held-out hashes: leakage check skipped", file=sys.stderr)
    return stats


def main(argv: list[str] | None = None) -> int:
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("--part", type=Path, action="append", required=True)
    ap.add_argument("--out", type=Path, required=True)
    ap.add_argument("--heldout-phash", type=Path)
    ap.add_argument("--mosaics", type=float, default=0.5, help="zoom-out mosaics per training image (0 = none)")
    ap.add_argument("--max-mosaics", type=int, default=0)
    a = ap.parse_args(argv)
    held = leakage.load(a.heldout_phash) if a.heldout_phash and a.heldout_phash.exists() else {}
    stats = assemble([p for p in a.part if p.exists()], a.out, held)
    if a.mosaics > 0:
        from training.augment import augment_split

        stats["mosaics"] = augment_split(a.out / "train", a.mosaics, max_mosaics=a.max_mosaics)
    (a.out / "dataset-stats.json").write_text(json.dumps(stats, indent=1))
    print(f"DATASET {json.dumps(stats)}")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
