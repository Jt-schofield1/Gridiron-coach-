#!/usr/bin/env python3
"""
Self-training labels for the public-domain football media: a big teacher, then filters.

    python -m training.pseudolabel --frames /data/frames/frames.json --root /data --out /tmp/pseudo [--teacher large]

Teacher: COCO-pretrained RF-DETR Large (Apache-2.0) run on the full frame, its horizontal flip and
a 3x2 grid of tiles with ~25% overlap; boxes are merged by weighted box fusion (ensemble-boxes,
MIT) and each fused score is rescaled by how many passes could have seen that spot.

Filters, in order:
  1. Field: frames where under 25% of the area outside the teacher's person boxes is field are
     skipped (crowd, sideline, interviews); a box is on the field when 30% of its bottom half lies on
     the green field region, or (players wider than the smoothing window: close-ups) half of the
     band around its feet, outside the box, does. Other boxes are dropped (stands, benches).
     Video windows whose training frames all show under 12.5% field are skipped before the teacher
     runs, so off-topic footage does not use up the teacher's frame budget.
  2. Tracks (video only, 10 fps): ByteTrack (supervision 0.30, MIT) links boxes over each shot. Score >= 0.5: kept. 0.2-0.5: kept only when its track lasts
     >= 8 frames at 10 fps, otherwise "uncertain". Tracks may start at 0.3 (TRACK_BIRTH), so a
     distant player who never reaches 0.5 can still be confirmed by persistence; 0.2-0.3 boxes
     can only extend a track (ByteTrack's second association). Gaps of <= 3 frames inside a kept track are
     interpolated. Photos have no tracks: 0.2-0.5 is uncertain.
  3. Size: a box much smaller or larger than the median box height of its row band (players
     further up the frame are smaller) is uncertain, not trusted.
  4. Uncertain boxes are painted grey (outside any kept box) so the student is neither rewarded
     nor punished for them.
Writes <out>/train|valid/_annotations.coco.json + images, split by source game (training.coco.game_key).
"""
from __future__ import annotations

import argparse
import json
import sys
from dataclasses import dataclass
from pathlib import Path
from typing import Any, Callable, Sequence

import numpy as np

from training import coco as C

HIGH = 0.5
LOW = 0.2
MIN_TRACK_FRAMES_AT_10FPS = 8
MAX_GAP = 3
FIELD_MIN_BOTTOM = 0.30
FIELD_MIN_FRAME = 0.25
FIELD_MIN_AROUND = 0.5
FIELD_PRECHECK = FIELD_MIN_FRAME / 2  # a tracking window is skipped when none of its training frames has this much field
GREY = 114  # the letterbox grey most detectors pad with
TRACK_BIRTH = 0.3  # ByteTrack "high" threshold: new tracks start at this score


# ---------------------------------------------------------------- field mask
def rgb_to_hsv(rgb: np.ndarray) -> tuple[np.ndarray, np.ndarray, np.ndarray]:
    """uint8 RGB [H,W,3] -> hue in degrees [0,360), saturation and value in [0,1]."""
    x = rgb.astype(np.float32) / 255.0
    r, g, b = x[..., 0], x[..., 1], x[..., 2]
    mx, mn = x.max(-1), x.min(-1)
    d = mx - mn
    h = np.zeros_like(mx)
    nz = d > 1e-6
    rm = nz & (mx == r)
    gm = nz & (mx == g) & ~rm
    bm = nz & ~rm & ~gm
    h[rm] = (60 * ((g[rm] - b[rm]) / d[rm])) % 360
    h[gm] = 60 * ((b[gm] - r[gm]) / d[gm]) + 120
    h[bm] = 60 * ((r[bm] - g[bm]) / d[bm]) + 240
    s = np.where(mx > 1e-6, d / np.maximum(mx, 1e-6), 0)
    return h, s, mx


def green_mask(rgb: np.ndarray, hue=(60.0, 170.0), min_s=0.18, min_v=0.12) -> np.ndarray:
    """Grass and turf: yellow-green to blue-green, not grey, not black."""
    h, s, v = rgb_to_hsv(rgb)
    return (h >= hue[0]) & (h <= hue[1]) & (s >= min_s) & (v >= min_v)


