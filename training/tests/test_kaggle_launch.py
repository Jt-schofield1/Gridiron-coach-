"""training/kaggle/launch.py: dataset contents and status parsing (no Kaggle CLI, no network)."""
import importlib.util
import json
import subprocess
import tarfile
from pathlib import Path

spec = importlib.util.spec_from_file_location("launch", Path(__file__).resolve().parents[1] / "kaggle" / "launch.py")
L = importlib.util.module_from_spec(spec)
spec.loader.exec_module(L)


def test_dataset_has_code_params_and_keys_only_when_asked(tmp_path, monkeypatch):
    monkeypatch.setenv("ROBOFLOW_API_KEY", "k")
    monkeypatch.delenv("DVIDS_API_KEY", raising=False)
    L.build_dataset(tmp_path, {"student": "nano"}, True, "someone")
    names = tarfile.open(tmp_path / "code.tar.gz").getnames()
    assert "training/kaggle/kernel.py" in names and "training/fetch.py" in names
    assert "scripts/detector/commons-pd.json" in names and "src/film/ai/models.ts" in names
    assert not any("/tests" in n or "__pycache__" in n for n in names)
    assert json.loads((tmp_path / "keys.json").read_text()) == {"ROBOFLOW_API_KEY": "k"}
    assert json.loads((tmp_path / "dataset-metadata.json").read_text())["id"] == "someone/gridiron-detector-data"
    d2 = tmp_path / "nokeys"
    d2.mkdir()
    L.build_dataset(d2, {}, False, "someone")
    assert not (d2 / "keys.json").exists()


def test_state_parsing(monkeypatch):
    monkeypatch.setenv("KAGGLE_USERNAME", "someone")
    def fake(text, code=0):
        return lambda *a, **k: subprocess.CompletedProcess(a, code, text, "")
    for text, want in [('someone/x has status "KernelWorkerStatus.COMPLETE"', "complete"),
                       ('someone/x has status "complete"', "complete"),
                       ('someone/x has status "KernelWorkerStatus.RUNNING"', "running"),
                       ('someone/x has status "queued"', "running"),
                       ('someone/x has status "KernelWorkerStatus.ERROR"', "failed"),
                       ('someone/x has status "cancelAcknowledged"', "failed")]:
        monkeypatch.setattr(L, "kaggle", fake(text))
        assert L.state()[0] == want, text
