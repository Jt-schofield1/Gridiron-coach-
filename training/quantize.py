#!/usr/bin/env python3
"""
Smaller variants of an exported detector ONNX for the browser (onnxruntime-web, WebGPU or WASM).

    python -m training.quantize --model out/rfdetr-nano-football-384.onnx --out /tmp/variants

Writes one file per variant next to a variants.json report (size, sha256, op types, whether it loads):

  fp32   the export as it is (reference)
  w16    weights stored as float16, a Cast back to float32 in front of each: compute stays float32,
         so every kernel the fp32 model uses is still the one that runs (WASM has few fp16 kernels)
  w8     Conv/MatMul/Gemm weights stored as int8 (symmetric, per output channel), a DequantizeLinear
         back to float32 in front of each; other large tensors as in w16. Weight-only: activations
         stay float32
  fp16   the whole graph in float16 (onnxconverter-common, inputs/outputs kept float32); needs fp16
         kernels, which onnxruntime-web's WASM backend mostly lacks: kept to measure, rarely shippable
  dyn8   onnxruntime.quantization.quantize_dynamic on MatMul/Gemm (int8 weights, activations
         quantized per run: MatMulInteger/DynamicQuantizeLinear, which WebGPU does not run)

Only weights at least MIN_ELEMENTS long are converted; small tensors (biases, norms, constants used as
shapes) stay float32. Which variant ships is decided by the held-out eval (heldout_eval.py --variant)
and the WASM check (scripts/detector/eval.mjs); see pick() and .github/workflows/finetune.yml.
"""
from __future__ import annotations

import argparse
import hashlib
import json
import sys
from pathlib import Path
from typing import Any

import numpy as np

MIN_ELEMENTS = 4096
VARIANTS = ("fp32", "w16", "w8", "fp16", "dyn8")
# Ops onnxruntime-web's WebGPU backend has no kernel for (they fall back to WASM, one copy per frame
# between GPU and CPU). A variant that adds any of them is not a candidate to ship.
NOT_ON_WEBGPU = {"MatMulInteger", "ConvInteger", "DynamicQuantizeLinear", "QLinearConv", "QLinearMatMul",
                 "QLinearAdd", "QLinearMul", "QuantizeLinear", "DynamicQuantizeMatMul"}


def sha256(path: Path) -> str:
    h = hashlib.sha256()
    with open(path, "rb") as f:
        while chunk := f.read(1 << 20):
            h.update(chunk)
    return h.hexdigest()


def _opset(model) -> int:
    return next((o.version for o in model.opset_import if o.domain in ("", "ai.onnx")), 0)


def _consumers(graph) -> dict[str, list[tuple[Any, int]]]:
    """initializer name -> [(node, input index)] in the main graph."""
    out: dict[str, list[tuple[Any, int]]] = {}
    for n in graph.node:
        for i, name in enumerate(n.input):
            out.setdefault(name, []).append((n, i))
    return out


def _subgraph_names(graph) -> set[str]:
    """every tensor name read inside If/Loop/Scan bodies (those initializers are left alone)."""
    from onnx import AttributeProto

    names: set[str] = set()
    for n in graph.node:
        for a in n.attribute:
            subs = [a.g] if a.type == AttributeProto.GRAPH else list(a.graphs) if a.type == AttributeProto.GRAPHS else []
            for g in subs:
                for m in g.node:
                    names.update(m.input)
                names |= _subgraph_names(g)
    return names


def _channel_axis(uses: list[tuple[Any, int]], rank: int) -> int | None:
    """the output-channel axis of a weight, if every use agrees on one; else None (per-tensor)."""
    axes = set()
    for node, idx in uses:
        if node.op_type == "Conv" and idx == 1:
            axes.add(0)
        elif node.op_type == "MatMul" and idx == 1 and rank == 2:
            axes.add(1)
        elif node.op_type == "Gemm" and idx == 1 and rank == 2:
            trans_b = next((a.i for a in node.attribute if a.name == "transB"), 0)
            axes.add(0 if trans_b else 1)
        else:
            return None
    return axes.pop() if len(axes) == 1 else None


