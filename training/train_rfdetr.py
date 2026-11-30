#!/usr/bin/env python3
"""
Fine-tune RF-DETR Nano (Apache-2.0) on an American-football detection dataset
in Roboflow/COCO format, export ONNX for the browser engine, and write the
class map the web app needs.

Colab:  Runtime > Change runtime type > T4 GPU, then
    !pip install -q "rfdetr[train]" roboflow onnx onnxruntime
    !python train_rfdetr.py --roboflow-workspace bronkscottema --roboflow-project football-players-zm06l --roboflow-version 1 --epochs 40
    (set ROBOFLOW_API_KEY in Colab secrets / env first; a free Roboflow account works)

Local dataset instead:
    python train_rfdetr.py --dataset-dir ./football --epochs 40

Dataset layout expected by RF-DETR (Roboflow "COCO" export):
    <dir>/train/_annotations.coco.json + images
    <dir>/valid/_annotations.coco.json + images
    <dir>/test/_annotations.coco.json  + images   (optional)

Outputs in --output-dir:
    checkpoint_best_*.pth             PyTorch checkpoint
    onnx/<name>.onnx                  model for onnxruntime-web (input 'input' [1,3,S,S]; outputs 'dets','labels')
    classmap.json                     {"<logit index>": "player"|"referee"|"ball"} for DetectorConfig.classMap
    model-card.json                   resolution, class names, metrics, licence notes

Nothing in this repo has been trained yet; this script was written against
rfdetr 1.12 and only its export path was exercised (on random weights).
"""
from __future__ import annotations

import argparse
import json
import os
import shutil
from pathlib import Path


def map_name(name: str) -> str | None:
    n = name.lower()
    if "ref" in n or "official" in n or "umpire" in n:
        return "referee"
    if "ball" in n or n == "football":
        return "ball"
    if n in {"players", "football-players", "objects"}:  # Roboflow superclass placeholder
        return None
    return "player"  # player, qb, lineman, offense, defense, ...


def download_roboflow(workspace: str, project: str, version: int, dest: Path) -> Path:
    from roboflow import Roboflow

    key = os.environ.get("ROBOFLOW_API_KEY")
    if not key:
        raise SystemExit("set ROBOFLOW_API_KEY (free account) to download from Roboflow Universe")
    rf = Roboflow(api_key=key)
    ds = rf.workspace(workspace).project(project).version(version).download("coco", location=str(dest))
    return Path(ds.location)


def build_classmap(model, onnx_path: Path, dataset_dir: Path) -> dict[str, str]:
    """Find which logit index each class name lands on, by comparing PyTorch and ONNX outputs on a validation image."""
    import numpy as np
    import onnxruntime as ort
    from PIL import Image

    names = model.class_names
    valid = dataset_dir / "valid"
    imgs = sorted(p for p in valid.iterdir() if p.suffix.lower() in {".jpg", ".jpeg", ".png"})
    sess = ort.InferenceSession(str(onnx_path), providers=["CPUExecutionProvider"])
    size = sess.get_inputs()[0].shape[-1]
    offset_votes: dict[int, int] = {}
    for p in imgs[:10]:
        img = Image.open(p).convert("RGB")
        det = model.predict(img, threshold=0.5)
        if len(det) == 0:
            continue
        x = np.asarray(img.resize((size, size)), dtype=np.float32) / 255.0
        x = (x - np.array([0.485, 0.456, 0.406])) / np.array([0.229, 0.224, 0.225])
        x = x.transpose(2, 0, 1)[None].astype(np.float32)
        _, logits = sess.run(None, {sess.get_inputs()[0].name: x})
        top_q = logits[0].max(axis=1).argmax()
        onnx_idx = int(logits[0][top_q].argmax())
        torch_cls = int(det.class_id[int(np.argmax(det.confidence))])
        offset_votes[onnx_idx - torch_cls] = offset_votes.get(onnx_idx - torch_cls, 0) + 1
    offset = max(offset_votes, key=offset_votes.get) if offset_votes else 0
    print(f"class index offset between model.class_names and ONNX logits: {offset} (votes {offset_votes})")
    cm = {}
    for i, n in enumerate(names):
        m = map_name(n)
        if m:
            cm[str(i + offset)] = m
    return cm


def main() -> None:
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("--dataset-dir", type=Path)
    ap.add_argument("--roboflow-workspace")
    ap.add_argument("--roboflow-project")
    ap.add_argument("--roboflow-version", type=int, default=1)
    ap.add_argument("--output-dir", type=Path, default=Path("output/rfdetr-nano-football"))
    ap.add_argument("--epochs", type=int, default=40)
    ap.add_argument("--batch-size", type=int, default=8)
    ap.add_argument("--grad-accum", type=int, default=2)
    ap.add_argument("--lr", type=float, default=1e-4)
    ap.add_argument("--resolution", type=int, default=384, help="must be divisible by 32 for Nano; 384 = browser default")
    ap.add_argument("--export-only", type=Path, help="skip training; export this checkpoint")
    args = ap.parse_args()

    from rfdetr import RFDETRNano

    if args.dataset_dir:
        ds = args.dataset_dir
    elif args.roboflow_workspace and args.roboflow_project:
        ds = download_roboflow(args.roboflow_workspace, args.roboflow_project, args.roboflow_version, Path("datasets") / args.roboflow_project)
    else:
        raise SystemExit("give --dataset-dir or --roboflow-workspace/--roboflow-project")

    out = args.output_dir
    out.mkdir(parents=True, exist_ok=True)

    if args.export_only:
        model = RFDETRNano(pretrain_weights=str(args.export_only))
    else:
        # COCO-pretrained Nano weights are downloaded by rfdetr on first use.
        model = RFDETRNano()
        model.train(
            dataset_dir=str(ds),
            epochs=args.epochs,
            batch_size=args.batch_size,
            grad_accum_steps=args.grad_accum,
            lr=args.lr,
            resolution=args.resolution,
            output_dir=str(out),
        )
        best = sorted(out.glob("checkpoint_best*.pth"))
        if best:
            model = RFDETRNano(pretrain_weights=str(best[0]))

    onnx_dir = out / "onnx"
    onnx_dir.mkdir(exist_ok=True)
    exported = model.export(output_dir=str(onnx_dir))
    onnx_path = Path(exported) if exported and Path(exported).suffix == ".onnx" else next(onnx_dir.glob("*.onnx"))
    final = onnx_dir / "rfdetr-nano-football.onnx"
    if onnx_path != final:
        shutil.move(onnx_path, final)
    print(f"ONNX: {final} ({final.stat().st_size / 1e6:.1f} MB)")

    classmap = build_classmap(model, final, ds)
    (out / "classmap.json").write_text(json.dumps(classmap, indent=1))
    card = {
        "base": "RF-DETR Nano (Apache-2.0), COCO-pretrained",
        "resolution": args.resolution,
        "class_names": model.class_names,
        "classmap": classmap,
        "dataset": str(ds),
        "note": "Check the dataset licence on its Roboflow Universe page before shipping weights trained on it.",
    }
    (out / "model-card.json").write_text(json.dumps(card, indent=1))
    print("classmap:", classmap)
    print("Next: host the .onnx (e.g. Cloudflare R2 / public/models/) and set DetectorConfig { modelUrl, inputSize, classMap }.")


if __name__ == "__main__":
    main()