def box_blur(mask: np.ndarray, k: int) -> np.ndarray:
    """Mean of a k x k window (edge-clamped) via an integral image."""
    m = mask.astype(np.float64)
    r = k // 2
    p = np.pad(m, ((r + 1, r), (r + 1, r)), mode="edge")
    ii = p.cumsum(0).cumsum(1)
    H, W = m.shape
    s = ii[k:k + H, k:k + W] - ii[0:H, k:k + W] - ii[k:k + H, 0:W] + ii[0:H, 0:W]
    return s / (k * k)


def field_region(rgb: np.ndarray, rel_kernel: float = 1 / 16, thresh: float = 0.4) -> np.ndarray:
    """
    Where the playing field is: the green mask smoothed with a window much larger than a player,
    so players standing on grass (non-green pixels) still count as on the field, while stands,
    benches and sky do not.
    """
    g = green_mask(rgb)
    k = max(3, int(round(min(g.shape) * rel_kernel)) | 1)
    return box_blur(g, k) >= thresh


def bottom_on_field(region: np.ndarray, box: Sequence[float]) -> float:
    """Share of the bottom half of an xyxy box (pixels) that lies on the field region."""
    H, W = region.shape
    x0, y0, x1, y1 = box
    ym = (y0 + y1) / 2
    xa, xb = int(max(0, np.floor(x0))), int(min(W, np.ceil(x1)))
    ya, yb = int(max(0, np.floor(ym))), int(min(H, np.ceil(y1)))
    if xb <= xa or yb <= ya:
        return 0.0
    return float(region[ya:yb, xa:xb].mean())


def around_feet_on_field(region: np.ndarray, box: Sequence[float]) -> float:
    """
    Share of field in the band around an xyxy box's feet, outside the box: its lower quarter widened by
    half the box width each side, down to 10% of its height below it. A player wider than field_region's
    smoothing window (close-ups, photos) covers the grass under them, so the inside of their own box is
    never field; the grass beside and below them still is. Stands and benches stay off the field.
    """
    H, W = region.shape
    x0, y0, x1, y1 = box
    w, h = x1 - x0, y1 - y0
    xa, xb = int(max(0, np.floor(x0 - w / 2))), int(min(W, np.ceil(x1 + w / 2)))
    ya, yb = int(max(0, np.floor(y1 - h / 4))), int(min(H, np.ceil(y1 + h / 10)))
    if xb <= xa or yb <= ya:
        return 0.0
    inside = np.zeros((yb - ya, xb - xa), bool)
    bx0, bx1 = int(max(xa, np.floor(x0))) - xa, int(min(xb, np.ceil(x1))) - xa
    by1 = int(min(yb, np.ceil(y1))) - ya
    if bx1 > bx0 and by1 > 0:
        inside[:by1, bx0:bx1] = True
    ring = region[ya:yb, xa:xb][~inside]
    return float(ring.mean()) if ring.size else 0.0


def on_field(region: np.ndarray, box: Sequence[float], min_frac: float = FIELD_MIN_BOTTOM) -> bool:
    return bottom_on_field(region, box) >= min_frac or around_feet_on_field(region, box) >= FIELD_MIN_AROUND


def field_keep(boxes: np.ndarray, region: np.ndarray, min_frac: float = FIELD_MIN_BOTTOM) -> np.ndarray:
    return np.array([on_field(region, b, min_frac) for b in boxes], dtype=bool) if len(boxes) else np.zeros(0, bool)


def field_fraction(region: np.ndarray, boxes: Sequence[Sequence[float]] = ()) -> float:
    """Share of the frame outside the given person boxes that is field: players in a close-up hide the grass
    they stand on, so the whole-frame share would call a frame filled with players 'not a field'."""
    H, W = region.shape
    free = np.ones((H, W), bool)
    for b in boxes:
        x0, y0, x1, y1 = (int(round(v)) for v in b)
        free[max(0, y0):min(H, y1), max(0, x0):min(W, x1)] = False
    return float(region[free].mean()) if free.any() else 0.0


# ---------------------------------------------------------------- teacher passes + WBF
@dataclass(frozen=True)
class Pass:
    region: tuple[int, int, int, int]  # x0, y0, x1, y1 in frame pixels
    flip: bool = False


