# Player detector models

All tiers are COCO-pretrained RF-DETR detectors exported to ONNX by `onnx-community` on Hugging
Face, run in the browser with onnxruntime-web (WebGPU, else WASM). The catalogue, with pinned
commits and exact byte sizes, is `models.ts`; the app checks each download against that size
before storing it in Cache Storage (`modelStore.ts`) for offline use.

| Tier | Model | Input | File size | Hugging Face repo (pinned commit) | Licence |
|---|---|---|---|---|---|
| Fast | RF-DETR Nano | 384 | 108 MB | [onnx-community/rfdetr_nano-ONNX](https://huggingface.co/onnx-community/rfdetr_nano-ONNX/tree/eae21cee0687a91bcf9fa071605c48d7705d2d91) `eae21ce` | [Apache-2.0](https://huggingface.co/onnx-community/rfdetr_nano-ONNX/blob/eae21cee0687a91bcf9fa071605c48d7705d2d91/README.md) |
| Balanced | RF-DETR Small | 512 | 115 MB | [onnx-community/rfdetr_small-ONNX](https://huggingface.co/onnx-community/rfdetr_small-ONNX/tree/63463b68b200177d1fea7015f11f3cebb0ba4eeb) `63463b6` | [Apache-2.0](https://huggingface.co/onnx-community/rfdetr_small-ONNX/blob/63463b68b200177d1fea7015f11f3cebb0ba4eeb/README.md) |
| Accurate | RF-DETR Medium | 576 | 121 MB | [onnx-community/rfdetr_medium-ONNX](https://huggingface.co/onnx-community/rfdetr_medium-ONNX/tree/8553cefdd984bbaeb9d9ca8743d6a6a1c3e29dce) `8553cef` | [Apache-2.0](https://huggingface.co/onnx-community/rfdetr_medium-ONNX/blob/8553cefdd984bbaeb9d9ca8743d6a6a1c3e29dce/README.md) |

Upstream weights and code: [roboflow/rf-detr](https://github.com/roboflow/rf-detr), whose
[LICENSE](https://github.com/roboflow/rf-detr/blob/develop/LICENSE) is Apache-2.0 for Nano,
Small, Medium and Large.

**Never add** RF-DETR Atto, Femto, Pico, XL or 2XL: they are under the Platform Model License
(PML 1.0), not an open-source licence. `models.test.ts` fails if a non-Apache tier appears. Also
excluded by project rule: Ultralytics/YOLO weights (AGPL) and anything non-commercial.

## Which tier runs (Auto)

`recommendTier()` in `models.ts`, from `probeDevice()`:

- iPad / phone (including iPadOS, which reports a Mac user agent with touch): **Fast**, even with
  Safari 26 WebGPU: tablets throttle under the sustained load of a full-game breakdown, and the
  bigger models cost about twice as much per frame.
- No WebGPU adapter (WASM fallback): **Fast**.
- Laptop/desktop with WebGPU, at least 4 cores and (where reported) 8 GB: **Balanced**.
- **Accurate** is never automatic; a coach can pick it in the film room.

Measured accuracy and speed per tier: [docs/detector-eval.md](../../../docs/detector-eval.md).

## Offline

Models download on the first breakdown that needs them (progress shown in the film room) and stay
in Cache Storage (`gc-models-v1`) until the coach removes them from the detector picker. The
onnxruntime WASM runtime is cached by the service worker after first use. Offline with the chosen
tier not stored, the breakdown uses another stored tier; with none stored it uses the built-in
basic (model-free) detector.
