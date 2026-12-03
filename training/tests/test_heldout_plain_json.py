import importlib.util
import json
from pathlib import Path

import numpy as np


def test_eval_json_accepts_numpy_scalars():
    # Kernel v7 crashed after training on np.bool_ in eval.json ("Object of type bool is not JSON serializable").
    spec = importlib.util.spec_from_file_location("he", Path(__file__).resolve().parents[1] / "heldout_eval.py")
    he = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(he)
    out = json.loads(json.dumps({"ok": np.bool_(True), "ap50": np.float32(0.5), "n": np.int64(3), "v": np.arange(2)}, default=he._plain))
    assert out == {"ok": True, "ap50": 0.5, "n": 3, "v": [0, 1]}