def _weights(model):
    """(initializer, its float32 array, its uses) for every float32 initializer worth converting."""
    from onnx import TensorProto, numpy_helper

    g = model.graph
    uses = _consumers(g)
    skip = _subgraph_names(g) | {i.name for i in g.input}
    for init in list(g.initializer):
        if init.data_type != TensorProto.FLOAT or init.name in skip or init.name not in uses:
            continue
        w = numpy_helper.to_array(init)
        if w.size < MIN_ELEMENTS:
            continue
        yield init, w, uses[init.name]


def _swap(model, init, new_init, node) -> None:
    """replace initializer `init` with `new_init` + `node` (whose output takes the original name)."""
    g = model.graph
    g.initializer.remove(init)
    g.initializer.append(new_init)
    g.node.insert(0, node)


def weights_fp16(model):
    """w16: float16 storage, Cast to float32 at load."""
    from onnx import TensorProto, helper, numpy_helper

    n = 0
    for init, w, _ in list(_weights(model)):
        name = init.name
        h = np.clip(w, -65504, 65504).astype(np.float16)
        _swap(model, init, numpy_helper.from_array(h, f"{name}__fp16"),
              helper.make_node("Cast", [f"{name}__fp16"], [name], to=TensorProto.FLOAT, name=f"{name}__cast"))
        n += 1
    return n


def quantize_int8(w: np.ndarray, axis: int | None) -> tuple[np.ndarray, np.ndarray]:
    """symmetric int8: q = round(w / scale), scale = max|w| / 127 per channel (axis) or per tensor."""
    if axis is None:
        m = np.abs(w).max()
        scale = np.array(m / 127 if m > 0 else 1.0, dtype=np.float32)
        return np.clip(np.round(w / scale), -127, 127).astype(np.int8), scale
    red = tuple(i for i in range(w.ndim) if i != axis)
    m = np.abs(w).max(axis=red)
    scale = np.where(m > 0, m / 127, 1.0).astype(np.float32)
    shape = [1] * w.ndim
    shape[axis] = -1
    return np.clip(np.round(w / scale.reshape(shape)), -127, 127).astype(np.int8), scale


def weights_int8(model):
    """w8: int8 storage for Conv/MatMul/Gemm weights (per output channel from opset 13), DequantizeLinear
    at load; returns how many were made int8. Other large tensors get float16 storage + Cast."""
    from onnx import helper, numpy_helper

    from onnx import TensorProto

    per_axis = _opset(model) >= 13  # DequantizeLinear's axis attribute arrived in opset 13
    n = 0
    for init, w, uses in list(_weights(model)):
        name = init.name
        axis = _channel_axis(uses, w.ndim)
        if axis is None:
            # not a Conv/MatMul/Gemm weight (embeddings, positional tables, constants): float16 is
            # safe there, int8 with one scale for the whole tensor may not be
            h = np.clip(w, -65504, 65504).astype(np.float16)
            _swap(model, init, numpy_helper.from_array(h, f"{name}__fp16"),
                  helper.make_node("Cast", [f"{name}__fp16"], [name], to=TensorProto.FLOAT, name=f"{name}__cast"))
            continue
        if not per_axis:
            axis = None
        q, scale = quantize_int8(w, axis)
        model.graph.initializer.append(numpy_helper.from_array(scale, f"{name}__scale"))
        model.graph.initializer.append(numpy_helper.from_array(np.zeros(scale.shape, np.int8), f"{name}__zp"))
        attrs = {"axis": axis} if axis is not None else {}
        _swap(model, init, numpy_helper.from_array(q, f"{name}__q"),
              helper.make_node("DequantizeLinear", [f"{name}__q", f"{name}__scale", f"{name}__zp"], [name], name=f"{name}__dq", **attrs))
        n += 1
    return n


