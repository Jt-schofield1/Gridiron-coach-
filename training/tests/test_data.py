"""COCO writing, class mapping, splits, augmentation geometry, frames."""
import json

import numpy as np
import pytest
from PIL import Image

from training import augment as A
from training import coco as C
from training import frames as F


# ---------------------------------------------------------------- COCO
def test_target_class_mapping():
    for n in ("player", "QB", "Lineman", "offense", "defense", "referee", "Official", "whitehat", "23"):
        assert C.target_class(n) == "player", n
    for n in ("ball", "football", "players", "helmet", "Coach", "crowd", "yard-line"):
        assert C.target_class(n) is None, n
    assert C.target_class("anything", supercategory="none") is None


def test_coco_add_box_clips_and_drops_slivers():
    c = C.Coco()
    i = c.add_image("a.jpg", 100, 50)
    assert c.add_box(i, [-10, -10, 30, 30]) == 0
    assert c.annotations[0]["bbox"] == [0, 0, 20, 20]
    assert c.add_box(i, [99.5, 10, 10, 10]) is None  # < 1 px left inside
    assert c.add_box(i, [200, 10, 10, 10]) is None
    assert C.validate(c.to_dict()) == []


def test_coco_roboflow_layout_categories(tmp_path):
    c = C.Coco()
    c.add_image("a.jpg", 10, 10)
    c.write(tmp_path / "train" / "_annotations.coco.json")
    d = json.loads((tmp_path / "train" / "_annotations.coco.json").read_text())
    assert d["categories"][0] == {"id": 0, "name": "players", "supercategory": "none"}
    assert d["categories"][1]["name"] == "player" and d["categories"][1]["id"] == C.PLAYER_ID


def test_validate_catches_problems():
    d = {"images": [{"id": 0, "file_name": "a"}, {"id": 0, "file_name": "a"}], "categories": [{"id": 1}],
         "annotations": [{"id": 0, "image_id": 5, "category_id": 9, "bbox": [0, 0, 0, 3]}]}
    p = C.validate(d)
    assert any("duplicate image ids" in x for x in p) and any("missing image" in x for x in p)
    assert any("unknown category" in x for x in p) and any("empty box" in x for x in p)


def test_merge_into_remaps_classes(tmp_path):
    src_dir = tmp_path / "src"
    src_dir.mkdir()
    Image.new("RGB", (64, 48)).save(src_dir / "x.jpg")
    Image.new("RGB", (64, 48)).save(src_dir / "y.jpg")
    src = {"categories": [{"id": 0, "name": "football-players", "supercategory": "none"}, {"id": 1, "name": "ball", "supercategory": "x"},
                          {"id": 2, "name": "referee", "supercategory": "x"}, {"id": 3, "name": "QB", "supercategory": "x"}],
           "images": [{"id": 7, "file_name": "x.jpg", "width": 64, "height": 48}, {"id": 8, "file_name": "y.jpg", "width": 64, "height": 48}],
           "annotations": [{"id": 1, "image_id": 7, "category_id": 1, "bbox": [1, 1, 3, 3]},
                           {"id": 2, "image_id": 7, "category_id": 2, "bbox": [5, 5, 10, 20]},
                           {"id": 3, "image_id": 7, "category_id": 3, "bbox": [20, 5, 10, 20]},
                           {"id": 4, "image_id": 7, "category_id": 0, "bbox": [0, 0, 64, 48]}]}
    dst = C.Coco()
    n_img, n_box = C.merge_into(dst, tmp_path / "out", src, src_dir, "ws__proj", keep={"x.jpg"})
    assert (n_img, n_box) == (1, 2)
    assert {a["category_id"] for a in dst.annotations} == {C.PLAYER_ID}
    assert (tmp_path / "out" / "ws__proj__x.jpg").exists() and not (tmp_path / "out" / "ws__proj__y.jpg").exists()


def test_game_key_groups_photos_of_one_game():
    a = C.game_key("2023 Army-Navy Game (Flickr 53393656775).jpg")
    b = C.game_key("2023 Army-Navy Game (Flickr 53393999999).jpg")
    assert a == b == "2023 army-navy game"
    v1 = C.game_key("Quantico High School Football Championship Game 161118-M-GK190-004.jpg")
    v2 = C.game_key("Quantico High School Football Championship Game 161118-M-GK190-017.jpg")
    assert v1 == v2 and "quantico" in v1
    assert C.game_key("Navy vs Air Force 2019.webm") != a


