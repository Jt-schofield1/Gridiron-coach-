"""roboflow_ccby.main: sets we train on are downloaded before review-only thumbnail sets (rate limits)."""
from training import licences
from training.sources import roboflow_ccby as R


def test_training_sets_download_before_review_samples(tmp_path, monkeypatch):
    monkeypatch.setenv("ROBOFLOW_API_KEY", "k")
    monkeypatch.setattr(R.time, "sleep", lambda s: None)
    monkeypatch.setattr(R, "project_meta", lambda p, k: {"license": "CC BY 4.0", "images": 1, "classes": {}, "name": p, "type": "object-detection",
                                                         "versions": [1]})

    def vet(project, meta):
        ok = project.startswith("ok/")
        return licences.Decision("roboflow", project, ok, "cc-by-4.0", used_for="train" if ok else "pending-review")

    monkeypatch.setattr(R.licences, "vet_roboflow", vet)
    order = []

    def download(project, version, key, dest):
        order.append(project)
        if project == "review/b":
            raise RuntimeError("HTTP Error 429: Too Many Requests")
        (dest / "train").mkdir(parents=True)
        return dest

    monkeypatch.setattr(R, "download_coco", download)
    monkeypatch.setattr(R, "thumbs", lambda d, n: [])
    R.main(["--out", str(tmp_path / "out"), "--projects", "review/a,ok/1,review/b,ok/2", "--thumbs", "1"])
    assert order == ["ok/1", "ok/2", "review/a", "review/b"]
