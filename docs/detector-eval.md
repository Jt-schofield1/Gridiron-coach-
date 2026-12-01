# Player detector: accuracy and speed per tier

Produced by `.github/workflows/detector-eval.yml` (`scripts/detector/eval.mjs`, tables by
`scripts/detector/report.mjs`), run 46552841365 on 2026-12-01, and by the `real-model` jobs in
`.github/workflows/ci.yml`, run 46551919559. Numbers only: the images are downloaded inside CI for
internal measurement and are never committed.

Method: the browser code path (same model files, `toTensor` resize and ImageNet normalisation,
`decodeDetr`, frames scaled to 960 px wide like the film pipeline), COCO "person" mapped to player,
greedy matching at **IoU 0.5**. The app's threshold is **0.35**. Models are pinned in
`src/film/ai/models.ts`; licences in `src/film/ai/MODELS.md` (all Apache-2.0).

## Accuracy

### Wide broadcast frames: 130 images, 2268 labelled people

Football-Player-Detection v3, test split (Augmented Startups, Roboflow Universe, CC BY 4.0,
mirrored on Hugging Face as `keremberke/football-object-detection`). **This is association
football (soccer), not American football.** It is used as a proxy for wide game-film shots (small
players on grass, 1280x720 broadcast frames) because it is the largest human-labelled, openly
licensed set reachable from CI.

| Tier | Model | Input | Recall @0.35 | Precision @0.35 | Recall @0.25 | Precision @0.25 | Recall @0.5 | Precision @0.5 | AP50 |
|---|---|---|---|---|---|---|---|---|---|
| Fast | RF-DETR Nano | 384 | 86.3% | 93.7% | 90.9% | 87.3% | 72.5% | 96.8% | 0.911 |
| Balanced | RF-DETR Small | 512 | 91.2% | 94.5% | 94.4% | 88.8% | 80.6% | 97.2% | 0.943 |
| Accurate | RF-DETR Medium | 576 | 91.3% | 95.0% | 95.0% | 89.3% | 78.8% | 97.5% | 0.955 |

### American football: 4 images, 17 labelled people

Public-domain (US government) game photos from Wikimedia Commons, listed with hand-checked boxes
in `scripts/detector/commons-pd.json` (players and officials on the field; sidelines and stands
ignored). Small and biased: the boxes were seeded from the Accurate model's own proposals, and
only clean action shots are included. Treat it as a sanity check that the models work on
American football uniforms and helmets, not as a tier comparison.

| Tier | Model | Recall @0.35 | Precision @0.35 | AP50 |
|---|---|---|---|---|
| Fast | RF-DETR Nano | 94.1% | 100.0% | 0.981 |
| Balanced | RF-DETR Small | 94.1% | 94.1% | 0.967 |
| Accurate | RF-DETR Medium | 94.1% | 100.0% | 0.997 |

Not measured: the two American football sets requested on Roboflow Universe
(`elexoft/nfl_player_roles_detection`, `darshana/nfl-player-detection-06af8`, CC BY 4.0). The
Roboflow API answers 401 without a key and Universe pages sit behind a browser challenge. With a
free Roboflow API key saved as the repository secret `ROBOFLOW_API_KEY`, the eval workflow
downloads both (`scripts/detector/roboflow.mjs`) and adds their tables.

Normalisation check: Nano with ImageNet normalisation scored AP50 0.911 against 0.893 for raw
0..1 input on the broadcast set (recall @0.35 86.3% vs 83.7%), so the app keeps ImageNet
normalisation even though the Hugging Face `preprocessor_config.json` says `do_normalize: false`.

## Speed

No GitHub runner has a GPU, so these are CPU (WASM, 1 thread: the app is not cross-origin
isolated, so the browser also runs WASM on one thread).

| Tier | Download | Node, model only (ms/frame) | Chromium, whole breakdown step (ms/frame) | 24 s test clip, full breakdown |
|---|---|---|---|---|
| Fast | 108 MB | 972 | 1720 | 112 s |
| Balanced | 115 MB | 1852 | 3026 | 188 s |
| Accurate | 121 MB | 2332 | 3268 | 195 s |

Node: AMD EPYC 9V45, onnxruntime-web 1.31 WASM. Chromium: headless on the CI runner, including
frame decode, tracking and team split per sampled frame (5 fps sampling).

WebGPU timings could not be measured here. Relative cost on a GPU follows the RF-DETR authors'
published T4 TensorRT latencies (about 2.3 ms Nano, 3.5 ms Small, 4.5 ms Medium), i.e. Small is
about 1.5x Nano and Medium about 1.3x Small; the CPU numbers above show the same ordering.

## What Auto picks, and why

- **Laptop/desktop with WebGPU: Balanced (Small).** On wide frames it finds 4.9 points more
  players than Nano at the app threshold (91.2% vs 86.3% recall) with equal or better precision,
  and its 512 px input (vs 384) keeps distant players larger. Medium adds only 0.1 point of
  recall (+0.5 precision) for about 25-30% more compute, so it stays a manual choice (Accurate).
- **iPad and anything without WebGPU: Fast (Nano).** On CPU, Small and Medium take about twice as
  long per frame as Nano (and an iPad on battery throttles under sustained load), so Nano keeps a
  breakdown to a few minutes. The coach can still pick a bigger tier in the film room.
