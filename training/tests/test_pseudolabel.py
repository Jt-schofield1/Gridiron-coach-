import numpy as np
import pytest

from training import pseudolabel as P
from training.pseudolabel import Det


# ---------------------------------------------------------------- field mask
def test_green_mask_grass_vs_stands(field_frame):
    m = P.green_mask(field_frame)
    assert m[300, 100] and m[150, 10]
    assert not m[40, 100]  # grey stands
    assert not m[210, 310]  # white jersey


def test_field_region_keeps_player_on_grass_and_rejects_stands(field_frame):
    region = P.field_region(field_frame)
    player = (300, 200, 320, 280)
    fan = (100, 20, 120, 80)
    assert P.bottom_on_field(region, player) >= P.FIELD_MIN_BOTTOM
    assert P.bottom_on_field(region, fan) < P.FIELD_MIN_BOTTOM
    keep = P.field_keep(np.array([player, fan], float), region)
    assert keep.tolist() == [True, False]


def test_box_on_sideline_edge_uses_bottom_half(field_frame):
    region = P.field_region(field_frame)
    # head in the stands, feet on the grass: bottom half is what counts
    assert P.bottom_on_field(region, (200, 60, 220, 140)) >= P.FIELD_MIN_BOTTOM


def test_field_keep_empty():
    assert P.field_keep(np.zeros((0, 4)), np.ones((10, 10), bool)).shape == (0,)


def test_box_outside_frame_is_off_field(field_frame):
    region = P.field_region(field_frame)
    assert P.bottom_on_field(region, (700, 400, 720, 450)) == 0.0


# ---------------------------------------------------------------- tiles, flip, WBF
def test_tile_grid_covers_frame_with_quarter_overlap():
    tiles = P.tile_grid(1280, 720, 3, 2, 0.25)
    assert len(tiles) == 6
    xs = sorted({(t[0], t[2]) for t in tiles})
    assert xs[0][0] == 0 and xs[-1][1] == 1280
    tw = xs[0][1] - xs[0][0]
    overlap = xs[0][1] - xs[1][0]
    assert abs(overlap / tw - 0.25) < 0.01
    ys = sorted({(t[1], t[3]) for t in tiles})
    assert ys[0][0] == 0 and ys[-1][1] == 720


def test_teacher_passes_full_flip_and_tiles():
    ps = P.teacher_passes(1280, 720)
    assert len(ps) == 8
    assert ps[0] == P.Pass((0, 0, 1280, 720)) and ps[1].flip
    assert len(P.teacher_passes(1280, 720, flip_tiles=True)) == 14


def test_to_frame_unflips_and_offsets():
    p = P.Pass((100, 50, 300, 250), flip=True)  # 200 wide crop, mirrored
    b = P.to_frame(np.array([[10.0, 0, 30, 20]]), p)
    # x 10..30 in the mirrored crop is 170..190 in the crop, +100 offset
    assert b.tolist() == [[270, 50, 290, 70]]


def test_cut_by_tile_edge_only_interior_edges():
    p = P.Pass((0, 0, 500, 400))
    boxes = np.array([[0, 10, 20, 50], [480, 10, 499, 50], [100, 100, 150, 200]], float)
    cut = P.cut_by_tile_edge(boxes, p, 1000, 400)
    assert cut.tolist() == [False, True, False]  # left edge is the frame edge, right edge is interior


def test_fuse_merges_agreeing_passes_and_rescales_by_coverage():
    passes = P.teacher_passes(1280, 720)
    box = np.array([[600.0, 300, 640, 380]])
    per = [(np.zeros((0, 4)), np.zeros(0)) for _ in passes]
    cover = int(P.coverage(box, passes, 1280, 720)[0])
    seen = 0
    for i, p in enumerate(passes):
        if P.coverage(box, [p], 1280, 720)[0]:
            per[i] = (box + np.random.default_rng(i).normal(0, 1, (1, 4)), np.array([0.6]))
            seen += 1
    assert seen == cover >= 3  # full, flip and at least one whole tile
    fb, fs = P.fuse(per, passes, 1280, 720)
    assert len(fb) == 1
    assert np.allclose(fb[0], box[0], atol=3)
    # every pass that could see it found it at 0.6 -> consensus score 0.6, not 0.6 * cover / 8
    assert fs[0] == pytest.approx(0.6, abs=0.02)


def test_fuse_missed_by_some_passes_lowers_score():
    passes = P.teacher_passes(1280, 720)
    box = np.array([[600.0, 300, 640, 380]])
    per = [(np.zeros((0, 4)), np.zeros(0)) for _ in passes]
    per[0] = (box, np.array([0.8]))  # only the full-frame pass saw it
    fb, fs = P.fuse(per, passes, 1280, 720)
    cover = P.coverage(box, passes, 1280, 720)[0]
    assert fs[0] == pytest.approx(0.8 / cover, abs=0.02)


