"""
COCO helpers shared by the fine-tuning pipeline: one target class, Roboflow-style layout,
merging sets with class remapping, and deterministic splits by source game.

Why a single "player" class: the film pipeline (src/film/ai/pipeline.ts) treats `player` and
`referee` detections the same way (both are tracked people on the field) and nothing consumes
`ball`. The pseudo-labelling teacher is a COCO model that only knows "person", so a referee
class could not be supervised consistently across human-labelled and pseudo-labelled images.
Officials are therefore labelled `player` and balls are dropped.

Layout written here matches a Roboflow COCO export, which RF-DETR reads directly:
    <dir>/<split>/_annotations.coco.json + images
with category 0 the Roboflow root category ("players", supercategory "none") and category 1
"player". eval.mjs ignores the root category; train_rfdetr.map_name maps it to None.
"""
from __future__ import annotations

import hashlib
import json
import re
import shutil
from dataclasses import dataclass, field
from pathlib import Path
from typing import Any, Iterable

ROOT_CATEGORY = {"id": 0, "name": "players", "supercategory": "none"}
PLAYER_CATEGORY = {"id": 1, "name": "player", "supercategory": "players"}
CATEGORIES = [ROOT_CATEGORY, PLAYER_CATEGORY]
PLAYER_ID = 1
SPLITS = ("train", "valid", "test")
IMAGE_EXTS = {".jpg", ".jpeg", ".png", ".webp", ".bmp"}


def target_class(name: str, supercategory: str | None = None) -> str | None:
    """Map a source dataset's category name onto our single class ('player') or None (drop)."""
    n = name.strip().lower()
    if supercategory is not None and supercategory.strip().lower() == "none":
        return None  # Roboflow root category
    if n in {"players", "football-players", "objects", "object", ""}:
        return None
    if "ball" in n or n == "football":
        return None  # nothing in the app consumes ball boxes; see module docstring
    if any(k in n for k in ("crowd", "fan", "spectator", "logo", "yard", "number", "helmet", "jersey", "field", "goal", "pylon", "scoreboard", "coach")):
        # helmets/jerseys/numbers are parts of a player, not a player; coaches stand on the sideline.
        # (Purely numeric class names, e.g. nfl-amfb's numbered roles, are people: they fall through.)
        return None
    return "player"  # player, qb, lineman, offense, defense, referee, official, whitehat, numeric roles...


@dataclass
class Coco:
    """A COCO file under construction. Box coordinates are [x, y, w, h] in pixels."""

    images: list[dict[str, Any]] = field(default_factory=list)
    annotations: list[dict[str, Any]] = field(default_factory=list)
    categories: list[dict[str, Any]] = field(default_factory=lambda: [dict(c) for c in CATEGORIES])
    info: dict[str, Any] = field(default_factory=dict)

    def add_image(self, file_name: str, width: int, height: int, **extra: Any) -> int:
        image_id = len(self.images)
        self.images.append({"id": image_id, "file_name": file_name, "width": int(width), "height": int(height), **extra})
        return image_id

    def add_box(self, image_id: int, bbox: Iterable[float], category_id: int = PLAYER_ID, iscrowd: int = 0, **extra: Any) -> int | None:
        """Add a box clipped to the image. Returns its id, or None when nothing is left after clipping."""
        im = self.images[image_id]
        x, y, w, h = (float(v) for v in bbox)
        x0, y0 = max(0.0, x), max(0.0, y)
        x1, y1 = min(float(im["width"]), x + w), min(float(im["height"]), y + h)
        if x1 - x0 < 1 or y1 - y0 < 1:
            return None
        ann_id = len(self.annotations)
        box = [round(x0, 2), round(y0, 2), round(x1 - x0, 2), round(y1 - y0, 2)]
        self.annotations.append({"id": ann_id, "image_id": image_id, "category_id": category_id, "bbox": box,
                                 "area": round(box[2] * box[3], 2), "iscrowd": iscrowd, **extra})
        return ann_id

    def to_dict(self) -> dict[str, Any]:
        return {"info": self.info, "licenses": [], "categories": self.categories, "images": self.images, "annotations": self.annotations}

    def write(self, path: Path) -> None:
        path.parent.mkdir(parents=True, exist_ok=True)
        path.write_text(json.dumps(self.to_dict()))

    def boxes_by_image(self) -> dict[int, list[dict[str, Any]]]:
        out: dict[int, list[dict[str, Any]]] = {im["id"]: [] for im in self.images}
        for a in self.annotations:
            out.setdefault(a["image_id"], []).append(a)
        return out


def load(path: Path) -> dict[str, Any]:
    return json.loads(Path(path).read_text())