def tile_grid(w: int, h: int, cols: int = 3, rows: int = 2, overlap: float = 0.25) -> list[tuple[int, int, int, int]]:
    """cols x rows tiles covering the frame, neighbours overlapping by `overlap` of a tile side."""
    def spans(n: int, size: int) -> list[tuple[int, int]]:
        if n == 1:
            return [(0, size)]
        t = size / (n - (n - 1) * overlap)
        step = t * (1 - overlap)
        return [(int(round(i * step)), int(round(min(size, i * step + t)))) for i in range(n)]
    return [(x0, y0, x1, y1) for (y0, y1) in spans(rows, h) for (x0, x1) in spans(cols, w)]


def teacher_passes(w: int, h: int, cols: int = 3, rows: int = 2, overlap: float = 0.25, flip_tiles: bool = False) -> list[Pass]:
    full = (0, 0, w, h)
    ps = [Pass(full), Pass(full, True)]
    for t in tile_grid(w, h, cols, rows, overlap):
        ps.append(Pass(t))
        if flip_tiles:
            ps.append(Pass(t, True))
    return ps


def to_frame(boxes: np.ndarray, p: Pass) -> np.ndarray:
    """xyxy boxes predicted on the (possibly flipped) crop of pass p -> frame pixels."""
    if len(boxes) == 0:
        return boxes.reshape(0, 4)
    b = boxes.astype(np.float64).copy()
    x0, y0, x1, _ = p.region
    if p.flip:
        cw = x1 - x0
        b[:, [0, 2]] = cw - b[:, [2, 0]]
    b[:, [0, 2]] += x0
    b[:, [1, 3]] += y0
    return b


def cut_by_tile_edge(boxes: np.ndarray, p: Pass, w: int, h: int, margin: float = 2.0) -> np.ndarray:
    """Boxes (frame px) touching an interior edge of a tile: truncated players, left to the neighbouring pass."""
    if len(boxes) == 0:
        return np.zeros(0, bool)
    x0, y0, x1, y1 = p.region
    cut = np.zeros(len(boxes), bool)
    if x0 > 0:
        cut |= boxes[:, 0] <= x0 + margin
    if y0 > 0:
        cut |= boxes[:, 1] <= y0 + margin
    if x1 < w:
        cut |= boxes[:, 2] >= x1 - margin
    if y1 < h:
        cut |= boxes[:, 3] >= y1 - margin
    return cut


def fuse(per_pass: list[tuple[np.ndarray, np.ndarray]], passes: list[Pass], w: int, h: int, iou_thr: float = 0.55,
         skip_box_thr: float = 0.05) -> tuple[np.ndarray, np.ndarray]:
    """
    Weighted box fusion over the passes (frame-pixel xyxy boxes + scores per pass). ensemble-boxes'
    'avg' score is sum(scores)/n_passes; a player is only inside some tiles, so each fused score is
    rescaled to sum(scores)/passes-that-cover-its-centre (a miss by a pass that could see it still
    counts as zero).
    """
    from ensemble_boxes import weighted_boxes_fusion

    norm = np.array([w, h, w, h], dtype=np.float64)
    bl, sl, ll = [], [], []
    for (b, s), p in zip(per_pass, passes):
        keep = ~cut_by_tile_edge(b, p, w, h) if len(b) else np.zeros(0, bool)
        b, s = b[keep], s[keep]
        bl.append(np.clip(b / norm, 0, 1).tolist() if len(b) else [])
        sl.append(np.asarray(s, dtype=np.float64).tolist())
        ll.append([0] * len(b))
    if not any(bl):
        return np.zeros((0, 4)), np.zeros(0)
    fb, fs, _ = weighted_boxes_fusion(bl, sl, ll, iou_thr=iou_thr, skip_box_thr=skip_box_thr, conf_type="avg")
    fb = np.asarray(fb) * norm
    cover = coverage(fb, passes, w, h)
    fs = np.clip(np.asarray(fs) * len(passes) / np.maximum(cover, 1), 0, 1)
    return fb, fs


