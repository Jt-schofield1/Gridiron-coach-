#!/usr/bin/env python3
"""
Zoom-out mosaics: teach the student the tiny, far-away players of wide sideline/end-zone film.

    python -m training.augment --dataset /tmp/dataset --per-image 0.5 [--seed 0]

Each mosaic is a field-coloured canvas (the mean field colour of its source images, with mowing
stripes, yard lines and noise) with 2-4 training images pasted on it, each downscaled by a random
0.1-0.5x, optionally flipped, brightness-shifted and motion-blurred. Boxes move with their images;
boxes left smaller than `min_side` px are dropped. Mosaics are appended to <dataset>/train.

Why offline and not inside RF-DETR: rfdetr 1.12's `train(aug_config=...)` takes a dict of
Albumentations transform names (CPU, optional `rfdetr[augment]` extra) or maps a subset onto Kornia
on the GPU (HorizontalFlip, brightness/contrast, box Blur, affine...). There is no hook for a
multi-image mosaic, Kornia has no MotionBlur mapping, and a wrong key fails only at training time.
Its default (aug_config=None) is HorizontalFlip p=0.5 plus multi-scale resizing, which we keep.
"""
from __future__ import annotations

import argparse
import json
import sys
from pathlib import Path

import numpy as np

from training import coco as C

FIELD_DEFAULT = (62, 112, 52)


def field_colour(img: np.ndarray) -> tuple[int, int, int]:
    """Mean colour of an image's green pixels (default turf green when it has none)."""
    from training.pseudolabel import green_mask

    m = green_mask(img)
    if m.mean() < 0.05:
        return FIELD_DEFAULT
    return tuple(int(v) for v in img[m].mean(0))  # type: ignore[return-value]


