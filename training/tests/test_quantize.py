"""training/quantize.py on a tiny synthetic detector-shaped graph (Conv -> Flatten -> MatMul): no weights downloaded."""
import json

import numpy as np
import onnx
import onnxruntime as ort
from onnx import TensorProto, helper, numpy_helper

from training import quantize as Q


def tiny_model(path, opset=17):
    rng = np.random.default_rng(0)
    conv_w = rng.normal(0, 0.2, (160, 3, 3, 3)).astype(np.float32) * np.linspace(0.1, 3, 160, dtype=np.float32)[:, None, None, None]
    mm_w = rng.normal(0, 0.05, (160 * 8 * 8, 64)).astype(np.float32)
    bias = np.full((160,), 0.1, np.float32)  # small: must stay float32
    g = helper.make_graph(
        [helper.make_node("Conv", ["input", "conv_w", "bias"], ["c"], pads=[1, 1, 1, 1], strides=[4, 4]),
         helper.make_node("Relu", ["c"], ["r"]),
         helper.make_node("Flatten", ["r"], ["f"]),
         helper.make_node("MatMul", ["f", "mm_w"], ["labels"])],
        "tiny",
        [helper.make_tensor_value_info("input", TensorProto.FLOAT, [1, 3, 32, 32])],
        [helper.make_tensor_value_info("labels", TensorProto.FLOAT, [1, 64])],
        [numpy_helper.from_array(conv_w, "conv_w"), numpy_helper.from_array(mm_w, "mm_w"), numpy_helper.from_array(bias, "bias")])
    m = helper.make_model(g, opset_imports=[helper.make_opsetid("", opset)])
    m.ir_version = 8
    onnx.save(m, str(path))
    return path


def run(path):
    x = np.random.default_rng(1).normal(0, 1, (1, 3, 32, 32)).astype(np.float32)
    s = ort.InferenceSession(str(path), providers=["CPUExecutionProvider"])
    return s.run(None, {"input": x})[0]


def test_int8_per_channel_roundtrip():
    w = np.array([[1.0, -0.01], [2.0, 0.012], [-4.0, 0.0]], np.float32)  # MatMul B [K=3, N=2]: channels on axis 1
    q, scale = Q.quantize_int8(w, 1)
    assert q.dtype == np.int8 and scale.shape == (2,)
    assert np.abs(q).max() == 127
    np.testing.assert_allclose(q * scale, w, atol=scale.max() / 2 + 1e-7)
    # per-channel keeps the small channel's resolution; per-tensor would round it to 0
    assert np.count_nonzero(q[:, 1]) == 2
    qt, st = Q.quantize_int8(w, None)
    assert st.shape == () and np.count_nonzero(qt[:, 1]) == 0
    # an all-zero channel does not divide by zero
    q0, s0 = Q.quantize_int8(np.zeros((4, 2), np.float32), 1)
    assert np.all(q0 == 0) and np.all(s0 == 1)


def test_variants_shrink_and_match_fp32(tmp_path):
    src = tiny_model(tmp_path / "m.onnx")
    ref = run(src)
    sizes = {}
    for kind in ("fp32", "w16", "w8", "fp16", "dyn8"):
        dst = tmp_path / f"m-{kind}.onnx"
        Q.make_variant(src, kind, dst)
        info = Q.describe(dst, 32)
        assert info["loads"], info
        assert info["outputs"]["labels"] == [1, 64]
        sizes[kind] = info["bytes"]
        out = run(dst)
        tol = {"fp32": 0, "w16": 2e-3, "fp16": 2e-2, "w8": 3e-2, "dyn8": 6e-2}[kind]
        assert np.abs(out - ref).max() <= tol * max(1.0, np.abs(ref).max()), kind
    assert sizes["w16"] < 0.55 * sizes["fp32"] and sizes["w8"] < 0.3 * sizes["fp32"]
    # weight-only variants add only ops WebGPU runs; dynamic int8 does not
    assert Q.describe(tmp_path / "m-w8.onnx")["webgpu_ops_ok"]
    assert Q.describe(tmp_path / "m-w16.onnx")["webgpu_ops_ok"]
    assert not Q.describe(tmp_path / "m-dyn8.onnx")["webgpu_ops_ok"]