def coverage(boxes: np.ndarray, passes: list[Pass], w: int, h: int) -> np.ndarray:
    """How many passes could have reported each box whole: it lies inside the pass and is not cut by an interior tile edge."""
    if len(boxes) == 0:
        return np.zeros(0)
    c = np.zeros(len(boxes))
    for p in passes:
        x0, y0, x1, y1 = p.region
        inside = (boxes[:, 0] >= x0 - 0.5) & (boxes[:, 1] >= y0 - 0.5) & (boxes[:, 2] <= x1 + 0.5) & (boxes[:, 3] <= y1 + 0.5)
        c += inside & ~cut_by_tile_edge(boxes, p, w, h)
    return c


# ---------------------------------------------------------------- tracks
@dataclass
class Det:
    box: np.ndarray  # xyxy
    score: float
    track: int = -1
    interpolated: bool = False


def min_track_frames(fps: float) -> int:
    return max(2, int(round(MIN_TRACK_FRAMES_AT_10FPS * fps / 10)))


def confirm(frames: list[list[Det]], fps: float = 10, high: float = HIGH, low: float = LOW, max_gap: int = MAX_GAP
            ) -> tuple[list[list[Det]], list[list[Det]]]:
    """
    Apply the track rules to one shot. frames[i] = detections of frame i with their track ids
    (-1 = not tracked). Returns (kept, uncertain) per frame. Below `low` is dropped outright.
    """
    lengths: dict[int, int] = {}
    for dets in frames:
        for d in dets:
            if d.track >= 0:
                lengths[d.track] = lengths.get(d.track, 0) + 1
    need = min_track_frames(fps)
    kept: list[list[Det]] = [[] for _ in frames]
    unsure: list[list[Det]] = [[] for _ in frames]
    for i, dets in enumerate(frames):
        for d in dets:
            if d.score >= high:
                kept[i].append(d)
            elif d.score >= low:
                (kept if d.track >= 0 and lengths.get(d.track, 0) >= need else unsure)[i].append(d)
    # interpolate short gaps inside kept tracks
    by_track: dict[int, list[tuple[int, Det]]] = {}
    for i, dets in enumerate(kept):
        for d in dets:
            if d.track >= 0:
                by_track.setdefault(d.track, []).append((i, d))
    for t, obs in by_track.items():
        obs.sort(key=lambda x: x[0])
        for (i0, d0), (i1, d1) in zip(obs, obs[1:]):
            gap = i1 - i0 - 1
            if 0 < gap <= max_gap:
                for k in range(1, gap + 1):
                    a = k / (gap + 1)
                    box = (1 - a) * d0.box + a * d1.box
                    kept[i0 + k].append(Det(box, min(d0.score, d1.score), t, True))
                    # an interpolated box replaces an uncertain detection of the same player
                    unsure[i0 + k] = [u for u in unsure[i0 + k] if iou(u.box, box) < 0.5]
    return kept, unsure


def iou(a: np.ndarray, b: np.ndarray) -> float:
    ix = max(0.0, min(a[2], b[2]) - max(a[0], b[0]))
    iy = max(0.0, min(a[3], b[3]) - max(a[1], b[1]))
    i = ix * iy
    u = (a[2] - a[0]) * (a[3] - a[1]) + (b[2] - b[0]) * (b[3] - b[1]) - i
    return float(i / u) if u > 0 else 0.0


def make_tracker(fps: float):
    """
    ByteTrack from supervision (MIT), pinned to 0.30: the last release that has sv.ByteTrack and whose
    pydeprecate pin is compatible with rfdetr 1.12.1. Newer supervision moved it to the `trackers`
    package (Apache-2.0), used here if sv.ByteTrack is gone (trackers 2.7 can't be co-installed with rfdetr 1.12.1).
    """
    import supervision as sv

    if hasattr(sv, "ByteTrack"):
        import warnings

        with warnings.catch_warnings():
            warnings.simplefilter("ignore", FutureWarning)
            # sv.ByteTrack starts tracks at track_activation_threshold + 0.1
            return sv.ByteTrack(track_activation_threshold=TRACK_BIRTH - 0.1, lost_track_buffer=int(fps), minimum_matching_threshold=0.8,
                                frame_rate=int(fps), minimum_consecutive_frames=1)
    from trackers import ByteTrackTracker

    return ByteTrackTracker(lost_track_buffer=int(fps), frame_rate=fps, track_activation_threshold=TRACK_BIRTH,
                            minimum_consecutive_frames=1, high_conf_det_threshold=TRACK_BIRTH, minimum_iou_threshold=0.1)


