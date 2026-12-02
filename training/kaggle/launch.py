#!/usr/bin/env python3
"""
Start, check and collect the detector fine-tune on Kaggle from any machine with the Kaggle CLI
(`pip install kaggle==2.2.5 six`: 2.2.5 imports six without declaring it; credentials in ~/.kaggle/kaggle.json or KAGGLE_USERNAME + KAGGLE_KEY).
Everything heavy (data fetch, frames, pseudo-labels, training, held-out eval) runs in the Kaggle kernel,
so this needs no GPU, no data and only a minute of wall time; GitHub Actions is optional.

    python training/kaggle/launch.py push [--student nano --resolution 384 --epochs 30 ...]
    python training/kaggle/launch.py status
    python training/kaggle/launch.py collect --out ./kaggle-out [--wait-min 0]

push: uploads a private dataset (params.json, code.bundle, and keys.json when ROBOFLOW_API_KEY /
DVIDS_API_KEY are set in the environment and --no-keys is not given; the dataset is private, or attach
Kaggle Secrets with those names to the kernel instead) and pushes the private GPU kernel.
status: prints the kernel status; exit 0 = complete, 3 = still running/queued, 1 = failed.
collect: downloads /kaggle/working/out and prints eval.md and the COMPARE line; --wait-min polls every
10 minutes up to that long first.
"""
from __future__ import annotations

import argparse
import json
import os
import re
import shutil
import subprocess
import tarfile
import tempfile
import time
from pathlib import Path

HERE = Path(__file__).resolve().parent
REPO = HERE.parents[1]
DATASET = "gridiron-detector-data"
KERNEL = "gridiron-detector-finetune"
CODE = ["training", "scripts/detector/commons-pd.json", "src/film/ai/models.ts"]
PUSH_ERRORS = re.compile(r"error|invalid|denied|forbidden|not allowed|verify|unauthori|maximum|quota|exceed", re.I)


def username() -> str:
    u = os.environ.get("KAGGLE_USERNAME")
    if not u:
        f = Path(os.environ.get("KAGGLE_CONFIG_DIR", Path.home() / ".kaggle")) / "kaggle.json"
        if f.exists():
            u = json.loads(f.read_text()).get("username")
    if not u:
        raise SystemExit("Kaggle username unknown: set KAGGLE_USERNAME + KAGGLE_KEY or put kaggle.json in ~/.kaggle")
    return u


def kaggle_env() -> dict[str, str]:
    """The environment for the CLI. Kaggle's newer API tokens (KGAT_...) are not legacy keys: the CLI only
    accepts them as KAGGLE_API_TOKEN, so a token stored as KAGGLE_KEY is passed on under that name too."""
    env = dict(os.environ)
    if env.get("KAGGLE_KEY", "").startswith("KGAT_") and not env.get("KAGGLE_API_TOKEN"):
        env["KAGGLE_API_TOKEN"] = env["KAGGLE_KEY"]
    return env


def kaggle(*args: str, check: bool = False) -> subprocess.CompletedProcess:
    exe = shutil.which("kaggle")
    if not exe:
        raise SystemExit("the Kaggle CLI is not installed: pip install kaggle==2.2.5 six")
    return subprocess.run([exe, *args], capture_output=True, text=True, check=check, env=kaggle_env())


def check_auth() -> bool:
    """One cheap authenticated call, so a rejected key fails with a clear message before anything is uploaded."""
    r = kaggle("kernels", "list", "--mine", "--page-size", "1")
    out = (r.stdout + r.stderr).strip()
    if r.returncode == 0 and not re.search(r"authentication required|401|unauthori", out, re.I):
        return True
    kind = "a new-style API token (KGAT_...)" if os.environ.get("KAGGLE_KEY", "").startswith("KGAT_") else "a legacy API key"
    print(f"::error title=Kaggle rejected the credentials::KAGGLE_KEY looks like {kind} for user "
          f"'{os.environ.get('KAGGLE_USERNAME', '?')}' and Kaggle refused it. Create a new token at "
          "kaggle.com/settings/api and update the KAGGLE_KEY (and KAGGLE_USERNAME) repository secrets.")
    print(out.splitlines()[0] if out else f"exit {r.returncode}")
    return False


