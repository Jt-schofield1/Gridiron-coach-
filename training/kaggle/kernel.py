#!/usr/bin/env python3
"""
Gridiron Coach detector fine-tuning: the Kaggle kernel (free T4), pushed by .github/workflows/finetune.yml.

It reads a private Kaggle dataset made by the workflow's CPU job:
    params.json      student size, resolution, epochs, teacher, budgets (see DEFAULTS)
    code.tar.gz      the repo's training/ package
    data.tar         roboflow/ (CC BY sets, COCO), frames/ + commons/ + dvids/ (public-domain media),
                     heldout-phash.json, *-manifest.json
and writes to /kaggle/working/out (what `kaggle kernels output` downloads):
    rfdetr-<model>-football-<S>.onnx, classmap.json, model-card.json,
    ATTRIBUTION.md, licence-manifest.json, dataset-stats.json, pseudo-stats.json

Steps: assert CUDA -> install pinned deps -> pseudo-label the PD frames with the teacher
(training/pseudolabel.py) -> assemble with the CC BY sets + held-out check + zoom-out mosaics
(training/assemble.py) -> train the student and export ONNX (training/train_rfdetr.py).

The smoke job runs this same file on a GitHub CPU runner: GC_INPUT=<dir> GC_OUT=<dir>, params.smoke=true.
"""
from __future__ import annotations

import json
import os

# Kaggle's "GPU T4" machine has two T4s. Lightning would pick DDP across both, which re-runs this whole
# script per GPU (pseudo-labelling twice); one GPU keeps the run simple and predictable.
os.environ.setdefault("CUDA_VISIBLE_DEVICES", "0")
import subprocess
import sys
import tarfile
import time
from pathlib import Path

DEFAULTS = {
    "student": "nano", "resolution": 384, "epochs": 30, "batch_size": 8, "grad_accum": 2, "lr": 1e-4,
    "teacher": "large", "max_frames": 6000, "max_stills": 0, "mosaics": 0.5, "max_mosaics": 0,
    "smoke": False, "early_stopping": True, "num_workers": 2, "train_hours": 4.0,
}
# Rough T4 training throughput (images/s, AMP, default batch) used only to cap epochs so a run fits the
# Kaggle session and the workflow's wait. Conservative guesses; the log prints the real epoch times.
T4_IMAGES_PER_S = {"nano": 18.0, "small": 8.0, "medium": 5.0}
PIP = ["rfdetr[train,onnx]==1.12.1", "ensemble-boxes==1.0.11", "imagehash==4.3.2", "supervision==0.30.0", "onnxruntime"]


def log(msg: str) -> None:
    print(f"[{time.strftime('%H:%M:%S')}] {msg}", flush=True)


def find_input() -> Path:
    env = os.environ.get("GC_INPUT")
    if env:
        return Path(env)
    hits = sorted(Path("/kaggle/input").rglob("params.json"))
    if not hits:
        raise SystemExit("params.json not found under /kaggle/input: is the gridiron-detector-data dataset attached?")
    return hits[0].parent


def safe_extract(tar_path: Path, dest: Path) -> None:
    dest.mkdir(parents=True, exist_ok=True)
    with tarfile.open(tar_path) as t:
        for m in t.getmembers():
            if m.name.startswith("/") or ".." in Path(m.name).parts:
                raise SystemExit(f"unsafe path in {tar_path.name}: {m.name}")
        t.extractall(dest)