def track_shot(dets_per_frame: list[tuple[np.ndarray, np.ndarray]], fps: float, tracker_factory: Callable[[float], Any] = make_tracker
               ) -> list[list[Det]]:
    """Run ByteTrack over one shot; every input box comes back as a Det with its track id (or -1)."""
    import supervision as sv

    tr = tracker_factory(fps)
    out: list[list[Det]] = []
    for boxes, scores in dets_per_frame:
        dets = [Det(np.asarray(b, float), float(s)) for b, s in zip(boxes, scores)]
        # empty frames still go through the tracker so lost tracks age correctly
        d = sv.Detections(xyxy=np.asarray(boxes, np.float32).reshape(-1, 4), confidence=np.asarray(scores, np.float32).reshape(-1),
                          class_id=np.zeros(len(boxes), int))
        res = tr.update(d) if hasattr(tr, "update") and not hasattr(tr, "update_with_detections") else tr.update_with_detections(d)
        ids = res.tracker_id if res.tracker_id is not None else np.full(len(res), -1)
        for rb, tid in zip(res.xyxy, ids):
            if tid is None or int(tid) < 0 or not dets:
                continue
            j = max(range(len(dets)), key=lambda k: iou(dets[k].box, rb))
            if iou(dets[j].box, rb) > 0.5:
                dets[j].track = int(tid)
        out.append(dets)
    # ByteTrack reports a new track from its second frame: give the first box of a track its id too
    for i in range(len(out) - 2, -1, -1):
        used = {d.track for d in out[i] if d.track >= 0}
        for d in out[i]:
            if d.track >= 0:
                continue
            nxt = [n for n in out[i + 1] if n.track >= 0 and n.track not in used and iou(n.box, d.box) > 0.5]
            if nxt:
                d.track = max(nxt, key=lambda n: iou(n.box, d.box)).track
                used.add(d.track)
    return out


# ---------------------------------------------------------------- size sanity + grey fill
def size_outliers(boxes: np.ndarray, frame_h: int, bands: int = 6, lo: float = 0.4, hi: float = 2.5, min_per_band: int = 3) -> np.ndarray:
    """
    True for boxes whose height is < lo x or > hi x the median height in their row band (by box
    bottom). Bands with too few boxes borrow the median of all boxes. Needs 3+ boxes to judge.
    """
    n = len(boxes)
    if n < 3:
        return np.zeros(n, bool)
    hgt = boxes[:, 3] - boxes[:, 1]
    band = np.clip((boxes[:, 3] / max(frame_h, 1) * bands).astype(int), 0, bands - 1)
    glob = float(np.median(hgt))
    out = np.zeros(n, bool)
    for b in range(bands):
        m = band == b
        if not m.any():
            continue
        med = float(np.median(hgt[m])) if m.sum() >= min_per_band else glob
        out[m] = (hgt[m] < lo * med) | (hgt[m] > hi * med)
    return out


def grey_fill(img: np.ndarray, uncertain: Sequence[np.ndarray], kept: Sequence[np.ndarray], value: int = GREY) -> np.ndarray:
    """Paint uncertain boxes grey, except where they overlap a kept box. Returns a new image."""
    if not len(uncertain):
        return img
    H, W = img.shape[:2]
    m = np.zeros((H, W), bool)
    for b in uncertain:
        x0, y0, x1, y1 = (int(round(v)) for v in b)
        m[max(0, y0):min(H, y1), max(0, x0):min(W, x1)] = True
    for b in kept:
        x0, y0, x1, y1 = (int(round(v)) for v in b)
        m[max(0, y0):min(H, y1), max(0, x0):min(W, x1)] = False
    out = img.copy()
    out[m] = value
    return out


def finish_frame(img: np.ndarray, kept: list[Det], unsure: list[Det], region: np.ndarray | None = None) -> tuple[np.ndarray, list[np.ndarray], dict[str, int]]:
    """Field + size filters on one frame's (kept, uncertain) boxes, then grey fill. Returns (image, boxes, counts)."""
    region = field_region(img) if region is None else region
    kb = np.array([d.box for d in kept]).reshape(-1, 4)
    on = field_keep(kb, region)
    kb = kb[on]
    ub = [d.box for d in unsure if on_field(region, d.box)]
    odd = size_outliers(kb, img.shape[0])
    ub += list(kb[odd])
    kb = kb[~odd]
    return grey_fill(img, ub, list(kb)), list(kb), {"kept": len(kb), "off_field": int((~on).sum()), "size": int(odd.sum()), "grey": len(ub)}