def test_split_groups_deterministic_and_keeps_games_together():
    games = [f"game {i}" for i in range(40)]
    s1 = C.split_groups(games)
    assert s1 == C.split_groups(list(reversed(games)))
    assert set(s1.values()) == {"train", "valid"}
    assert 1 <= sum(v == "valid" for v in s1.values()) <= 15
    two = C.split_groups(["a", "b"])
    assert sorted(two.values()) == ["train", "valid"]
    assert C.split_groups(["only"]) == {"only": "train"}


# ---------------------------------------------------------------- augmentation geometry
def test_transform_boxes_flip_scale_offset():
    b = A.transform_boxes(np.array([[10, 20, 30, 40]]), 0.5, 0.5, 100, 200, flip_w=200)
    # flip: x = 200 - 10 - 30 = 160; scale -> 80, 10, 15, 20; offset -> 180, 210
    assert b.tolist() == [[180, 210, 15, 20]]


def _player_image(w=400, h=300):
    img = np.zeros((h, w, 3), np.uint8)
    img[:] = (60, 120, 50)
    img[100:220, 150:190] = (255, 0, 0)  # one red "player"
    return img, np.array([[150, 100, 40, 120]], float)


def test_mosaic_boxes_land_on_pasted_pixels():
    rng = np.random.default_rng(3)
    items = [_player_image() for _ in range(4)]
    canvas, boxes = A.zoom_out_mosaic(items, (1280, 720), rng, p_blur=0.0, brightness=0.0, min_side=1)
    assert canvas.shape == (720, 1280, 3)
    assert len(boxes) == 4
    for x, y, w, h in boxes:
        assert 0 <= x and 0 <= y and x + w <= 1280 and y + h <= 720
        patch = canvas[int(y + h * 0.25):int(y + h * 0.75), int(x + w * 0.25):int(x + w * 0.75)]
        assert patch[..., 0].mean() > 180 and patch[..., 1].mean() < 80, "box is not on the red player"


def test_mosaic_scale_range_and_min_side():
    rng = np.random.default_rng(0)
    img, b = _player_image()
    for _ in range(10):
        canvas, boxes = A.zoom_out_mosaic([(img, b), (img, b)], (1280, 720), rng, p_blur=0, min_side=0)
        for bx in boxes:
            s = bx[3] / 120
            assert 0.09 <= s <= 0.51
    # a 4 px box shrinks below min_side and is dropped
    tiny = np.array([[10, 10, 4, 4]], float)
    _, boxes = A.zoom_out_mosaic([(img, tiny)], (1280, 720), np.random.default_rng(1), min_side=3)
    assert len(boxes) == 0


def test_motion_blur_preserves_shape_and_mean():
    img = np.random.default_rng(0).integers(0, 255, (20, 30, 3)).astype(np.uint8)
    out = A.motion_blur(img, 5)
    assert out.shape == img.shape
    assert abs(out.mean() - img.mean()) < 3


def test_augment_split_appends_valid_coco(tmp_path):
    d = tmp_path / "train"
    d.mkdir()
    c = C.Coco()
    for k in range(3):
        img, b = _player_image()
        Image.fromarray(img).save(d / f"i{k}.jpg")
        iid = c.add_image(f"i{k}.jpg", 400, 300)
        c.add_box(iid, b[0])
    c.write(d / "_annotations.coco.json")
    n = A.augment_split(d, per_image=1.0, size=(640, 360))
    data = C.load(d / "_annotations.coco.json")
    assert n == 3 and len(data["images"]) == 6
    assert C.validate(data) == []
    assert all((d / im["file_name"]).exists() for im in data["images"])


# ---------------------------------------------------------------- frames
def test_split_segments_at_cuts():
    a, b = 0x0F0F0F0F0F0F0F0F, 0xF0F0F0F0F0F0F0F0  # 64 bits apart
    hashes = [a, a, a ^ 1, b, b, b ^ 3]
    assert F.split_segments(hashes) == [(0, 3), (3, 6)]
    assert F.split_segments([]) == []


def test_train_indices_two_fps_per_shot():
    assert F.train_indices(12) == [0, 5, 10]
    assert F.train_indices(12, segments=[(0, 3), (3, 12)]) == [0, 3, 8]


def test_extract_with_ffmpeg(tmp_path):
    import shutil
    import subprocess

    if not shutil.which("ffmpeg"):
        pytest.skip("ffmpeg not installed")
    v = tmp_path / "v.mp4"
    subprocess.run(["ffmpeg", "-loglevel", "error", "-f", "lavfi", "-i", "testsrc=size=320x240:rate=30:duration=1", str(v)], check=True)
    frames = F.extract(v, tmp_path / "f", fps=10)
    assert 9 <= len(frames) <= 11
