#!/usr/bin/env python3
"""
Baseline vs fine-tuned on the held-out nfl-amfb test split, inside the Kaggle kernel (no Actions minutes).

A line-by-line Python port of scripts/detector/eval.mjs's browser path, so its numbers line up with
docs/detector-eval.md: frames at most 960 px wide, toTensor (half-pixel bilinear resize to S x S,
ImageNet normalisation), decodeDetr (sigmoid per class, score >= 0.05, class-wise NMS 0.7), people =
player/referee, greedy score-ordered matching at IoU 0.5, iscrowd boxes as ignore regions, ball and
root categories ignored, AP50 = all-point interpolated area under the PR curve, app threshold 0.35.
Both models are ONNX run through onnxruntime on the CPU, the baseline straight from the pinned
Hugging Face file in src/film/ai/models.ts.

    python -m training.heldout_eval --coco heldout/nfl-amfb/test/_annotations.coco.json \
        --student nano --model out/rfdetr-nano-football-384.onnx --classmap out/classmap.json --out out/eval.json
"""
from __future__ import annotations

import argparse
import json
import re
import sys
import time
import urllib.request
from pathlib import Path
from typing import Any

import numpy as np

IOU = 0.5
THRESHOLDS = (0.25, 0.35, 0.5)
APP_THRESHOLD = 0.35
DETECT_WIDTH = 960
MEAN = (0.485, 0.456, 0.406)
STD = (0.229, 0.224, 0.225)
COCO91 = {1: "player", 37: "ball"}
COCO80 = {0: "player", 32: "ball"}
REPO = Path(__file__).resolve().parents[1]
# The stock (COCO) model each student is compared with, by its key in src/film/ai/models.ts: the Fast tier
# itself ships the fine-tuned Nano, so the stock Nano is kept there as `nanoStock`.
STUDENT_TIER = {"nano": "nanoStock", "small": "balanced", "medium": "accurate"}


# ---------- the browser's preprocessing and decoding

def _plain(o):
    """numpy scalars (np.bool_, np.float32, ...) and arrays as plain JSON values."""
    if hasattr(o, "tolist"):
        return o.tolist()
    if hasattr(o, "item"):
        return o.item()
    raise TypeError(f"Object of type {type(o).__name__} is not JSON serializable")

def to_tensor(rgb: np.ndarray, size: int, mean=MEAN, std=STD) -> np.ndarray:
    """preprocess.ts toTensor: half-pixel-centre bilinear resize (no antialias) to size x size, /255, normalise."""
    H, W = rgb.shape[:2]
    fy = np.clip((np.arange(size) + 0.5) * (H / size) - 0.5, 0, H - 1)
    fx = np.clip((np.arange(size) + 0.5) * (W / size) - 0.5, 0, W - 1)
    y0 = np.floor(fy).astype(int)
    x0 = np.floor(fx).astype(int)
    y1 = np.minimum(H - 1, y0 + 1)
    x1 = np.minimum(W - 1, x0 + 1)
    wy = (fy - y0)[:, None, None]
    wx = (fx - x0)[None, :, None]
    px = rgb.astype(np.float64)
    top = px[y0][:, x0] * (1 - wx) + px[y0][:, x1] * wx
    bot = px[y1][:, x0] * (1 - wx) + px[y1][:, x1] * wx
    v = (top * (1 - wy) + bot * wy) / 255.0
    v = (v - np.array(mean)) / np.array(std)
    return v.transpose(2, 0, 1)[None].astype(np.float32)


def _iou(a: dict, b: dict) -> float:
    ix = max(0.0, min(a["x"] + a["w"], b["x"] + b["w"]) - max(a["x"], b["x"]))
    iy = max(0.0, min(a["y"] + a["h"], b["y"] + b["h"]) - max(a["y"], b["y"]))
    i = ix * iy
    return i / ((a["w"] * a["h"] + b["w"] * b["h"] - i) or 1)


def _ioa(a: dict, b: dict) -> float:
    ix = max(0.0, min(a["x"] + a["w"], b["x"] + b["w"]) - max(a["x"], b["x"]))
    iy = max(0.0, min(a["y"] + a["h"], b["y"] + b["h"]) - max(a["y"], b["y"]))
    return (ix * iy) / ((a["w"] * a["h"]) or 1)


