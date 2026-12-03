"""Commons download politeness: spacing, Retry-After, the 429 breaker, time budget, transcode URLs. No network."""
import io
import urllib.error

from training.sources import commons as CM


class FakeClock:
    def __init__(self):
        self.t = 0.0
        self.slept = []

    def sleep(self, s):
        self.slept.append(s)
        self.t += s

    def __call__(self):
        return self.t


class Resp(io.BytesIO):
    def __init__(self, data=b"x" * 10, length=None):
        super().__init__(data)
        self.headers = {"Content-Length": str(len(data) if length is None else length)}

    def __enter__(self):
        return self

    def __exit__(self, *a):
        self.close()


def err(code, retry_after=None):
    hdrs = {"Retry-After": retry_after} if retry_after else {}
    return urllib.error.HTTPError("u", code, "x", hdrs, None)


def opener_from(seq):
    it = iter(seq)

    def op(req, timeout=0):
        r = next(it)
        if isinstance(r, Exception):
            raise r
        return r
    return op


def test_saves_and_spaces_requests(tmp_path):
    clk = FakeClock()
    dl = CM.Downloader(interval=2, sleep=clk.sleep, clock=clk, opener=opener_from([Resp(), Resp()]))
    assert dl.get("https://h/u1", tmp_path / "a", 0) is True
    assert dl.get("https://h/u2", tmp_path / "b", 0) is True
    assert (tmp_path / "a").read_bytes() == b"x" * 10
    assert 2 in clk.slept  # second request waited for the interval


def test_too_large_and_404_are_skips(tmp_path):
    clk = FakeClock()
    dl = CM.Downloader(sleep=clk.sleep, clock=clk, opener=opener_from([Resp(length=10**9), err(404)]))
    assert dl.get("https://h/u", tmp_path / "a", 1000) is False
    assert dl.get("https://h/u", tmp_path / "b", 0) is False
    assert not dl.stopped


def test_retry_after_is_honoured(tmp_path):
    clk = FakeClock()
    dl = CM.Downloader(interval=0, sleep=clk.sleep, clock=clk, opener=opener_from([err(429, "30"), Resp()]))
    assert dl.get("https://h/u", tmp_path / "a", 0) is True
    assert 30 in clk.slept
    assert dl.fails == 0


def test_breaker_stops_after_consecutive_429s(tmp_path):
    clk = FakeClock()
    dl = CM.Downloader(interval=0, max_fails=2, sleep=clk.sleep, clock=clk, opener=opener_from([err(429)] * 8))
    assert dl.get("https://h/u", tmp_path / "a", 0) is None
    assert not dl.stopped
    assert dl.get("https://h/u", tmp_path / "b", 0) is None
    assert "429" in dl.stopped
    assert dl.get("https://h/u", tmp_path / "c", 0) is None  # no more requests once stopped
    assert not (tmp_path / "a").exists()


def test_time_budget(tmp_path):
    clk = FakeClock()
    dl = CM.Downloader(interval=0, budget=60, sleep=clk.sleep, clock=clk, opener=opener_from([Resp()]))
    clk.t = 61
    assert dl.get("https://h/u", tmp_path / "a", 0) is None
    assert "budget" in dl.stopped


def test_video_urls_prefer_transcodes():
    u = "https://upload.wikimedia.org/wikipedia/commons/5/5b/Princeton_and_Yale_football_game_%281903%29.webm?utm_source=x"
    urls = CM.video_urls(u)
    assert urls[0] == ("https://upload.wikimedia.org/wikipedia/commons/transcoded/5/5b/Princeton_and_Yale_football_game_%281903%29.webm/"
                       "Princeton_and_Yale_football_game_%281903%29.webm.720p.vp9.webm")
    assert urls[1].endswith(".480p.vp9.webm") and urls[-1] == u
    assert CM.video_urls("https://example.org/x.webm") == ["https://example.org/x.webm"]


def test_about_football_reads_title_description_and_categories():
    from training.sources.commons import about_football

    assert about_football("Army vs Navy 2019 kickoff.jpg", {})
    assert about_football("DSC_0001.jpg", {"Categories": {"value": "Navy Midshipmen football|2019 in sports"}})
    assert about_football("clip.webm", {"ImageDescription": {"value": "<p>Cadets play <b>football</b> at West Point</p>"}})
    assert not about_football("Anchors Aweigh by 215th Army Band.webm", {"Categories": {"value": "Army bands"}})
    assert not about_football("U.S. Navy P-8A Poseidon flies over islands.webm", {"ImageDescription": {"value": "Navy aircraft"}})
