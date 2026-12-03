#!/usr/bin/env python3
"""
Gridiron Coach detector fine-tuning: the Kaggle kernel (free T4), pushed by training/kaggle/launch.py (locally or from .github/workflows/finetune.yml).

It reads a private Kaggle dataset pushed by training/kaggle/launch.py:
    params.json      student size, resolution, epochs, teacher, budgets (see DEFAULTS)
    code.bundle      (tar.gz) the repo's training/ package, scripts/detector/commons-pd.json, src/film/ai/models.ts
    keys.json        optional {"ROBOFLOW_API_KEY", "DVIDS_API_KEY"}; Kaggle Secrets with those names win
    data.tar         optional, pre-fetched inputs (old flow). Without it the kernel fetches everything
                     itself (training/fetch.py; kernels have internet), which costs no Actions minutes.
and writes to /kaggle/working/out (what `kaggle kernels output` downloads):
    rfdetr-<model>-football-<S>.onnx, classmap.json, model-card.json,
    ATTRIBUTION.md, licence-manifest.json, dataset-stats.json, pseudo-stats.json,
    eval.json + eval.md (baseline vs fine-tuned on the held-out nfl-amfb test split)

Steps: assert CUDA -> install pinned deps -> fetch (held-out set + hashes, CC BY sets, PD media,
frames) -> pseudo-label the PD frames with the teacher (training/pseudolabel.py) -> assemble with the
CC BY sets + held-out check + zoom-out mosaics (training/assemble.py) -> train the student and export
ONNX (training/train_rfdetr.py) -> held-out eval (training/heldout_eval.py).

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
    "sources": "roboflow,commons,dvids", "max_videos": 40, "thumbs": 3,
}
# Rough T4 training throughput (images/s, AMP, default batch) used only to cap epochs so a run fits the
# Kaggle session and the workflow's wait. Conservative guesses; the log prints the real epoch times.
T4_IMAGES_PER_S = {"nano": 18.0, "small": 8.0, "medium": 5.0}
PIP = ["rfdetr[train,onnx]==1.12.1", "ensemble-boxes==1.0.11", "imagehash==4.3.2", "supervision==0.30.0", "onnxruntime"]
KEYS = ("ROBOFLOW_API_KEY", "DVIDS_API_KEY")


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


def stage_code(inp: Path, dest: Path) -> Path:
    """The training code from the dataset. It is uploaded as code.bundle (a tar.gz under a name Kaggle leaves
    alone): Kaggle unpacks *.tar.gz / *.zip uploads, so an older code.tar.gz arrives as a folder instead."""
    for name in ("code.bundle", "code.tar.gz"):
        f = inp / name
        if f.is_file():
            safe_extract(f, dest)
            return dest
    for pkg in sorted(inp.rglob("training/__init__.py")):
        return pkg.parent.parent  # already unpacked by Kaggle
    raise SystemExit(f"training code not found in {inp}: expected code.bundle; found {sorted(x.name for x in inp.iterdir())}")


def load_keys(inp: Path) -> None:
    """API keys into the environment (never printed): Kaggle Secrets first, then keys.json in the private dataset."""
    try:
        from kaggle_secrets import UserSecretsClient  # only inside Kaggle

        client = UserSecretsClient()
        for k in KEYS:
            try:
                if v := client.get_secret(k):
                    os.environ.setdefault(k, v)
            except Exception:  # noqa: BLE001 - secret not attached to this kernel
                pass
    except ImportError:
        pass
    f = inp / "keys.json"
    if f.exists():
        for k, v in json.loads(f.read_text()).items():
            if k in KEYS and v:
                os.environ.setdefault(k, v)
    log("keys: " + ", ".join(f"{k} {'present' if os.environ.get(k) else 'missing'}" for k in KEYS))


def ensure_ffmpeg(bin_dir: Path) -> None:
    import shutil

    if shutil.which("ffmpeg"):
        return
    log("no ffmpeg on PATH: using imageio-ffmpeg's static build (BSD-2-Clause wrapper, LGPL ffmpeg binary run as a tool)")
    subprocess.run([sys.executable, "-m", "pip", "install", "-q", "imageio-ffmpeg"], check=True)
    import imageio_ffmpeg

    bin_dir.mkdir(parents=True, exist_ok=True)
    link = bin_dir / "ffmpeg"
    if not link.exists():
        link.symlink_to(imageio_ffmpeg.get_ffmpeg_exe())
    os.environ["PATH"] = f"{bin_dir}{os.pathsep}{os.environ['PATH']}"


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
        smi = subprocess.run(["nvidia-smi", "-L"], capture_output=True, text=True) if __import__("shutil").which("nvidia-smi") else None
        log(f"no CUDA: torch {torch.__version__} (built for CUDA {torch.version.cuda}), "
            f"nvidia-smi: {(smi.stdout + smi.stderr).strip() if smi else 'not installed'}, "
            f"KAGGLE_KERNEL_RUN_TYPE={os.environ.get('KAGGLE_KERNEL_RUN_TYPE')}")
        raise SystemExit("CUDA is not available. In the kernel settings pick Accelerator: GPU T4 (needs a phone-verified Kaggle account).")

    if not smoke or os.environ.get("GC_PIP") == "1":
        log("installing " + " ".join(PIP))
        subprocess.run([sys.executable, "-m", "pip", "install", "-q", *PIP], check=True)

    work = Path(os.environ.get("GC_WORK", "/tmp/gc"))
    out = Path(os.environ.get("GC_OUT", "/kaggle/working/out"))
    out.mkdir(parents=True, exist_ok=True)
    sys.path.insert(0, str(stage_code(inp, work / "code")))
    data = work / "data"
    if (inp / "data.tar").exists():
        safe_extract(inp / "data.tar", data)
    else:
        load_keys(inp)
        ensure_ffmpeg(work / "bin")
        from training import fetch

        t0 = time.time()
        fetch.main(["--root", str(data), "--sources", str(params["sources"]), "--max-videos", str(params["max_videos"]),
                    "--thumbs", str(params["thumbs"]), *(["--smoke"] if smoke else [])])
        log(f"fetch took {(time.time() - t0) / 60:.1f} min")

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
    heldout = data / "heldout" / "nfl-amfb" / "test" / "_annotations.coco.json"
    onnx = sorted(out.glob("*.onnx"))
    if heldout.exists() and onnx and (out / "classmap.json").exists():
        from training import heldout_eval

        log("held-out eval: baseline vs fine-tuned on the nfl-amfb test split")
        heldout_eval.main(["--coco", str(heldout), "--student", params["student"], "--model", str(onnx[0]),
                           "--classmap", str(out / "classmap.json"), "--cache", str(work / "models"), "--out", str(out / "eval.json"),
                           *(["--limit", "3"] if smoke else [])])
    else:
        log("held-out eval skipped (no nfl-amfb test split: ROBOFLOW_API_KEY missing?)")
    log(f"outputs: {sorted(p.name for p in out.iterdir())}")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