def fill(template: Path, user: str) -> str:
    return template.read_text().replace("${KAGGLE_USERNAME}", user)


def build_dataset(d: Path, params: dict, keys: bool, user: str) -> None:
    (d / "params.json").write_text(json.dumps(params, indent=1))
    with tarfile.open(d / "code.bundle", "w:gz") as t:
        for rel in CODE:
            t.add(REPO / rel, arcname=rel, filter=lambda ti: None if ("__pycache__" in ti.name or "/tests" in ti.name) else ti)
    present = {k: os.environ[k] for k in ("ROBOFLOW_API_KEY", "DVIDS_API_KEY") if os.environ.get(k)}
    if keys and present:
        (d / "keys.json").write_text(json.dumps(present))
    print("dataset: params.json, code.bundle" + (f", keys.json ({', '.join(present)})" if keys and present else ", no keys.json"))
    (d / "dataset-metadata.json").write_text(fill(HERE / "dataset-metadata.template.json", user))


def push(a: argparse.Namespace) -> int:
    user = username()
    params = {"student": a.student, "resolution": a.resolution, "epochs": a.epochs, "teacher": a.teacher, "max_frames": a.max_frames,
              "max_videos": a.max_videos, "sources": a.sources, "thumbs": a.thumbs, "train_hours": a.train_hours, "smoke": False,
              "run": a.run or time.strftime("%Y%m%d-%H%M"), "commit": a.commit or git_head()}
    print("params: " + json.dumps(params))
    ds = f"{user}/{DATASET}"
    if not check_auth():
        return 1
    with tempfile.TemporaryDirectory() as tmp:
        d = Path(tmp) / "ds"
        d.mkdir()
        build_dataset(d, params, not a.no_keys, user)
        exists = kaggle("datasets", "status", ds).returncode == 0
        r = kaggle("datasets", "version", "-p", str(d), "-m", f"run {params['run']}") if exists else kaggle("datasets", "create", "-p", str(d))
        out = (r.stdout + r.stderr).strip()
        print(out)
        if r.returncode or PUSH_ERRORS.search(out):
            print(f"::error title=Kaggle dataset push failed::{out[-300:]}")
            return 1
    for _ in range(60):
        s = (kaggle("datasets", "status", ds).stdout or "").strip().splitlines()
        print(f"dataset: {s[-1] if s else '?'}")
        if s and "ready" in s[-1].lower():
            break
        time.sleep(20)
    with tempfile.TemporaryDirectory() as tmp:
        k = Path(tmp)
        shutil.copy(HERE / "kernel.py", k / "kernel.py")
        (k / "kernel-metadata.json").write_text(fill(HERE / "kernel-metadata.template.json", user))
        q = kaggle("quota")  # weekly GPU hours left; an account that is not phone-verified has none
        print("quota: " + " ".join((q.stdout + q.stderr).split())[:400])
        # --accelerator as well as the metadata: the server otherwise may start the session without a GPU
        r = kaggle("kernels", "push", "-p", str(k), "--accelerator", "NvidiaTeslaT4")
        out = (r.stdout + r.stderr).strip()
        print(out)
        if r.returncode or PUSH_ERRORS.search(out):
            print(f"::error title=Kaggle kernel push failed::{out[-300:]} (GPU and internet in kernels need a phone-verified Kaggle account)")
            return 1
    show_settings(f"{user}/{KERNEL}")
    print(f"pushed {user}/{KERNEL}. Check it with: python training/kaggle/launch.py status")
    return 0


def show_settings(k: str) -> None:
    """What Kaggle stored for the kernel (GPU, machine, image, internet): a CPU session shows up here first."""
    with tempfile.TemporaryDirectory() as tmp:
        kaggle("kernels", "pull", k, "-p", tmp, "-m")
        f = Path(tmp) / "kernel-metadata.json"
        if f.exists():
            m = json.loads(f.read_text())
            print("server settings: " + json.dumps({x: m.get(x) for x in ("enable_gpu", "machine_shape", "enable_internet", "docker_image", "is_private")}))


def git_head() -> str:
    r = subprocess.run(["git", "-C", str(REPO), "rev-parse", "HEAD"], capture_output=True, text=True)
    return r.stdout.strip()