def test_w8_axes_and_small_tensors(tmp_path):
    src = tiny_model(tmp_path / "m.onnx")
    m = onnx.load(str(src))
    assert Q.weights_int8(m) == 2  # conv_w and mm_w; bias (160 values) stays float32
    dq = {n.input[0]: n for n in m.graph.node if n.op_type == "DequantizeLinear"}
    axis = lambda n: next(a.i for a in n.attribute if a.name == "axis")  # noqa: E731
    assert axis(dq["conv_w__q"]) == 0 and axis(dq["mm_w__q"]) == 1
    inits = {i.name: i for i in m.graph.initializer}
    assert inits["bias"].data_type == TensorProto.FLOAT and "conv_w" not in inits


def test_w8_old_opset_is_per_tensor(tmp_path):
    src = tiny_model(tmp_path / "m.onnx", opset=11)
    dst = tmp_path / "m-w8.onnx"
    Q.make_variant(src, "w8", dst)
    m = onnx.load(str(dst))
    assert all(not n.attribute for n in m.graph.node if n.op_type == "DequantizeLinear")
    assert Q.describe(dst, 32)["loads"]


def test_main_writes_report(tmp_path):
    src = tiny_model(tmp_path / "m.onnx")
    assert Q.main(["--model", str(src), "--out", str(tmp_path / "v"), "--variants", "fp32,w8", "--input-size", "32"]) == 0
    rows = json.loads((tmp_path / "v" / "variants.json").read_text())
    assert [r["variant"] for r in rows] == ["fp32", "w8"]
    assert all(len(r["sha256"]) == 64 and r["loads"] for r in rows)


def test_pick_smallest_within_tolerance():
    base = {"loads": True, "webgpu_ops_ok": True}
    rows = [{**base, "variant": "fp32", "bytes": 100, "ap50": 0.807, "wasm_ap50": 0.806},
            {**base, "variant": "w16", "bytes": 50, "ap50": 0.807, "wasm_ap50": 0.806},
            {**base, "variant": "w8", "bytes": 26, "ap50": 0.801, "wasm_ap50": 0.800},
            {**base, "variant": "dyn8", "bytes": 20, "ap50": 0.805, "wasm_ap50": 0.804, "webgpu_ops_ok": False},
            {**base, "variant": "fp16", "bytes": 50, "loads": False}]
    assert Q.pick(rows)["variant"] == "w8"
    # too far from fp32 in Python or in WASM: next smallest
    rows[2]["ap50"] = 0.79
    assert Q.pick(rows)["variant"] == "w16"
    rows[2]["ap50"], rows[2]["wasm_ap50"] = 0.801, None
    assert Q.pick(rows)["variant"] == "w16"
    assert Q.pick([r for r in rows if r["variant"] != "fp32"]) is None


def test_w8_keeps_other_large_tensors_in_fp16(tmp_path):
    rng = np.random.default_rng(2)
    table = rng.normal(0, 1, (300, 32)).astype(np.float32)  # e.g. query embeddings: added, not a weight
    g = helper.make_graph([helper.make_node("Add", ["x", "table"], ["y"])], "t",
                          [helper.make_tensor_value_info("x", TensorProto.FLOAT, [300, 32])],
                          [helper.make_tensor_value_info("y", TensorProto.FLOAT, [300, 32])],
                          [numpy_helper.from_array(table, "table")])
    m = helper.make_model(g, opset_imports=[helper.make_opsetid("", 17)])
    m.ir_version = 8
    assert Q.weights_int8(m) == 0
    assert [n.op_type for n in m.graph.node] == ["Cast", "Add"]
    onnx.save(m, str(tmp_path / "t.onnx"))
    s = ort.InferenceSession(str(tmp_path / "t.onnx"), providers=["CPUExecutionProvider"])
    x = np.zeros((300, 32), np.float32)
    np.testing.assert_allclose(s.run(None, {"x": x})[0], table, atol=2e-3)
