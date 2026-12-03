# Player detector models

All tiers are RF-DETR detectors run in the browser with onnxruntime-web (WebGPU, else WASM).
Fast is our own fine-tune of RF-DETR Nano on football film, committed to `public/models/` and
served from the app's own origin; Balanced and Accurate are COCO-pretrained exports by
`onnx-community` on Hugging Face. The catalogue, with pinned commits, exact byte sizes and (for our
file) its sha256, is `models.ts`; the app checks each download against them before storing it in
Cache Storage (`modelStore.ts`) for offline use.

| Tier | Model | Input | File size | Where (pinned) | Licence |
|---|---|---|---|---|---|
| Fast | RF-DETR Nano, football fine-tune (run 47036280192, int8 weights) | 384 | 34 MB | `public/models/football-nano-384-v9-w8.onnx`, sha256 `55f7b233…076b7f`; model card `football-nano-384-v9-w8.json` | Apache-2.0 (weights); training data credits in `football-nano-384-v9-ATTRIBUTION.md` and Settings > Credits |
| Balanced | RF-DETR Small | 512 | 115 MB | [onnx-community/rfdetr_small-ONNX](https://huggingface.co/onnx-community/rfdetr_small-ONNX/tree/63463b68b200177d1fea7015f11f3cebb0ba4eeb) `63463b6` | [Apache-2.0](https://huggingface.co/onnx-community/rfdetr_small-ONNX/blob/63463b68b200177d1fea7015f11f3cebb0ba4eeb/README.md) |
| Accurate | RF-DETR Medium | 576 | 121 MB | [onnx-community/rfdetr_medium-ONNX](https://huggingface.co/onnx-community/rfdetr_medium-ONNX/tree/8553cefdd984bbaeb9d9ca8743d6a6a1c3e29dce) `8553cef` | [Apache-2.0](https://huggingface.co/onnx-community/rfdetr_medium-ONNX/blob/8553cefdd984bbaeb9d9ca8743d6a6a1c3e29dce/README.md) |

Upstream weights and code: [roboflow/rf-detr](https://github.com/roboflow/rf-detr), whose
[LICENSE](https://github.com/roboflow/rf-detr/blob/develop/LICENSE) is Apache-2.0 for Nano,
Small, Medium and Large.

The stock Nano (`onnx-community/rfdetr_nano-ONNX` at `eae21ce`, 108 MB, Apache-2.0) stays in
`models.ts` as `STOCK.nanoStock`: it is the held-out baseline, and a device that stored it before the
football model shipped still uses it for Fast while offline.

### The football Fast model

Trained by `.github/workflows/finetune.yml` on a free Kaggle GPU (training/README.md), then packaged by
the same workflow's `package` mode (`training/quantize.py`): the 113 MB fp32 export is rewritten with
int8 Conv/MatMul weights (per output channel) and a DequantizeLinear in front of each, so the graph
still computes in float32 with the same ops on WASM and WebGPU. The workflow picks the smallest
variant within 0.01 held-out AP50 of fp32 and commits it with a `.json` card (sha256, class map,
held-out numbers, training card), the data's `ATTRIBUTION.md` and `licence-manifest.json`. Numbers:
[docs/detector-eval.md](../../../docs/detector-eval.md).

Training data: one CC BY 4.0 Roboflow Universe set, "High School Football" by Jonathan Kerbelis
(<https://universe.roboflow.com/jonathan-kerbelis-h8vqg/high-school-football-yyjqo>), whose
attribution ships with the weights and is shown in Settings > Credits, plus public-domain
US-government photos and video from Wikimedia Commons (pseudo-labelled by RF-DETR Large).
To replace the model, run `package` on a new collect run with a new `name`: a new file name is a new
URL, so stored copies of the old one are never mistaken for it.

**Never add** RF-DETR Atto, Femto, Pico, XL or 2XL: they are under the Platform Model License
(PML 1.0), not an open-source licence. `models.test.ts` fails if a non-Apache tier appears. Also
excluded by project rule: Ultralytics/YOLO weights (AGPL) and anything non-commercial.

## Which tier runs (Auto)

`recommendTier()` in `models.ts`, from `probeDevice()`:

- iPad / phone (including iPadOS, which reports a Mac user agent with touch): **Fast**, even with
  Safari 26 WebGPU: tablets throttle under the sustained load of a full-game breakdown, and the
  bigger models cost about twice as much per frame.
- No WebGPU adapter (WASM fallback): **Fast**.
- Fast is also the smallest download (34 MB against 115-121 MB), which matters most on an iPad.
- Laptop/desktop with WebGPU, at least 4 cores and (where reported) 8 GB: **Balanced**.
- **Accurate** is never automatic; a coach can pick it in the film room.

Measured accuracy and speed per tier: [docs/detector-eval.md](../../../docs/detector-eval.md).

## Offline

Models download on the first breakdown that needs them (progress shown in the film room) and stay
in Cache Storage (`gc-models-v1`) until the coach removes them from the detector picker. The
onnxruntime WASM runtime is cached by the service worker after first use. Offline with the chosen
tier not stored, the breakdown uses another stored tier (for Fast, first the stock Nano if it was
stored before the football model shipped); with none stored it uses the built-in basic
(model-free) detector. The service worker never precaches model files (`vite.config.ts` globs no
`.onnx`), so the 34 MB file is fetched only when a breakdown needs it.