def main() -> int:
    inp = find_input()
    params = {**DEFAULTS, **json.loads((inp / "params.json").read_text())}
    smoke = bool(params["smoke"])
    log(f"params: {json.dumps(params)}")

    import torch

    if torch.cuda.is_available():
        log(f"CUDA: {torch.cuda.get_device_name(0)}, torch {torch.__version__}")
    elif smoke:
        log("no CUDA: smoke run on CPU")
    else:
        raise SystemExit("CUDA is not available. In the kernel settings pick Accelerator: GPU T4 (needs a phone-verified Kaggle account).")

    if not smoke or os.environ.get("GC_PIP") == "1":
        log("installing " + " ".join(PIP))
        subprocess.run([sys.executable, "-m", "pip", "install", "-q", *PIP], check=True)

    work = Path(os.environ.get("GC_WORK", "/tmp/gc"))
    out = Path(os.environ.get("GC_OUT", "/kaggle/working/out"))
    out.mkdir(parents=True, exist_ok=True)
    safe_extract(inp / "code.tar.gz", work / "code")
    safe_extract(inp / "data.tar", work / "data")
    sys.path.insert(0, str(work / "code"))
    data = work / "data"

    from training import assemble, licences, pseudolabel
    from training import train_rfdetr

    held = data / "heldout-phash.json"
    parts = []
    if (data / "roboflow" / "train" / "_annotations.coco.json").exists():
        parts.append(data / "roboflow")
    frames = data / "frames" / "frames.json"
    if frames.exists():
        fj = json.loads(frames.read_text())
        if fj["clips"] or fj["stills"]:
            log(f"pseudo-labelling {fj['stats']} with teacher RF-DETR {params['teacher']}")
            pseudolabel.main(["--frames", str(frames), "--root", str(data), "--out", str(work / "pseudo"), "--teacher", params["teacher"],
                              "--max-frames", str(params["max_frames"]), "--max-stills", str(params["max_stills"])])
            parts.append(work / "pseudo")
    if not parts:
        raise SystemExit("no training data: neither CC BY sets nor public-domain frames were provided")

    ds = work / "dataset"
    assemble.main([*sum((["--part", str(p)] for p in parts), []), "--out", str(ds), "--heldout-phash", str(held),
                   "--mosaics", str(params["mosaics"]), "--max-mosaics", str(params["max_mosaics"])])

    decisions = licences.merge_manifests(sorted(data.rglob("*-manifest.json")))
    licences.write_manifest(decisions, out / "licence-manifest.json")
    licences.write_attribution(decisions, out / "ATTRIBUTION.md")
    notes = {"dataset_stats": json.loads((ds / "dataset-stats.json").read_text()), "params": params,
             "training_sources": sorted({d.id for d in decisions if d.accepted and d.source == "roboflow"}),
             "public_domain_files": sum(1 for d in decisions if d.accepted and d.source != "roboflow")}
    if (work / "pseudo" / "pseudo-stats.json").exists():
        notes["pseudo_stats"] = json.loads((work / "pseudo" / "pseudo-stats.json").read_text())
        (out / "pseudo-stats.json").write_text(json.dumps(notes["pseudo_stats"], indent=1))
    (out / "dataset-stats.json").write_text(json.dumps(notes["dataset_stats"], indent=1))
    (work / "notes.json").write_text(json.dumps(notes))

    n_train = notes["dataset_stats"]["train_images"] + notes["dataset_stats"].get("mosaics", 0)
    epochs = int(params["epochs"])
    if not smoke:
        fit = int(params["train_hours"] * 3600 * T4_IMAGES_PER_S.get(params["student"], 5.0) / max(n_train, 1))
        if fit < epochs:
            log(f"capping epochs {epochs} -> {max(fit, 3)} so {n_train} images fit {params['train_hours']} h on a T4")
            epochs = max(fit, 3)
    notes["epochs_run"] = epochs
    (work / "notes.json").write_text(json.dumps(notes))

    train_out = work / "train-out"
    sys.argv = ["train_rfdetr.py", "--dataset-dir", str(ds), "--model", params["student"], "--resolution", str(params["resolution"]),
                "--epochs", str(epochs), "--batch-size", str(params["batch_size"]), "--grad-accum", str(params["grad_accum"]),
                "--lr", str(params["lr"]), "--num-workers", str(params["num_workers"]), "--output-dir", str(train_out), "--notes", str(work / "notes.json")]
    if params["early_stopping"] and not smoke:
        sys.argv.append("--early-stopping")
    log("training: " + " ".join(sys.argv[1:]))
    t0 = time.time()
    train_rfdetr.main()
    log(f"training + export took {(time.time() - t0) / 60:.1f} min")
    for f in [*(train_out / "onnx").glob("*.onnx"), train_out / "classmap.json", train_out / "model-card.json"]:
        if f.exists():
            (out / f.name).write_bytes(f.read_bytes())
    log(f"outputs: {sorted(p.name for p in out.iterdir())}")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
