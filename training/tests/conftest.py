"""Pure-logic tests for the fine-tuning pipeline: synthetic data, no network, no GPU, no model weights."""
import sys
from pathlib import Path

import numpy as np
import pytest

ROOT = Path(__file__).resolve().parents[2]
if str(ROOT) not in sys.path:
    sys.path.insert(0, str(ROOT))

GRASS = (60, 120, 50)
STANDS = (128, 128, 128)


@pytest.fixture
def field_frame():
    """640x360: grey stands in the top quarter, grass below, one 'player' (white/red) on the grass."""
    img = np.zeros((360, 640, 3), np.uint8)
    img[:] = GRASS
    img[:90] = STANDS
    img[200:260, 300:320] = (230, 230, 230)  # jersey
    img[260:280, 300:320] = (200, 30, 30)  # pants
    return img


def textured(seed: int, w: int = 256, h: int = 192) -> np.ndarray:
    """A random but structured image (smooth blobs), so pHash is meaningful."""
    rng = np.random.default_rng(seed)
    small = rng.integers(0, 255, (6, 8, 3)).astype(np.uint8)
    from PIL import Image

    return np.asarray(Image.fromarray(small).resize((w, h), Image.BICUBIC))