def nms(boxes: list[dict], thresh: float) -> list[dict]:
    keep: list[dict] = []
    for b in sorted(boxes, key=lambda d: -d["score"]):
        if any(k["cls"] == b["cls"] and _iou(k, b) > thresh for k in keep):
            continue
        keep.append(b)
    return keep


def decode_detr(boxes: np.ndarray, logits: np.ndarray, class_map: dict[int, str], W: int, H: int, threshold: float = 0.05) -> list[dict]:
    """preprocess.ts decodeDetr for one image: boxes [Q,4] normalised cx,cy,w,h; logits [Q,C]."""
    C = logits.shape[1]
    mapped = [c for c in class_map if c < C]
    scores = 1 / (1 + np.exp(-logits[:, mapped].astype(np.float64)))
    out = []
    for q, j in zip(*np.nonzero(scores >= threshold)):
        cx, cy, w, h = boxes[q] * np.array([W, H, W, H])
        out.append({"x": cx - w / 2, "y": cy - h / 2, "w": w, "h": h, "score": float(scores[q, j]), "cls": class_map[mapped[j]]})
    return nms(out, 0.7)


# ---------- metrics (eval.mjs match / summarise)
def match(preds: list[dict], gt: list[dict], ignore: list[dict], used: list[bool] | None = None) -> list[dict]:
    used = used if used is not None else [False] * len(gt)
    res = []
    for p in sorted(preds, key=lambda d: -d["score"]):
        best, best_iou = -1, IOU
        for i, g in enumerate(gt):
            if used[i]:
                continue
            v = _iou(p, g)
            if v >= best_iou:
                best_iou, best = v, i
        if best >= 0:
            used[best] = True
        ignored = best < 0 and any(_ioa(p, r) >= 0.5 for r in ignore)
        if not ignored:
            res.append({"score": p["score"], "tp": best >= 0})
    return res


def summarise(per_image: list[list[dict]], n_gt: int) -> dict[str, Any]:
    allp = sorted((m for img in per_image for m in img), key=lambda m: -m["score"])
    at = {}
    for t in THRESHOLDS:
        kept = [m for m in allp if m["score"] >= t]
        tp = sum(m["tp"] for m in kept)
        at[t] = {"recall": tp / n_gt if n_gt else 0.0, "precision": tp / len(kept) if kept else 0.0, "tp": tp, "fp": len(kept) - tp, "fn": n_gt - tp}
    tp = 0
    r, p = [], []
    for i, m in enumerate(allp):
        tp += m["tp"]
        r.append(tp / (n_gt or 1))
        p.append(tp / (i + 1))
    pmax = np.maximum.accumulate(np.array(p[::-1]))[::-1] if p else np.array([])
    ap, prev = 0.0, 0.0
    for ri, pm in zip(r, pmax):
        ap += (ri - prev) * pm
        prev = ri
    return {"at": at, "ap50": ap}


def size_of(g: dict, scale: float) -> str:
    a = (g["w"] / scale) * (g["h"] / scale)
    return "small" if a < 32 * 32 else "medium" if a < 96 * 96 else "large"


# ---------- data + models
def load_set(coco_path: Path, limit: int = 0) -> list[dict]:
    from PIL import Image, ImageOps

    coco = json.loads(coco_path.read_text())
    ignore_cat = {c["id"] for c in coco["categories"] if re.fullmatch(r"football|ball|sports ball", c["name"], re.I) or c.get("supercategory") == "none"}
    gt: dict[int, list] = {}
    ign: dict[int, list] = {}
    for a in coco["annotations"]:
        if a["category_id"] in ignore_cat:
            continue
        (ign if a.get("iscrowd") else gt).setdefault(a["image_id"], []).append(a["bbox"])
    out = []
    for im in coco["images"]:
        f = coco_path.parent / im["file_name"]
        if not f.exists():
            continue
        img = ImageOps.exif_transpose(Image.open(f)).convert("RGB")
        scale = min(1.0, DETECT_WIDTH / img.width)
        w, h = round(img.width * scale), round(img.height * scale)
        if (w, h) != img.size:
            img = img.resize((w, h), Image.LANCZOS)  # sharp's default kernel is lanczos3
        sx, sy = w / im["width"], h / im["height"]
        box = lambda b: {"x": b[0] * sx, "y": b[1] * sy, "w": b[2] * sx, "h": b[3] * sy}  # noqa: E731
        out.append({"file": im["file_name"], "rgb": np.asarray(img), "gt": [box(b) for b in gt.get(im["id"], [])],
                    "ignore": [box(b) for b in ign.get(im["id"], [])], "scale": (sx * sy) ** 0.5})
        if limit and len(out) >= limit:
            break
    return out