def field_canvas(w: int, h: int, colour: tuple[int, int, int], rng: np.random.Generator) -> np.ndarray:
    """A plausible empty field: base colour, mowing stripes, a few white yard lines, sensor noise."""
    c = np.empty((h, w, 3), np.float32)
    c[:] = colour
    stripe = max(8, int(w * rng.uniform(0.04, 0.1)))
    cols = (np.arange(w) // stripe) % 2 == 1
    c[:, cols] *= rng.uniform(0.88, 0.96)
    for x in rng.choice(w, size=rng.integers(1, 4), replace=False):
        lw = max(1, w // 400)
        c[:, x:x + lw] = 0.25 * c[:, x:x + lw] + 0.75 * 235
    c += rng.normal(0, 4, c.shape)
    return np.clip(c, 0, 255).astype(np.uint8)


def resize(img: np.ndarray, w: int, h: int) -> np.ndarray:
    from PIL import Image

    return np.asarray(Image.fromarray(img).resize((max(1, w), max(1, h)), Image.BILINEAR))


def motion_blur(img: np.ndarray, length: int) -> np.ndarray:
    """Horizontal motion blur (camera pan) of `length` px."""
    if length <= 1:
        return img
    k = np.ones(length, np.float32) / length
    pad = length // 2
    x = np.pad(img.astype(np.float32), ((0, 0), (pad, length - 1 - pad), (0, 0)), mode="edge")
    out = np.zeros_like(img, dtype=np.float32)
    for i in range(length):
        out += k[i] * x[:, i:i + img.shape[1]]
    return np.clip(out, 0, 255).astype(np.uint8)


def transform_boxes(boxes: np.ndarray, sx: float, sy: float, ox: float, oy: float, flip_w: float | None = None) -> np.ndarray:
    """xywh boxes of a source image -> canvas: optional horizontal flip of a flip_w-wide image, then scale, then offset."""
    b = np.asarray(boxes, np.float64).reshape(-1, 4).copy()
    if flip_w is not None:
        b[:, 0] = flip_w - b[:, 0] - b[:, 2]
    b[:, [0, 2]] *= sx
    b[:, [1, 3]] *= sy
    b[:, 0] += ox
    b[:, 1] += oy
    return b


def zoom_out_mosaic(items: list[tuple[np.ndarray, np.ndarray]], size: tuple[int, int], rng: np.random.Generator,
                    scale: tuple[float, float] = (0.1, 0.5), min_side: float = 3.0, p_flip: float = 0.5,
                    p_blur: float = 0.3, brightness: float = 0.25) -> tuple[np.ndarray, np.ndarray]:
    """
    Paste each (image, xywh boxes) onto a field canvas of `size` (w, h), downscaled by a factor in
    `scale`, in a free cell of a grid so pastes don't overlap. Returns (canvas, xywh boxes).
    """
    W, H = size
    colour = tuple(int(v) for v in np.mean([field_colour(im) for im, _ in items], axis=0))
    canvas = field_canvas(W, H, colour, rng)  # type: ignore[arg-type]
    n = len(items)
    gc = int(np.ceil(np.sqrt(n)))
    gr = int(np.ceil(n / gc))
    cells = [(c, r) for r in range(gr) for c in range(gc)]
    rng.shuffle(cells)
    cw, ch = W / gc, H / gr
    out_boxes = []
    for (img, boxes), (cx, cy) in zip(items, cells):
        h, w = img.shape[:2]
        s = min(float(rng.uniform(*scale)), cw / w, ch / h)  # 0.1-0.5x of the source, and inside its grid cell
        nw, nh = max(1, int(w * s)), max(1, int(h * s))
        flip = rng.random() < p_flip
        im = img[:, ::-1] if flip else img
        im = resize(np.ascontiguousarray(im), nw, nh).astype(np.float32)
        im = np.clip(im * (1 + rng.uniform(-brightness, brightness)), 0, 255).astype(np.uint8)
        if rng.random() < p_blur:
            im = motion_blur(im, int(rng.integers(3, 9)))
        ox = int(cx * cw + rng.uniform(0, max(0.0, cw - nw)))
        oy = int(cy * ch + rng.uniform(0, max(0.0, ch - nh)))
        canvas[oy:oy + nh, ox:ox + nw] = im[: H - oy, : W - ox]
        out_boxes.append(transform_boxes(boxes, nw / w, nh / h, ox, oy, w if flip else None))
    allb = np.concatenate(out_boxes) if out_boxes else np.zeros((0, 4))
    # clip to canvas, then drop slivers too small to learn from
    x0 = np.clip(allb[:, 0], 0, W)
    y0 = np.clip(allb[:, 1], 0, H)
    x1 = np.clip(allb[:, 0] + allb[:, 2], 0, W)
    y1 = np.clip(allb[:, 1] + allb[:, 3], 0, H)
    allb = np.stack([x0, y0, x1 - x0, y1 - y0], 1) if len(allb) else allb
    keep = (allb[:, 2] >= min_side) & (allb[:, 3] >= min_side) if len(allb) else np.zeros(0, bool)
    return canvas, allb[keep]


def augment_split(split_dir: Path, per_image: float, seed: int = 0, size: tuple[int, int] = (1280, 720), max_mosaics: int = 0) -> int:
    """Append zoom-out mosaics to a COCO split in place. Returns how many were added."""
    from PIL import Image

    f = split_dir / "_annotations.coco.json"
    data = C.load(f)
    rng = np.random.default_rng(seed)
    by_img: dict[int, list[list[float]]] = {}
    for a in data["annotations"]:
        if a["category_id"] == C.PLAYER_ID and not a.get("iscrowd"):
            by_img.setdefault(a["image_id"], []).append(a["bbox"])
    pool = [im for im in data["images"] if by_img.get(im["id"])]
    n = int(len(pool) * per_image)
    if max_mosaics:
        n = min(n, max_mosaics)
    if not pool or n == 0:
        return 0
    coco = C.Coco(images=data["images"], annotations=data["annotations"], categories=data["categories"], info=data.get("info", {}))
    next_img = max(im["id"] for im in data["images"]) + 1
    next_ann = max((a["id"] for a in data["annotations"]), default=-1) + 1
    for k in range(n):
        pick = rng.choice(len(pool), size=min(len(pool), int(rng.integers(2, 5))), replace=False)
        items = []
        for i in pick:
            im = pool[int(i)]
            with Image.open(split_dir / im["file_name"]) as pim:
                items.append((np.asarray(pim.convert("RGB")), np.asarray(by_img[im["id"]])))
        canvas, boxes = zoom_out_mosaic(items, size, rng)
        name = f"mosaic_{seed}_{k:05d}.jpg"
        Image.fromarray(canvas).save(split_dir / name, "JPEG", quality=88)
        coco.images.append({"id": next_img, "file_name": name, "width": size[0], "height": size[1], "source": "mosaic", "game": "mosaic"})
        for b in boxes:
            coco.annotations.append({"id": next_ann, "image_id": next_img, "category_id": C.PLAYER_ID, "bbox": [round(float(v), 2) for v in b],
                                     "area": round(float(b[2] * b[3]), 2), "iscrowd": 0})
            next_ann += 1
        next_img += 1
    problems = C.validate(coco.to_dict())
    if problems:
        raise SystemExit(f"mosaic COCO invalid: {problems[:5]}")
    f.write_text(json.dumps(coco.to_dict()))
    return n


def main(argv: list[str] | None = None) -> int:
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("--dataset", type=Path, required=True)
    ap.add_argument("--per-image", type=float, default=0.5, help="mosaics per training image")
    ap.add_argument("--max-mosaics", type=int, default=0)
    ap.add_argument("--seed", type=int, default=0)
    a = ap.parse_args(argv)
    n = augment_split(a.dataset / "train", a.per_image, a.seed, max_mosaics=a.max_mosaics)
    print(f"AUGMENT {n} zoom-out mosaics added to {a.dataset / 'train'}", file=sys.stderr)
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
