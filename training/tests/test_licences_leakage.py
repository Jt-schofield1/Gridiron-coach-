"""Licence filtering, manifest/attribution, pHash dedup and the held-out leakage check."""
import json

import numpy as np
import pytest
from PIL import Image

from training import assemble, leakage
from training import coco as C
from training import licences as L
from training.tests.conftest import textured


# ---------------------------------------------------------------- licences
@pytest.mark.parametrize("text,want", [
    ("CC BY 4.0", "cc-by-4.0"), ("cc-by-4.0", "cc-by-4.0"), ("Creative Commons Attribution 4.0", "cc-by-4.0"),
    ("Public Domain", "public-domain"), ("CC0 1.0", "public-domain"),
    ("CC BY-NC 4.0", None), ("CC BY-SA 4.0", None), ("CC BY-ND 4.0", None), ("MIT", None), ("", None), (None, None),
    ("Private", None), ("BY-NC-SA 4.0", None),
])
def test_classify_licence(text, want):
    assert L.classify_licence(text) == want


def test_red_flags():
    assert L.red_flags("NFL All-22 player detection")
    assert L.red_flags("clips from youtube highlights")
    assert L.red_flags("Hudl film")
    assert L.red_flags("Premier League goalkeeper")
    assert not L.red_flags("high school football players, sideline camera")
    assert not L.red_flags("trained a neural network on football players")


def _meta(**kw):
    return {"license": "CC BY 4.0", "name": "Football Players", "annotation": "players", "type": "object-detection", "images": 500,
            "classes": {"player": 900}, **kw}


def test_vet_roboflow_clean_set_waits_for_review_then_accepts(monkeypatch):
    d = L.vet_roboflow("someone/football-players-abc", _meta())
    assert not d.accepted and d.used_for == "pending-review"
    monkeypatch.setitem(L.MANUAL, "someone/football-players-abc", (True, "sideline film, no broadcast marks"))
    d = L.vet_roboflow("someone/football-players-abc", _meta())
    assert d.accepted and d.licence == "cc-by-4.0" and d.used_for == "train"
    monkeypatch.setitem(L.MANUAL, "someone/football-players-abc", (False, "broadcast graphics"))
    assert not L.vet_roboflow("someone/football-players-abc", _meta()).accepted


def test_vet_roboflow_relevance():
    assert "README" in " ".join(L.vet_roboflow("a/b", _meta(classes={"Roboflow is an end-to-end computer vision platform that helps you": 5})).reasons)
    assert any("off-topic" in r for r in L.vet_roboflow("a/high-x", _meta(name="high", classes={"high-beam": 9})).reasons)
    assert any("people are" in r for r in L.vet_roboflow("a/american-football", _meta(classes={"ball": 90, "player": 10})).reasons)


def test_vet_roboflow_refusals():
    assert not L.vet_roboflow("a/b", _meta(license="CC BY-NC 4.0")).accepted
    assert not L.vet_roboflow("a/nfl-players", _meta()).accepted
    assert not L.vet_roboflow("a/b", _meta(annotation="frames from broadcast TV")).accepted
    assert not L.vet_roboflow("a/b", _meta(type="classification")).accepted
    held = L.vet_roboflow("fh-technikum-wien-m15r2/american-football-player-detection", _meta())
    assert not held.accepted and held.used_for == "heldout-eval"


def _ext(short="Public domain", template="pd-usgov-military-navy", credit="U.S. Navy photo by MC2 Jane Doe", artist="MC2 Jane Doe", cats=""):
    return {"LicenseShortName": {"value": short}, "License": {"value": template}, "Credit": {"value": credit},
            "Artist": {"value": f"<a href='x'>{artist}</a>"}, "Categories": {"value": cats}, "ImageDescription": {"value": "Navy vs Army"}}


def test_vet_commons():
    assert L.vet_commons("Navy football 01.jpg", _ext()).accepted
    assert L.vet_commons("x.jpg", _ext(template="pd-self", cats="PD-USGov-Military-Army|Football")).accepted
    assert not L.vet_commons("x.jpg", _ext(short="CC BY-SA 4.0", template="cc-by-sa-4.0")).accepted
    assert not L.vet_commons("x.jpg", _ext(template="pd-old")).accepted  # PD but not a US-government work
    assert not L.vet_commons("x.jpg", _ext(credit="Photo courtesy of Navy Athletics")).accepted
    assert not L.vet_commons("x.jpg", _ext(credit="ESPN")).accepted
    held = L.vet_commons("t.jpg", _ext(), heldout_titles={"t.jpg"})
    assert not held.accepted and held.used_for == "heldout-eval"