def validate(coco: dict[str, Any]) -> list[str]:
    """Structural checks RF-DETR would otherwise fail on mid-training. Returns a list of problems."""
    problems = []
    ids = {im["id"] for im in coco["images"]}
    if len(ids) != len(coco["images"]):
        problems.append("duplicate image ids")
    cats = {c["id"] for c in coco["categories"]}
    ann_ids = set()
    for a in coco["annotations"]:
        if a["id"] in ann_ids:
            problems.append(f"duplicate annotation id {a['id']}")
        ann_ids.add(a["id"])
        if a["image_id"] not in ids:
            problems.append(f"annotation {a['id']} points at missing image {a['image_id']}")
        if a["category_id"] not in cats:
            problems.append(f"annotation {a['id']} has unknown category {a['category_id']}")
        x, y, w, h = a["bbox"]
        if w <= 0 or h <= 0:
            problems.append(f"annotation {a['id']} has empty box {a['bbox']}")
    names = [im["file_name"] for im in coco["images"]]
    if len(set(names)) != len(names):
        problems.append("duplicate file names")
    return problems


def remap(coco: dict[str, Any]) -> dict[int, int | None]:
    """Source category id -> our category id (PLAYER_ID) or None (dropped)."""
    return {c["id"]: (PLAYER_ID if target_class(c["name"], c.get("supercategory")) == "player" else None) for c in coco["categories"]}


def merge_into(dst: Coco, dst_dir: Path, src: dict[str, Any], src_dir: Path, prefix: str, keep: set[str] | None = None,
               source: str | None = None) -> tuple[int, int]:
    """
    Copy the images of one source COCO split into dst_dir (renamed `<prefix>__<name>`) and add their
    boxes with categories remapped to our single class. `keep`, when given, is the set of source
    file names to include (after dedup / leakage filtering). Returns (images, boxes) added.
    """
    cmap = remap(src)
    by_image: dict[int, list[dict[str, Any]]] = {}
    for a in src["annotations"]:
        by_image.setdefault(a["image_id"], []).append(a)
    n_img = n_box = 0
    dst_dir.mkdir(parents=True, exist_ok=True)
    for im in src["images"]:
        if keep is not None and im["file_name"] not in keep:
            continue
        p = src_dir / im["file_name"]
        if not p.exists():
            continue
        new_name = f"{prefix}__{Path(im['file_name']).name}"
        shutil.copyfile(p, dst_dir / new_name)
        iid = dst.add_image(new_name, im["width"], im["height"], source=source or prefix, game=im.get("game", prefix))
        n_img += 1
        for a in by_image.get(im["id"], []):
            cat = cmap.get(a["category_id"])
            if cat is None:
                continue
            if dst.add_box(iid, a["bbox"], cat, iscrowd=int(a.get("iscrowd", 0))) is not None:
                n_box += 1
    return n_img, n_box


_GAME_NOISE = re.compile(r"\(flickr[^)]*\)|\b\d{6}-[a-z]-[a-z0-9]{5}-\d{3,4}\b|\bimg[_-]?\d+\b|\bdsc[_-]?\d+\b|[_\-\s]\d{1,4}$", re.I)


def game_key(title: str) -> str:
    """
    Group key for "split by source game": a Commons/DVIDS file title with its per-photo noise
    (Flickr ids, DoD VIRIN serials, camera numbers, trailing frame counters, extension) removed,
    so photos and clips of the same game land in the same split.
    """
    t = Path(title).stem if "." in title[-6:] else title
    t = re.sub(r"^file:", "", t, flags=re.I)
    prev = None
    while prev != t:
        prev = t
        t = _GAME_NOISE.sub("", t).strip(" _-.")
    return re.sub(r"[\s_]+", " ", t).strip().lower()


def split_of(group: str, valid_frac: float = 0.12, test_frac: float = 0.0, salt: str = "gc") -> str:
    """Deterministic split for a group key (stable across runs and machines)."""
    h = int(hashlib.sha1(f"{salt}:{group}".encode()).hexdigest()[:8], 16) / 0xFFFFFFFF
    if h < test_frac:
        return "test"
    if h < test_frac + valid_frac:
        return "valid"
    return "train"


def split_groups(groups: list[str], valid_frac: float = 0.12, min_valid: int = 1, salt: str = "gc") -> dict[str, str]:
    """
    Assign every distinct group to train/valid, by hash, guaranteeing at least `min_valid` valid
    groups (when there are 2+ groups) so a small run still has something to validate on, and never
    putting every group in valid.
    """
    uniq = sorted(set(groups))
    out = {g: split_of(g, valid_frac, 0.0, salt) for g in uniq}
    if len(uniq) >= 2:
        valid = [g for g in uniq if out[g] == "valid"]
        if len(valid) < min_valid:
            ranked = sorted(uniq, key=lambda g: hashlib.sha1(f"{salt}:{g}".encode()).hexdigest())
            for g in ranked[: min_valid - len(valid)]:
                out[g] = "valid"
        if all(v == "valid" for v in out.values()):
            out[uniq[0]] = "train"
    return out
