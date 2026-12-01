"""The pseudo-label driver end to end with a fake teacher and tracker (no model weights)."""
import numpy as np
from PIL import Image

from training import coco as C
from training import pseudolabel as P
from training.tests.test_pseudolabel import _FakeTracker


def test_windows_respect_budget_and_training_frames():
    assert P.windows([(0, 700)], {0, 350}, budget=10_000, max_window=300) == [(0, 300), (300, 600)]
    assert P.windows([(0, 700)], {0}, budget=12) == [(0, 12)]
    assert P.windows([(0, 5), (5, 50)], {20}, budget=100) == [(5, 50)]


def test_run_writes_coco_split_by_game(tmp_path, field_frame):
    clip = tmp_path / "frames" / "c"
    clip.mkdir(parents=True)
    for i in range(12):
        Image.fromarray(field_frame).save(clip / f"{i:06d}.jpg")
    Image.fromarray(field_frame).save(tmp_path / "still.jpg")
    fj = {"clips": [{"id": "clip0000", "game": "game a", "title": "a", "fps": 10, "frames": [f"frames/c/{i:06d}.jpg" for i in range(12)],
                     "segments": [[0, 12]], "train": [0, 5, 10]}],
          "stills": [{"path": "still.jpg", "game": "game b", "title": "b"}]}

    def teacher(img):  # the on-field player at 0.9, a fan in the stands at 0.9, a 0.3 player
        return np.array([[300, 200, 320, 280], [100, 20, 120, 80], [450, 250, 470, 300]], float), np.array([0.9, 0.9, 0.3])

    stats = P.run(fj, tmp_path, tmp_path / "out", teacher, tracker_factory=_FakeTracker)
    assert stats["images"] == 4 and stats["frames_run"] == 12
    assert stats["off_field"] == 4  # the fan, every frame
    splits = {s: C.load(tmp_path / "out" / s / "_annotations.coco.json") for s in ("train", "valid")}
    assert sum(len(d["images"]) for d in splits.values()) == 4
    games = {s: {im["game"] for im in d["images"]} for s, d in splits.items()}
    assert not (games["train"] & games["valid"])  # a game never spans splits
    for d in splits.values():
        assert C.validate(d) == []
        for im in d["images"]:
            n = sum(a["image_id"] == im["id"] for a in d["annotations"])
            # video: the 0.3 box has a 12-frame track -> confirmed (2 boxes); photo: 0.3 is uncertain (1 box)
            assert n == (1 if im["file_name"].startswith("still") else 2)