def test_vet_dvids():
    assert L.vet_dvids({"id": "image:1", "title": "Army vs Navy", "credit": "Sgt. John Doe"}).accepted
    assert not L.vet_dvids({"id": "image:2", "title": "Game", "credit": "Courtesy photo"}).accepted


def test_manifest_and_attribution(tmp_path, monkeypatch):
    monkeypatch.setitem(L.MANUAL, "ws/clean-set", (True, "reviewed"))
    ds = [L.vet_roboflow("ws/clean-set", _meta(name="Clean Set")), L.vet_roboflow("ws/nfl-set", _meta()),
          L.vet_commons("Navy football 01.jpg", _ext())]
    ds[0].images = 321
    L.write_manifest(ds, tmp_path / "m.json")
    m = json.loads((tmp_path / "m.json").read_text())
    assert m["accepted"] == 2 and m["refused"] == 1
    assert all(d["reasons"] for d in m["decisions"])
    back = L.merge_manifests([tmp_path / "m.json", tmp_path / "missing.json"])
    assert [d.id for d in back] == [d.id for d in ds]
    text = L.attribution_markdown(back)
    assert '"Clean Set" by ws (https://universe.roboflow.com/ws/clean-set), 321 images' in text
    assert L.CC_BY_4_URL in text
    assert "nfl-set" not in text
    assert "commons: 1 files" in text


# ---------------------------------------------------------------- pHash + leakage
def test_phash_survives_reencode_and_resize(tmp_path):
    img = textured(1)
    Image.fromarray(img).save(tmp_path / "a.png")
    Image.fromarray(img).resize((200, 150)).save(tmp_path / "b.jpg", quality=60)
    Image.fromarray(textured(2)).save(tmp_path / "c.png")
    a, b, c = (leakage.phash_file(tmp_path / n) for n in ("a.png", "b.jpg", "c.png"))
    assert leakage.hamming(a, b) <= leakage.DUP_DISTANCE
    assert leakage.hamming(a, c) > leakage.LEAK_DISTANCE


def test_min_distances_and_find_leaks():
    held = {"h1": 0x0, "h2": 0xFFFF}
    cand = {"same": 0x0, "near": 0b111, "far": 0xFFFFFFFF00000000}
    d = leakage.min_distances(cand.values(), held.values())
    assert d.tolist() == [0, 3, 32]
    assert leakage.find_leaks(cand, held) == {"same": 0, "near": 3}
    assert leakage.min_distances([1], []).tolist() == [64]


def test_dedupe_keeps_first():
    assert leakage.dedupe({"a": 0, "b": 1, "c": 0xFFFF, "d": 0xFFFE}) == ["a", "c"]


def _split(root, name, imgs):
    d = root / name / "train"
    d.mkdir(parents=True)
    c = C.Coco()
    for k, img in enumerate(imgs):
        Image.fromarray(img).save(d / f"{k}.jpg")
        c.add_image(f"{k}.jpg", img.shape[1], img.shape[0])
        c.add_box(k, [10, 10, 20, 40])
    c.write(d / "_annotations.coco.json")
    return root / name


def test_assemble_refuses_heldout_leak(tmp_path):
    eval_img = textured(7)
    held = {"eval.jpg": leakage.phash_array(eval_img)}
    part = _split(tmp_path, "part", [textured(1), textured(2), np.asarray(Image.fromarray(eval_img).resize((300, 220)))])
    with pytest.raises(SystemExit, match="held-out"):
        assemble.assemble([part], tmp_path / "ds", held)


def test_assemble_refuses_empty_build(tmp_path):
    (tmp_path / "empty" / "train").mkdir(parents=True)
    C.Coco().write(tmp_path / "empty" / "train" / "_annotations.coco.json")
    with pytest.raises(SystemExit, match="no training images"):
        assemble.assemble([tmp_path / "empty"], tmp_path / "ds", {})


def test_assemble_clean_build(tmp_path):
    held = {"eval.jpg": leakage.phash_array(textured(7))}
    part = _split(tmp_path, "part", [textured(k) for k in range(1, 6)])
    stats = assemble.assemble([part], tmp_path / "ds", held)
    assert stats["heldout_leaks"] == 0 and stats["train_images"] == 5
    assert stats["valid_images"] == 2  # borrowed for a tiny build
    assert (tmp_path / "ds" / "test" / "_annotations.coco.json").exists()