def make_variant(src: Path, kind: str, dst: Path) -> dict[str, Any]:
    import onnx

    info: dict[str, Any] = {"variant": kind}
    if kind == "fp32":
        dst.write_bytes(src.read_bytes())
    elif kind in ("w16", "w8"):
        m = onnx.load(str(src))
        info["converted"] = (weights_fp16 if kind == "w16" else weights_int8)(m)
        onnx.save(m, str(dst))
    elif kind == "fp16":
        from onnxconverter_common import float16

        m = float16.convert_float_to_float16(onnx.load(str(src)), keep_io_types=True)
        onnx.save(m, str(dst))
    elif kind == "dyn8":
        from onnxruntime.quantization import QuantType, quantize_dynamic

        quantize_dynamic(str(src), str(dst), weight_type=QuantType.QInt8, per_channel=True, op_types_to_quantize=["MatMul", "Gemm"])
    else:
        raise ValueError(f"unknown variant {kind}")
    return info


def describe(path: Path, size: int | None = None) -> dict[str, Any]:
    """size, sha256, op types, and whether onnxruntime (CPU) can build a session and run it once."""
    import onnx
    import onnxruntime as ort

    m = onnx.load(str(path), load_external_data=False)
    ops = sorted({n.op_type for n in m.graph.node})
    info: dict[str, Any] = {"file": path.name, "bytes": path.stat().st_size, "sha256": sha256(path), "opset": _opset(m),
                            "ops": ops, "webgpu_ops_ok": not (set(ops) & NOT_ON_WEBGPU),
                            "not_on_webgpu": sorted(set(ops) & NOT_ON_WEBGPU)}
    try:
        s = ort.InferenceSession(str(path), providers=["CPUExecutionProvider"])
        inp = s.get_inputs()[0]
        side = size or (inp.shape[-1] if isinstance(inp.shape[-1], int) else 384)
        outs = s.run(None, {inp.name: np.zeros((1, 3, side, side), np.float32)})
        info["loads"] = True
        info["outputs"] = {o.name: list(v.shape) for o, v in zip(s.get_outputs(), outs)}
    except Exception as e:  # noqa: BLE001 - any failure means "does not run", recorded as such
        info["loads"] = False
        info["error"] = str(e)[:400]
    return info


def pick(rows: list[dict[str, Any]], tolerance: float = 0.01) -> dict[str, Any] | None:
    """The smallest variant that loads, adds no WebGPU-less ops, and keeps AP50 within `tolerance` of fp32
    on the held-out set, both in onnxruntime (Python, CPU) and in onnxruntime-web (WASM) when measured."""
    ref = next((r for r in rows if r["variant"] == "fp32"), None)
    if not ref or ref.get("ap50") is None:
        return None
    ok = []
    for r in rows:
        if not (r.get("loads") and r.get("webgpu_ops_ok")) or r.get("ap50") is None:
            continue
        if r["ap50"] < ref["ap50"] - tolerance:
            continue
        if ref.get("wasm_ap50") is not None and (r.get("wasm_ap50") is None or r["wasm_ap50"] < ref["wasm_ap50"] - tolerance):
            continue
        ok.append(r)
    return min(ok, key=lambda r: r["bytes"]) if ok else None


def main(argv: list[str] | None = None) -> int:
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("--model", type=Path, required=True)
    ap.add_argument("--out", type=Path, required=True)
    ap.add_argument("--variants", default=",".join(VARIANTS))
    ap.add_argument("--input-size", type=int)
    a = ap.parse_args(argv)
    a.out.mkdir(parents=True, exist_ok=True)
    rows = []
    for kind in a.variants.split(","):
        dst = a.out / f"{a.model.stem}-{kind}.onnx"
        try:
            info = make_variant(a.model, kind, dst)
        except Exception as e:  # noqa: BLE001 - a converter failing is a result, not a crash
            rows.append({"variant": kind, "loads": False, "error": f"conversion failed: {str(e)[:400]}"})
            print(f"VARIANT {kind}: conversion failed: {e}", file=sys.stderr)
            continue
        info.update(describe(dst, a.input_size))
        rows.append(info)
        print(f"VARIANT {kind}: {info['bytes'] / 1e6:.1f} MB loads={info['loads']} webgpu_ops_ok={info['webgpu_ops_ok']} "
              f"{info.get('error', '')}")
    (a.out / "variants.json").write_text(json.dumps(rows, indent=1))
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