def baseline_tier(tier: str) -> dict[str, Any]:
    """Read one tier's pinned file from src/film/ai/models.ts (the app's own catalogue)."""
    src = (REPO / "src" / "film" / "ai" / "models.ts").read_text()
    m = re.search(rf"\n  {tier}: \{{(.*?)\n  \}},", src, re.S)
    if not m:
        raise SystemExit(f"tier {tier} not found in models.ts")
    body = m.group(1)
    get = lambda k: re.search(rf"\b{k}: '([^']+)'", body).group(1)  # noqa: E731
    num = lambda k: int(re.search(rf"\b{k}: ([\d_]+)", body).group(1).replace("_", ""))  # noqa: E731
    base = re.search(r"HF_BASE = '([^']+)'", src).group(1)
    t = {"tier": tier, "model": get("model"), "repo": get("repo"), "revision": get("revision"), "file": get("file"),
         "bytes": num("bytes"), "inputSize": num("inputSize")}
    t["url"] = f"{base}/{t['repo']}/resolve/{t['revision']}/{t['file']}"
    return t


def fetch_baseline(t: dict[str, Any], cache: Path, attempts: int = 5, sleep=time.sleep) -> Path:
    """Download the pinned baseline file, checking its byte count on every attempt. A short or failed
    download (HTTP error, reset, truncated body: kernel v8 got one) is deleted and retried with backoff."""
    cache.mkdir(parents=True, exist_ok=True)
    f = cache / f"{t['repo'].replace('/', '__')}__{t['file'].replace('/', '_')}"
    if f.exists() and f.stat().st_size == t["bytes"]:
        return f
    errors: list[str] = []
    for attempt in range(attempts):
        part = f.with_name(f.name + ".part")
        try:
            with urllib.request.urlopen(t["url"], timeout=600) as r, open(part, "wb") as o:
                while chunk := r.read(1 << 20):
                    o.write(chunk)
            got = part.stat().st_size
            if got == t["bytes"]:
                part.replace(f)
                return f
            errors.append(f"attempt {attempt + 1}: got {got} bytes, expected {t['bytes']}")
        except OSError as e:  # urllib.error.HTTPError / URLError, resets and timeouts are all OSErrors
            errors.append(f"attempt {attempt + 1}: {e}")
        part.unlink(missing_ok=True)
        print(f"baseline download {errors[-1]}", file=sys.stderr)
        if attempt < attempts - 1:
            sleep(min(120.0, 5.0 * 2**attempt))
    raise SystemExit(f"baseline model download failed after {attempts} attempts for {t['url']}: " + "; ".join(errors))


def evaluate(onnx_path: Path, images: list[dict], size: int, class_map: dict[int, str] | None, label: str) -> dict[str, Any]:
    import onnxruntime as ort

    sess = ort.InferenceSession(str(onnx_path), providers=["CPUExecutionProvider"])
    ins = [i.name for i in sess.get_inputs()]
    outs = [o.name for o in sess.get_outputs()]
    in_name = "pixel_values" if "pixel_values" in ins else ins[0]
    box_name = next((n for n in outs if n in ("dets", "pred_boxes")), outs[0])
    logit_name = next((n for n in outs if n in ("labels", "logits")), outs[1])
    per_image, ms = [], []
    by_size = {"small": [0, 0], "medium": [0, 0], "large": [0, 0]}
    n_gt = sum(len(im["gt"]) for im in images)
    for k, im in enumerate(images):
        x = to_tensor(im["rgb"], size)
        t0 = time.perf_counter()
        bx, lg = sess.run([box_name, logit_name], {in_name: x})
        if k >= 2:
            ms.append((time.perf_counter() - t0) * 1000)
        cmap = class_map or (COCO91 if lg.shape[2] >= 91 else COCO80)
        H, W = im["rgb"].shape[:2]
        preds = [d for d in decode_detr(bx[0], lg[0], cmap, W, H) if d["cls"] in ("player", "referee")]
        per_image.append(match(preds, im["gt"], im["ignore"]))
        used = [False] * len(im["gt"])
        match([p for p in preds if p["score"] >= APP_THRESHOLD], im["gt"], im["ignore"], used)
        for g, u in zip(im["gt"], used):
            b = by_size[size_of(g, im["scale"])]
            b[1] += 1
            b[0] += int(u)
    s = summarise(per_image, n_gt)
    app = s["at"][APP_THRESHOLD]
    return {"model": label, "inputSize": size, "images": len(images), "people": n_gt, "ap50": round(s["ap50"], 4),
            "app": {"threshold": APP_THRESHOLD, **{k: (round(v, 4) if isinstance(v, float) else v) for k, v in app.items()}},
            "at": {str(t): {k: (round(v, 4) if isinstance(v, float) else v) for k, v in a.items()} for t, a in s["at"].items()},
            "recallBySize": {k: {"recall": round(f / t, 4) if t else None, "n": t} for k, (f, t) in by_size.items()},
            "ms": round(float(np.median(ms)), 1) if ms else None}