# ---------------------------------------------------------------- teacher model
class Teacher:
    """RF-DETR (COCO weights) over the full frame, its flip and 3x2 tiles; person boxes only."""

    def __init__(self, size: str = "large", threshold: float = 0.1, flip_tiles: bool = False):
        import rfdetr

        cls = {"nano": rfdetr.RFDETRNano, "small": rfdetr.RFDETRSmall, "medium": rfdetr.RFDETRMedium, "large": rfdetr.RFDETRLarge}[size]
        self.model = cls()
        try:
            self.model.optimize_for_inference()
        except Exception as e:  # noqa: BLE001 - optional speed-up
            print(f"optimize_for_inference unavailable: {e}", file=sys.stderr)
        self.threshold = threshold
        self.flip_tiles = flip_tiles
        self.seen_classes: dict[str, int] = {}

    def _persons(self, det) -> tuple[np.ndarray, np.ndarray]:
        names = det.data.get("class_name") if hasattr(det, "data") else None
        if names is not None and len(names):
            keep = np.array([str(n) == "person" for n in names])
        else:
            keep = det.class_id == 1  # COCO-91 id of person, what RF-DETR's COCO weights return
        for c in det.class_id[:20]:
            self.seen_classes[str(int(c))] = self.seen_classes.get(str(int(c)), 0) + 1
        return det.xyxy[keep], det.confidence[keep]

    def __call__(self, img: np.ndarray) -> tuple[np.ndarray, np.ndarray]:
        from PIL import Image

        h, w = img.shape[:2]
        passes = teacher_passes(w, h, flip_tiles=self.flip_tiles)
        crops = []
        for p in passes:
            x0, y0, x1, y1 = p.region
            c = img[y0:y1, x0:x1]
            crops.append(Image.fromarray(np.ascontiguousarray(c[:, ::-1] if p.flip else c)))
        preds = self.model.predict(crops, threshold=self.threshold)
        preds = preds if isinstance(preds, list) else [preds]
        per_pass = []
        for det, p in zip(preds, passes):
            b, s = self._persons(det)
            per_pass.append((to_frame(np.asarray(b), p), np.asarray(s)))
        return fuse(per_pass, passes, w, h)


# ---------------------------------------------------------------- driver
def load_rgb(p: Path) -> np.ndarray:
    from PIL import Image

    with Image.open(p) as im:
        return np.asarray(im.convert("RGB"))


def save_jpg(img: np.ndarray, p: Path) -> None:
    from PIL import Image

    p.parent.mkdir(parents=True, exist_ok=True)
    Image.fromarray(img).save(p, "JPEG", quality=90)


MAX_WINDOW = 300  # frames per tracking window (30 s at 10 fps) so memory stays bounded


def windows(segments: list[list[int]] | list[tuple[int, int]], train: set[int], budget: int, max_window: int = MAX_WINDOW) -> list[tuple[int, int]]:
    """Cut shots into tracking windows that contain training frames, until the teacher frame budget is spent."""
    out = []
    for s0, s1 in segments:
        for a in range(s0, s1, max_window):
            b = min(s1, a + max_window, a + budget)
            if b <= a or not any(i in train for i in range(a, b)):
                continue
            out.append((a, b))
            budget -= b - a
            if budget <= 0:
                return out
    return out