def test_fuse_nothing():
    passes = P.teacher_passes(640, 360)
    fb, fs = P.fuse([(np.zeros((0, 4)), np.zeros(0))] * len(passes), passes, 640, 360)
    assert fb.shape == (0, 4) and fs.shape == (0,)


# ---------------------------------------------------------------- tracks
def _box(x):
    return np.array([x, 100, x + 20, 160], float)


def test_confirm_score_rules():
    n = 10
    long_low = [[Det(_box(10 + i), 0.3, track=1)] for i in range(n)]  # 10 frames at 10 fps: confirmed
    kept, unsure = P.confirm(long_low, fps=10)
    assert all(len(k) == 1 for k in kept) and not any(unsure)

    short_low = [[Det(_box(10), 0.3, track=2)]] * 5 + [[]] * 5
    kept, unsure = P.confirm(short_low, fps=10)
    assert sum(len(k) for k in kept) == 0 and sum(len(u) for u in unsure) == 5

    frames = [[Det(_box(10), 0.9, track=-1), Det(_box(50), 0.1, track=3), Det(_box(90), 0.35, track=-1)]]
    kept, unsure = P.confirm(frames)
    assert [d.score for d in kept[0]] == [0.9]  # high kept even untracked
    assert [d.score for d in unsure[0]] == [0.35]  # low + untracked = uncertain
    # 0.1 is dropped outright


def test_min_track_frames_scales_with_fps():
    assert P.min_track_frames(10) == 8
    assert P.min_track_frames(30) == 24
    assert P.min_track_frames(2) == 2


def test_confirm_interpolates_short_gaps_only():
    frames = [[] for _ in range(12)]
    for i in (0, 1, 2, 6, 7, 11):  # gap of 3 (3,4,5) and gap of 3 (8,9,10)
        frames[i] = [Det(_box(10 + 10 * i), 0.8, track=7)]
    kept, _ = P.confirm(frames)
    for i in (3, 4, 5, 8, 9, 10):
        assert len(kept[i]) == 1 and kept[i][0].interpolated
    assert np.allclose(kept[4][0].box, _box(50))

    frames = [[] for _ in range(6)]
    frames[0] = [Det(_box(0), 0.8, track=1)]
    frames[5] = [Det(_box(50), 0.8, track=1)]  # gap of 4: not filled
    kept, _ = P.confirm(frames)
    assert all(not kept[i] for i in range(1, 5))


def test_interpolation_replaces_uncertain_duplicate():
    frames = [[Det(_box(0), 0.8, 1)], [Det(_box(10), 0.25, 9)], [Det(_box(20), 0.8, 1)]]
    kept, unsure = P.confirm(frames)
    assert len(kept[1]) == 1 and kept[1][0].interpolated
    assert not unsure[1]


class _FakeTracker:
    """Assigns ids by nearest previous box (stand-in for ByteTrack in unit tests)."""

    def __init__(self, fps):
        self.prev = []
        self.next_id = 0

    def update(self, d):
        ids = []
        for b in d.xyxy:
            best = next((t for t, pb in self.prev if P.iou(pb, b) > 0.3), None)
            if best is None:
                best = self.next_id
                self.next_id += 1
            ids.append(best)
        self.prev = list(zip(ids, d.xyxy))
        d.tracker_id = np.array(ids, int)
        return d


def test_track_shot_assigns_ids_back_to_inputs():
    pytest.importorskip("supervision")
    dets = [(np.array([_box(10 + i), _box(300)]), np.array([0.9, 0.3])) for i in range(4)] + [(np.zeros((0, 4)), np.zeros(0))]
    out = P.track_shot(dets, 10, tracker_factory=_FakeTracker)
    assert len(out) == 5 and out[4] == []
    assert len({f[0].track for f in out[:4]}) == 1
    assert out[0][1].score == pytest.approx(0.3)


def test_real_bytetrack_confirms_a_steady_low_score_player():
    pytest.importorskip("supervision")
    n = 12
    # a steady 0.35 player for 12 frames is confirmed (first frame included); a 0.25 flicker for 3 frames is not
    dets = [(np.array([_box(10 + 2 * i), _box(300 + i)] + ([_box(500)] if i < 3 else [])),
             np.array([0.8, 0.35] + ([0.25] if i < 3 else []))) for i in range(n)]
    tracked = P.track_shot(dets, 10)
    kept, unsure = P.confirm(tracked, 10)
    assert sum(len(k) for k in kept) == 2 * n
    assert sum(len(u) for u in unsure) == 3


