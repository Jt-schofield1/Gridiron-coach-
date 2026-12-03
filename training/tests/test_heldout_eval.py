"""heldout_eval: the Python port of eval.mjs's browser path (pure logic, no onnxruntime, no network)."""
import json

import numpy as np
from PIL import Image

from training import heldout_eval as E


def box(x, y, w, h, score=1.0, cls="player"):
    return {"x": x, "y": y, "w": w, "h": h, "score": score, "cls": cls}


def test_to_tensor_same_size_is_plain_normalisation():
    img = np.full((4, 4, 3), 255, np.uint8)
    t = E.to_tensor(img, 4)
    assert t.shape == (1, 3, 4, 4) and t.dtype == np.float32
    assert np.allclose(t[0, 0], (1 - 0.485) / 0.229)


def test_decode_thresholds_maps_and_nms():
    boxes = np.array([[0.5, 0.5, 0.2, 0.2], [0.5, 0.5, 0.2, 0.2], [0.1, 0.1, 0.1, 0.1]], np.float32)
    logits = np.full((3, 91), -10.0, np.float32)
    logits[0, 1] = 3  # person, kept
    logits[1, 1] = 2  # same box, lower score: NMS drops it
    logits[2, 37] = 3  # ball
    d = E.decode_detr(boxes, logits, E.COCO91, 100, 50)
    assert [x["cls"] for x in d] == ["player", "ball"]
    assert abs(d[0]["x"] - 40) < 1e-6 and abs(d[0]["w"] - 20) < 1e-6 and abs(d[0]["h"] - 10) < 1e-6


def test_match_and_ap():
    gt = [box(0, 0, 10, 10), box(20, 0, 10, 10)]
    preds = [box(0, 0, 10, 10, 0.9), box(50, 50, 10, 10, 0.8), box(20, 0, 10, 10, 0.3)]
    m = E.match(preds, gt, [])
    assert [x["tp"] for x in m] == [True, False, True]
    s = E.summarise([m], 2)
    assert s["at"][0.35] == {"recall": 0.5, "precision": 0.5, "tp": 1, "fp": 1, "fn": 1}
    # PR points (0.5, 1), (0.5, .5), (1, 2/3): AP = 0.5*1 + 0.5*2/3
    assert abs(s["ap50"] - (0.5 + 0.5 * 2 / 3)) < 1e-9


def test_ignore_regions_drop_unmatched_predictions():
    m = E.match([box(100, 100, 10, 10, 0.9)], [], [box(90, 90, 40, 40)])
    assert m == []


def test_load_set_skips_ball_and_root_and_reads_crowd_as_ignore(tmp_path):
    Image.new("RGB", (640, 640), (0, 120, 0)).save(tmp_path / "a.jpg")
    coco = {"images": [{"id": 1, "file_name": "a.jpg", "width": 640, "height": 640}],
            "categories": [{"id": 0, "name": "players", "supercategory": "none"}, {"id": 1, "name": "player", "supercategory": "players"},
                           {"id": 2, "name": "football", "supercategory": "players"}],
            "annotations": [{"id": 1, "image_id": 1, "category_id": 1, "bbox": [10, 10, 20, 40]},
                            {"id": 2, "image_id": 1, "category_id": 2, "bbox": [5, 5, 3, 3]},
                            {"id": 3, "image_id": 1, "category_id": 1, "bbox": [0, 0, 640, 100], "iscrowd": 1}]}
    (tmp_path / "c.json").write_text(json.dumps(coco))
    [im] = E.load_set(tmp_path / "c.json")
    assert len(im["gt"]) == 1 and len(im["ignore"]) == 1 and im["rgb"].shape == (640, 640, 3)
    assert E.size_of(im["gt"][0], im["scale"]) == "small"


def test_baseline_tiers_come_from_models_ts():
    t = E.baseline_tier(E.STUDENT_TIER["nano"])
    assert t["inputSize"] == 384 and t["url"].startswith("https://huggingface.co/") and t["bytes"] > 0


def test_variants_are_scored_with_the_same_images_and_classmap(tmp_path, monkeypatch):
    calls = []

    def fake_eval(path, images, size, cmap, label):
        calls.append((str(path), size, cmap, label))
        return {"model": label, "inputSize": size, "images": 1, "people": 2, "ap50": 0.8, "ms": 1.0,
                "app": {"recall": 0.5, "precision": 0.5}, "recallBySize": {"small": {"recall": 0.5}}}

    monkeypatch.setattr(E, "load_set", lambda coco, limit: [{}])
    monkeypatch.setattr(E, "fetch_baseline", lambda t, cache: tmp_path / "base.onnx")
    monkeypatch.setattr(E, "evaluate", fake_eval)
    for f in ("fine.onnx", "fine-w8.onnx"):
        (tmp_path / f).write_bytes(b"x" * 10)
    (tmp_path / "model-card.json").write_text(json.dumps({"inputSize": 384}))
    (tmp_path / "classmap.json").write_text(json.dumps({"0": "player"}))
    assert E.main(["--coco", "c.json", "--model", str(tmp_path / "fine.onnx"), "--classmap", str(tmp_path / "classmap.json"),
                   "--out", str(tmp_path / "eval.json"), "--variant", f"w8={tmp_path / 'fine-w8.onnx'}"]) == 0
    assert [c[2] for c in calls] == [None, {0: "player"}, {0: "player"}]
    assert calls[2][0].endswith("fine-w8.onnx") and calls[2][1] == 384
    res = json.loads((tmp_path / "eval.json").read_text())
    assert res["variants"]["w8"]["bytes"] == 10
    assert "w8" in (tmp_path / "eval.md").read_text()