def run(fj: dict[str, Any], root: Path, out_dir: Path, teacher: Callable[[np.ndarray], tuple[np.ndarray, np.ndarray]],
        max_frames: int = 8000, max_stills: int = 0, valid_frac: float = 0.12, tracker_factory: Callable[[float], Any] = make_tracker,
        description: str = "") -> dict[str, Any]:
    """Pseudo-label frames.json with `teacher` (frame -> (xyxy, scores)) and write the COCO splits. Returns stats."""
    games = [c["game"] for c in fj["clips"]] + [s["game"] for s in fj["stills"]]
    split = C.split_groups(games, valid_frac)
    out = {s: C.Coco() for s in ("train", "valid")}
    stats: dict[str, Any] = {"frames_run": 0, "images": 0, "boxes": 0, "kept": 0, "grey": 0, "off_field": 0, "size": 0, "skipped_not_field": 0,
                             "windows_not_field": 0, "frames_not_field": 0}

    def emit(img: np.ndarray, kept: list[Det], unsure: list[Det], name: str, game: str, source: str) -> None:
        region = field_region(img)
        if field_fraction(region, [d.box for d in (*kept, *unsure)]) < FIELD_MIN_FRAME:
            stats["skipped_not_field"] += 1
            return
        im2, boxes, counts = finish_frame(img, kept, unsure, region)
        for k, v in counts.items():
            stats[k] += v
        s = split[game]
        save_jpg(im2, out_dir / s / name)
        iid = out[s].add_image(name, im2.shape[1], im2.shape[0], source=source, game=game, pseudo=True)
        for b in boxes:
            if out[s].add_box(iid, [b[0], b[1], b[2] - b[0], b[3] - b[1]]) is not None:
                stats["boxes"] += 1
        stats["images"] += 1

    for c in fj["clips"]:
        train = set(c["train"])
        for (s0, s1) in windows(c["segments"], train, 1 << 62):
            left = max_frames - stats["frames_run"]
            if left <= 0:
                break
            s1 = min(s1, s0 + left)
            idx = list(range(s0, s1))
            if not any(i in train for i in idx):
                continue
            imgs = {i: load_rgb(root / c["frames"][i]) for i in idx if i in train}
            # No model needed to see that a window is not football on a field (ceremonies, interviews, black-and-
            # white newsreels): skip it before the teacher runs, so it costs none of the frame budget.
            if max(field_region(im).mean() for im in imgs.values()) < FIELD_PRECHECK:
                stats["windows_not_field"] += 1
                stats["frames_not_field"] += len(idx)
                continue
            imgs.update({i: load_rgb(root / c["frames"][i]) for i in idx if i not in imgs})
            dets = [teacher(imgs[i]) for i in idx]
            stats["frames_run"] += len(idx)
            kept, unsure = confirm(track_shot(dets, c["fps"], tracker_factory), c["fps"])
            for j, i in enumerate(idx):
                if i in train:
                    emit(imgs[i], kept[j], unsure[j], f"{c['id']}_{i:06d}.jpg", c["game"], c["title"])
        print(f"{c['title']}: running total {json.dumps(stats)}", file=sys.stderr)
    stills = fj["stills"][:max_stills] if max_stills else fj["stills"]
    for k, s in enumerate(stills):
        img = load_rgb(root / s["path"])
        b, sc = teacher(img)
        kept, unsure = confirm([[Det(bb, float(ss)) for bb, ss in zip(b, sc)]], fps=10)  # untracked: only >= 0.5 kept
        emit(img, kept[0], unsure[0], f"still{k:05d}.jpg", s["game"], s["title"])
    for s, cc in out.items():
        cc.info = {"description": f"pseudo-labelled public-domain frames ({s}){description}"}
        cc.write(out_dir / s / "_annotations.coco.json")
    return stats


def main(argv: list[str] | None = None) -> int:
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("--frames", type=Path, required=True, help="frames.json from training/frames.py")
    ap.add_argument("--root", type=Path, required=True, help="directory the paths in frames.json are relative to")
    ap.add_argument("--out", type=Path, required=True)
    ap.add_argument("--teacher", default="large", choices=["nano", "small", "medium", "large"])
    ap.add_argument("--max-frames", type=int, default=8000, help="teacher frame budget (all 10 fps frames count)")
    ap.add_argument("--max-stills", type=int, default=0)
    ap.add_argument("--valid-frac", type=float, default=0.12)
    a = ap.parse_args(argv)
    teacher = Teacher(a.teacher)
    stats = run(json.loads(a.frames.read_text()), a.root, a.out, teacher, a.max_frames, a.max_stills, a.valid_frac,
                description=f", teacher RF-DETR {a.teacher} + 3x2 tiles + flip + WBF")
    stats["teacher_class_ids"] = teacher.seen_classes
    (a.out / "pseudo-stats.json").write_text(json.dumps(stats, indent=1))
    print(f"PSEUDO {json.dumps(stats)}")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