def test_track_backfill_gives_first_frame_its_track():
    dets = [(np.array([_box(10)]), np.array([0.4])), (np.array([_box(11)]), np.array([0.4]))]

    class Late(_FakeTracker):
        def update(self, d):
            d = super().update(d)
            if self.calls == 0:
                d.tracker_id = np.full(len(d), -1)
            self.calls += 1
            return d

        calls = 0

    out = P.track_shot(dets, 10, tracker_factory=Late)
    assert out[0][0].track == out[1][0].track >= 0


# ---------------------------------------------------------------- size sanity + grey fill
def test_size_outliers_by_row_band():
    near = [[x, 600, x + 30, 680] for x in range(0, 400, 50)]  # ~80 px tall near the camera
    far = [[x, 100, x + 10, 125] for x in range(0, 400, 50)]  # ~25 px tall far away
    giant = [[500, 440, 600, 690]]  # 250 px: a merged group box
    speck = [[700, 660, 704, 668]]  # 8 px tall in the near band
    boxes = np.array(near + far + giant + speck, float)
    odd = P.size_outliers(boxes, 720)
    assert not odd[:16].any()  # far players are small but normal for their band
    assert odd[16]  # giant
    assert odd[17]  # speck


def test_size_outliers_needs_three_boxes():
    assert not P.size_outliers(np.array([[0, 0, 10, 100], [0, 0, 10, 5]], float), 720).any()


def test_grey_fill_spares_kept_boxes():
    img = np.full((100, 100, 3), 200, np.uint8)
    out = P.grey_fill(img, [np.array([10, 10, 60, 60])], [np.array([40, 40, 80, 80])])
    assert (out[20, 20] == P.GREY).all()
    assert (out[50, 50] == 200).all()  # overlap with a kept player stays visible
    assert (out[90, 90] == 200).all()
    assert (img == 200).all()  # input untouched


def test_finish_frame_counts(field_frame):
    kept = [Det(np.array([300, 200, 320, 280], float), 0.9), Det(np.array([100, 20, 120, 80], float), 0.9)]
    unsure = [Det(np.array([400, 250, 420, 300], float), 0.3)]
    img, boxes, counts = P.finish_frame(field_frame, kept, unsure)
    assert counts["kept"] == 1 and counts["off_field"] == 1 and counts["grey"] == 1
    assert (img[270, 410] == P.GREY).all()


# ---------------------------------------------------------------- field: close-ups and frames full of players
def closeup_frame():
    """640x360 grass with one big player (wider than field_region's smoothing window) standing on it."""
    img = np.zeros((360, 640, 3), np.uint8)
    img[:] = (60, 120, 50)
    img[60:250, 240:400] = (230, 230, 230)  # jersey
    img[250:330, 240:400] = (200, 30, 30)  # pants
    return img


def test_big_player_on_grass_is_on_the_field():
    img = closeup_frame()
    region = P.field_region(img)
    big = (240, 60, 400, 330)
    assert P.bottom_on_field(region, big) < P.FIELD_MIN_BOTTOM  # the old test alone dropped them (kernel v8: off_field 1741)
    assert P.around_feet_on_field(region, big) >= P.FIELD_MIN_AROUND
    assert P.field_keep(np.array([big], float), region).tolist() == [True]


def test_big_person_in_the_stands_stays_off_the_field(field_frame):
    img = field_frame.copy()
    img[0:90, 200:320] = (230, 230, 230)  # a big fan filling the grey stands
    region = P.field_region(img)
    fan = (200, 0, 320, 90)
    assert P.around_feet_on_field(region, fan) < P.FIELD_MIN_AROUND
    assert P.field_keep(np.array([fan], float), region).tolist() == [False]


def test_around_feet_edges():
    region = np.ones((100, 100), bool)
    assert P.around_feet_on_field(region, (0, 0, 100, 100)) == 0.0  # nothing outside the box
    assert P.around_feet_on_field(region, (200, 200, 220, 240)) == 0.0  # outside the frame


def test_field_fraction_ignores_the_players_hiding_the_grass():
    img = np.zeros((100, 100, 3), np.uint8)
    img[:] = (60, 120, 50)
    img[:, 10:90] = (230, 230, 230)  # players fill 80% of the frame
    region = P.field_region(img)
    assert region.mean() < P.FIELD_MIN_FRAME
    assert P.field_fraction(region, [(10, 0, 90, 100)]) >= P.FIELD_MIN_FRAME
    assert P.field_fraction(region) == pytest.approx(region.mean())
    assert P.field_fraction(region, [(0, 0, 100, 100)]) == 0.0