def state() -> tuple[str, str]:
    """('complete' | 'running' | 'failed', raw status text)."""
    r = kaggle("kernels", "status", f"{username()}/{KERNEL}")
    s = " ".join((r.stdout + r.stderr).split())
    low = s.lower()
    if re.search(r'status "?(kernelworkerstatus\.)?complete', low):
        return "complete", s
    if r.returncode or re.search(r"error|cancel|status \"?(kernelworkerstatus\.)?failed", low):
        return "failed", s
    return "running", s


def status(_: argparse.Namespace) -> int:
    show_settings(f"{username()}/{KERNEL}")
    st, raw = state()
    print(f"{time.strftime('%H:%M')} {raw}")
    return {"complete": 0, "running": 3}.get(st, 1)


def collect(a: argparse.Namespace) -> int:
    k = f"{username()}/{KERNEL}"
    show_settings(k)
    deadline = time.time() + a.wait_min * 60
    while True:
        st, raw = state()
        print(f"{time.strftime('%H:%M')} {raw}", flush=True)
        if st != "running" or time.time() >= deadline:
            break
        time.sleep(600)
    if st == "running":
        print("still running; run collect again later")
        return 3
    raw_dir = a.out / "kernel-output"
    raw_dir.mkdir(parents=True, exist_ok=True)
    r = kaggle("kernels", "output", k, "-p", str(raw_dir))
    print((r.stdout + r.stderr).strip()[-2000:])
    src = raw_dir / "out" if (raw_dir / "out").is_dir() else raw_dir
    for f in src.iterdir():
        if f.is_file() and f.suffix in (".onnx", ".json", ".md"):
            shutil.copy(f, a.out / f.name)
    logs = sorted(raw_dir.glob("*.log"))
    if logs:
        keep = re.compile(r"^\[|PSEUDO|DATASET|FRAMES|FETCH|COMMONS|SET |capping|ONNX|classmap|mAP|Epoch|COMPARE|Traceback|Error")
        text = logs[0].read_text(errors="replace")
        try:  # Kaggle's .log is a JSON list of {stream_name, data}
            text = "".join(e.get("data", "") for e in json.loads(text))
        except ValueError:
            pass
        lines = [ln for ln in text.splitlines() if keep.search(ln) and not ln.startswith("THUMB")]
        print("\n".join(lines[-150:]))
        if st == "failed":  # the filter can hide the reason (a SystemExit message, a pip error): show the raw end too
            print("--- last 60 log lines ---\n" + "\n".join(text.splitlines()[-60:]))
    if st == "failed":
        print(f"::error title=Kaggle kernel failed::{raw}")
        return 1
    ev = a.out / "eval.md"
    if ev.exists():
        print(ev.read_text())
        print("COMPARE " + json.dumps(json.loads((a.out / "eval.json").read_text())))
    if not list(a.out.glob("*.onnx")):
        print("::error title=No model::the kernel finished without an ONNX file")
        return 1
    return 0


def main(argv: list[str] | None = None) -> int:
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    sub = ap.add_subparsers(dest="cmd", required=True)
    p = sub.add_parser("push")
    p.add_argument("--student", choices=["nano", "small"], default="nano")
    p.add_argument("--resolution", type=int, default=384)
    p.add_argument("--epochs", type=int, default=30)
    p.add_argument("--teacher", default="large")
    p.add_argument("--max-frames", type=int, default=6000)
    p.add_argument("--max-videos", type=int, default=40)
    p.add_argument("--sources", default="roboflow,commons,dvids")
    p.add_argument("--thumbs", type=int, default=3)
    p.add_argument("--train-hours", type=float, default=4.0)
    p.add_argument("--no-keys", action="store_true", help="don't put API keys in the private dataset (use Kaggle Secrets)")
    p.add_argument("--run", help="label for this run (default: a timestamp)")
    p.add_argument("--commit", help="commit recorded in the model card (default: git HEAD)")
    sub.add_parser("status")
    c = sub.add_parser("collect")
    c.add_argument("--out", type=Path, default=Path("kaggle-out"))
    c.add_argument("--wait-min", type=float, default=0)
    a = ap.parse_args(argv)
    if a.cmd == "collect":
        a.out.mkdir(parents=True, exist_ok=True)
    return {"push": push, "status": status, "collect": collect}[a.cmd](a)


if __name__ == "__main__":
    raise SystemExit(main())