def table(rows: list[dict], title: str) -> str:
    pct = lambda v: f"{100 * v:.1f}%"  # noqa: E731
    lines = [f"### {title}: {rows[0]['images']} images, {rows[0]['people']} people", "",
             "| Model | Input | Recall @0.35 | Precision @0.35 | AP50 | Small-box recall | ms/frame (CPU, onnxruntime) |",
             "|---|---|---|---|---|---|---|"]
    for r in rows:
        lines.append(f"| {r['model']} | {r['inputSize']} | {pct(r['app']['recall'])} | {pct(r['app']['precision'])} | {r['ap50']:.3f} | "
                     f"{pct(r['recallBySize']['small']['recall'] or 0)} | {r['ms']} |")
    return "\n".join(lines)


def main(argv: list[str] | None = None) -> int:
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("--coco", type=Path, required=True)
    ap.add_argument("--student", default="nano", choices=sorted(STUDENT_TIER))
    ap.add_argument("--model", type=Path, required=True, help="fine-tuned .onnx")
    ap.add_argument("--input-size", type=int, help="fine-tuned input size (default: model-card.json next to --model)")
    ap.add_argument("--classmap", type=Path, required=True)
    ap.add_argument("--cache", type=Path, default=Path("/tmp/models"))
    ap.add_argument("--limit", type=int, default=0)
    ap.add_argument("--out", type=Path, required=True)
    ap.add_argument("--variant", action="append", default=[], metavar="LABEL=PATH",
                    help="also score another file of the same model (e.g. fp16/int8 from training/quantize.py); repeatable")
    a = ap.parse_args(argv)

    images = load_set(a.coco, a.limit)
    tier = baseline_tier(STUDENT_TIER[a.student])
    size = a.input_size or json.loads((a.model.parent / "model-card.json").read_text())["inputSize"]
    cmap = {int(k): v for k, v in json.loads(a.classmap.read_text()).items()}
    base = evaluate(fetch_baseline(tier, a.cache), images, tier["inputSize"], None, f"{tier['model']} (baseline, {tier['tier']})")
    fine = evaluate(a.model, images, int(size), cmap, f"fine-tuned {a.student} {size}")
    variants = {}
    for v in a.variant:
        label, _, path = v.partition("=")
        variants[label] = evaluate(Path(path), images, int(size), cmap, f"fine-tuned {a.student} {size} {label}")
        variants[label]["bytes"] = Path(path).stat().st_size
    res = {"set": "nfl-amfb held-out test split", "baseline": base, "finetuned": fine,
           "beats_baseline": fine["ap50"] > base["ap50"], "variants": variants}
    a.out.write_text(json.dumps(res, indent=1, default=_plain))
    md = table([base, fine, *variants.values()], "Held-out nfl-amfb test split")
    a.out.with_suffix(".md").write_text(md + "\n")
    print(md)
    print("COMPARE " + json.dumps(default=_plain, obj={"images": base["images"], **{k: {"recall": r["app"]["recall"], "precision": r["app"]["precision"], "ap50": r["ap50"]}
                                                                  for k, r in (("baseline", base), ("finetuned", fine), *variants.items())}}))
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
