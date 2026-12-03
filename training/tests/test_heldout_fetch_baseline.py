"""fetch_baseline: the size check runs on every attempt, so a short or failed download is retried (kernel v8)."""
import io
import urllib.error

import pytest

from training import heldout_eval as E

PAYLOAD = b"x" * 1000
TIER = {"repo": "org/model", "file": "onnx/model.onnx", "bytes": len(PAYLOAD), "url": "https://example.invalid/model.onnx"}


def fake_urlopen(responses):
    """Each call pops the next response: bytes are served as the body, an exception is raised."""
    calls = []

    def opener(url, timeout=None):
        calls.append(url)
        r = responses.pop(0)
        if isinstance(r, BaseException):
            raise r
        return io.BytesIO(r)

    return opener, calls


def test_retries_a_truncated_download_then_succeeds(tmp_path, monkeypatch):
    opener, calls = fake_urlopen([PAYLOAD[:10], PAYLOAD])
    monkeypatch.setattr(E.urllib.request, "urlopen", opener)
    waits = []
    f = E.fetch_baseline(TIER, tmp_path, sleep=waits.append)
    assert f.read_bytes() == PAYLOAD
    assert len(calls) == 2 and waits == [5.0]
    assert not list(tmp_path.glob("*.part"))


def test_retries_http_errors_with_backoff(tmp_path, monkeypatch):
    err = urllib.error.HTTPError(TIER["url"], 503, "Service Unavailable", {}, None)
    opener, calls = fake_urlopen([err, urllib.error.URLError("reset"), PAYLOAD])
    monkeypatch.setattr(E.urllib.request, "urlopen", opener)
    waits = []
    assert E.fetch_baseline(TIER, tmp_path, sleep=waits.append).stat().st_size == len(PAYLOAD)
    assert waits == [5.0, 10.0]


def test_gives_up_with_a_clear_error_and_leaves_no_bad_file(tmp_path, monkeypatch):
    opener, calls = fake_urlopen([PAYLOAD[:1]] * 3)
    monkeypatch.setattr(E.urllib.request, "urlopen", opener)
    with pytest.raises(SystemExit) as e:
        E.fetch_baseline(TIER, tmp_path, attempts=3, sleep=lambda s: None)
    msg = str(e.value)
    assert "after 3 attempts" in msg and "got 1 bytes, expected 1000" in msg and TIER["url"] in msg
    assert len(calls) == 3 and list(tmp_path.iterdir()) == []


def test_cached_file_of_the_right_size_is_not_downloaded(tmp_path, monkeypatch):
    opener, calls = fake_urlopen([])
    monkeypatch.setattr(E.urllib.request, "urlopen", opener)
    (tmp_path / "org__model__onnx_model.onnx").write_bytes(PAYLOAD)
    E.fetch_baseline(TIER, tmp_path)
    assert calls == []
