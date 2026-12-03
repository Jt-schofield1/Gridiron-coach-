# Player detector: accuracy and speed per tier

Produced by `.github/workflows/detector-eval.yml` (`scripts/detector/eval.mjs`, tables by
`scripts/detector/report.mjs`), runs 46552841365 and 46670897709 on 2026-12-01, and by the `real-model` jobs in
`.github/workflows/ci.yml`, run 46551919559. Numbers only: the images are downloaded inside CI for
internal measurement and are never committed.

Method: the browser code path (same model files, `toTensor` resize and ImageNet normalisation,
`decodeDetr`, frames scaled to 960 px wide like the film pipeline), COCO "person" mapped to player,
greedy matching at **IoU 0.5**. The app's threshold is **0.35**. Models are pinned in
`src/film/ai/models.ts`; licences in `src/film/ai/MODELS.md` (all Apache-2.0).

## Accuracy

Latest run: detector-eval 46670897709 (commit 0c8bacd, 2026-12-01). Each tier runs in its own job,
so ms/frame comes from different runner machines and varies by up to ~2x between runs; use the
Speed section for tier-to-tier timing and the "passes" count for the cost of tiling.

Tiles column (`src/film/ai/tiles.ts`, the same code the app can run): `off` = one pass on the
whole frame; `r1` = square full-height tiles (3 on a 16:9 frame) + the full frame; `r2` = two rows
of tiles + the full frame. Box sizes are COCO buckets on the original image (small < 32x32 px).

### American football, real game film: 18 images, 501 labelled people

`fh-technikum-wien-m15r2/american-football-player-detection` v3, test split (Roboflow Universe,
**CC BY 4.0**), fetched in CI with the `ROBOFLOW_API_KEY` secret. All-22 style wide shots,
exported as 640x640 squares; players are tiny (median box 7.9% of frame height, 3.0% of width;
half the boxes are COCO-small). Labels cover players (382), referees (57), "whitehat" officials (9)
and five numbered classes (53); all count as people. The ball and root category are ignored.

| Tier | Tiles | Recall @0.35 | Precision @0.35 | Recall @0.25 | Recall @0.5 | AP50 | Recall @0.35 small / medium | ms/frame |
|---|---|---|---|---|---|---|---|---|
| Fast (Nano 384) | off | 54.5% | 74.4% | 66.1% | 32.3% | 0.645 | 46.6% / 62.2% | 1294 |
| Fast | r2 (5 passes) | 75.4% | 52.6% | 80.6% | 62.1% | 0.619 | 76.1% / 74.8% | 6360 |
| Balanced (Small 512) | off | 57.7% | 76.9% | 71.1% | 34.5% | 0.685 | 53.0% / 62.2% | 2825 |
| Balanced | r2 (5 passes) | 76.4% | 52.5% | 82.0% | 61.3% | 0.622 | 79.3% / 73.6% | 14137 |
| Accurate (Medium 576) | off | 55.3% | 74.5% | 69.3% | 32.9% | 0.677 | 46.6% / 63.8% | 3728 |
| Accurate | r2 (5 passes) | 73.9% | 53.5% | 81.0% | 58.1% | 0.622 | 74.5% / 73.2% | 21357 |

`r1` is a single tile on a square frame and scores the same as `off`. The same 18 frames restored
to 16:9 (`--stretch=16:9`, to rule out the export squash) score the same untiled (Nano 54.5%
recall, AP50 0.652); there `r1` gives 67.7% recall at 62.0% precision, AP50 0.658.

**Reading:** out of the box, the COCO-trained detectors find a bit over half the people on wide
American-football film at the app threshold, with about 3 in 4 boxes correct. Two causes show in
the diagnostics. First, the players are small: small-box recall is 47-53% against 62-64% for
medium. Second, the model is unsure about the ones it does find: recall halves between
confidence 0.25 and 0.5 (66% -> 32% on Fast), so many real players score just under the app's
0.35 threshold. (The @0.25/@0.35/@0.5 columns are confidence thresholds; matching is IoU 0.5
throughout.) The detector drops everything under 0.35 before tracking, so ByteTrack's
low-score pass (0.1-0.5 by design) only ever sees 0.35-0.5. Passing lower-scored boxes to the
tracker is an untested follow-up. Tiling lifts
recall (+19-21 points, small players 47% -> 76%) but adds false boxes, so AP50 does not improve.
The bigger tiers barely help. This is a domain gap: tight clusters of helmeted players in
formation, filmed from far away, that COCO doesn't cover. Fine-tuning on football film (the
coach's own, after Christmas; training/README.md) is the real fix; no setting closes it.

### Fine-tuned Fast tier on the same 18 held-out images (first result, v8; superseded by v9 below)

Kaggle run v8 (fine-tune workflow push + collect run 47009203183) trained and exported the model, but
its own held-out step failed on a short baseline download. The check was re-run on CPU from that run's
artifact by the workflow's `eval` mode, run 47009863485 (`training/heldout_eval.py`, the Python port of
the browser path above, onnxruntime on CPU). Its baseline row reproduces the `eval.mjs` row above
exactly, so the two models are compared under the same rules.

| Model | Input | Recall @0.35 | Precision @0.35 | AP50 | Small-box recall @0.35 |
|---|---|---|---|---|---|
| Fast tier, stock COCO weights (baseline) | 384 | 54.5% | 74.4% | 0.645 | 46.6% |
| Fast tier, fine-tuned (v8) | 384 | **77.6%** | **81.7%** | **0.805** | **79.0%** |

Same size and input as the shipped Fast model (113 MB ONNX, about 195 ms/frame for both in
onnxruntime on the runner's CPU), one output class (person). It finds 23 more people in 100 at the
app threshold and is right more often, so it beats the tiled baseline's recall (75.4%) without its
precision loss (52.6%), at a single pass.

How far to trust it: 18 images, 501 people, from one source, and a single training run. That is
enough to call the gain real (+16 AP50 points, +32 small-box recall points), not enough to rank
small changes. None of these images or their source were trained on: the nfl-amfb set is only ever
fetched for evaluation, and the assemble step's pHash check found 0 near-duplicates of held-out images
in the training set.

What it was trained on (v8, all licence-checked; `licence-manifest.json` in the run artifact):

- One CC BY 4.0 Roboflow set accepted after a manual footage review: high-school press-box/sideline
  game film, 424 images. Six more licence-clean sets were waiting for review and could not even be
  sampled (HTTP 429 from Roboflow's export API).
- Pseudo-labelled US-government public-domain media from Wikimedia Commons (600 photos and 40 videos
  downloaded; after dedup 595 photos, and 22 clips decoded before the 9000-frame decode cap, with 1214
  training frames). The teacher ran on 6000 video frames (its budget) plus the photos; only 271 images (899 boxes) survived the filters: 1225 frames were
  skipped as "not a field" and 1741 boxes were dropped as "off the field".
- Together 561 training / 134 validation images (8831 / 1764 boxes) plus 241 zoom-out mosaics;
  training stopped early after 20 of 30 epochs (about 14 minutes on the T4).

Why the pseudo-label yield was low, from the kernel log: most of the 40 videos were not football
games (a search for "Army Navy" videos brought in band concerts, Ebola-training, hospital, aircraft
and diving footage; others were trophy ceremonies, a cartoon, and 1903 black-and-white film with no
green field), and the teacher's frame budget was spent on them in download order: 7 of the 15 clips it
reached gave any images at all; the photos are mostly close-ups, where the old field test dropped any player wider
than its smoothing window. The next run filters Commons files by topic, skips non-field video windows
before the teacher runs (no budget spent), and tests close-up players by the grass around their feet
(`training/README.md`). The Commons 429s cost time, not data (both caps were reached).

### Shipped: fine-tuned Fast tier v9, int8 weights (34 MB)

Kaggle run v9 (collect run 47036280192) retrained with the filtered Commons data (681 training / 182
validation images, 9397 / 2026 boxes, 284 mosaics; 0 held-out near-duplicates; 30 epochs, best EMA
mAP 0.582 at epoch 29). The fine-tune workflow's `package` mode (runs 47037213877 and 47037557762, same
results and the same sha256 both times) made smaller files with `training/quantize.py` and scored each on
the same 18 held-out frames, in onnxruntime (Python, CPU) and in onnxruntime-web WASM (the app's runtime
and decode, `eval.mjs`):

| File | Size | Recall @0.35 | Precision @0.35 | AP50 | AP50, onnxruntime-web WASM | ms/frame CPU / WASM (1 thread) |
|---|---|---|---|---|---|---|
| Stock Nano (baseline) | 108.1 MB | 54.5% | 74.4% | 0.645 | 0.645 (eval.mjs above) | 79-107 / 1294 |
| v9 fp32 export | 113.1 MB | 77.0% | 83.5% | 0.806 | 0.806 | 107 / 1185 |
| w16: fp16 weights + Cast | 59.7 MB | 77.0% | 83.5% | 0.806 | 0.806 | 109 / 1184 |
| **w8: int8 Conv/MatMul weights (per channel) + DequantizeLinear, shipped** | **33.5 MB** | **77.0%** | **83.5%** | **0.807** | **0.804** (76.6% / 84.0%) | 143 / 1292 |
| fp16 (whole graph) | 59.6 MB | does not load (Conv bound to float and float16) | | | | |
| dyn8: dynamic int8 MatMul | 39.1 MB | 77.5% | 85.3% | 0.807 | 0.812 | 51 / 689 |

(v8 for comparison: 77.6% / 81.7% / 0.805.) Rule: the smallest file within 0.01 AP50 of fp32 in both
runtimes whose ops all have WebGPU kernels. That is w8: a third of the stock download for +16 AP50
points. It computes in float32 (weights are dequantised in the graph), so it uses the same kernels as
fp32 on WASM and WebGPU; the cost is ~8% more time per frame on WASM. dyn8 is ~1.8x faster on WASM but
its MatMulInteger / DynamicQuantizeLinear have no WebGPU kernels (they would fall back to WASM with GPU
to CPU copies on every frame), so it was not picked.

Where it is hosted: committed by the workflow to `public/models/football-nano-384-v9-w8.onnx` and served
by Vercel from the app's own origin (Vercel Hobby limits CLI source uploads to 100 MB; Git deployments
serve `public/` as static files; GitHub warns above 50 MB, so the workflow refuses anything over 50 MB).
Next to it: `football-nano-384-v9-w8.json` (bytes, sha256, class map `{"0": "player"}`, these numbers,
the training model card), `football-nano-384-v9-ATTRIBUTION.md` (CC BY 4.0 credit for "High School
Football" by Jonathan Kerbelis) and `football-nano-384-v9-licence-manifest.json`. The app checks size
and sha256 after download, stores it in Cache Storage, and shows the credits in Settings > Credits.

Detector-eval run 47038518185 (the `eval.mjs` sets above, shipped file, WASM in Node):

| Set | Stock Fast (above) recall / precision / AP50 | Football Fast v9 w8 |
|---|---|---|
| American football game film, nfl-amfb test (18 frames, 501 people) | 54.5% / 74.4% / 0.645 | **76.6% / 84.0% / 0.804** (small boxes 76.5%, was 46.6%) |
| Same frames restored to 16:9 | AP50 0.652 | **AP50 0.811**; tiled r1: 82.4% / 80.4% / 0.817 |
| American football photos, Commons public domain (4 photos, 17 people, close-ups) | 94.1% / 100% / 0.981 | 76.5% / 86.7% / 0.915 (worse) |
| Soccer broadcast proxy (all 130 frames, 2268 people) | 86.3% / 93.7% / 0.911 | 82.6% / 90.4% / 0.887 (slightly worse) |

Reading: on the film it was made for (wide game film of small, crowded players) the football model is
far better. On large close-up players in news photos and on soccer it is somewhat worse than the stock
model: it was trained mostly on wide film and lost a little of COCO's generality. The photo set is 17
people, so the drop is 3 missed players and 2 false boxes there. On the repo's synthetic test clip
(cartoon players, `src/film/ai/testdata/synth-2plays.mp4`) it finds few players (lab recall 7.6%); that
clip is a plumbing test, not film, but it means e2e breakdowns on it produce weak formations.

Screenshots: `docs/screenshots/detector-ft/` (detections on a public-domain 2023 Army-Navy photo from the
proposals step of run 47038518185; the film room after a breakdown with the shipped model, locally;
Settings > Credits on laptop and iPad).

### Wide broadcast frames (soccer proxy): first 40 of 130 test images, 717 labelled people

Football-Player-Detection v3, test split (Augmented Startups, Roboflow Universe, CC BY 4.0,
mirrored on Hugging Face as `keremberke/football-object-detection`). **This is association
football (soccer), not American football**, 1280x720 broadcast frames. It's capped at 40 images
because 9-pass tiling is slow; the untiled numbers on all 130 are in the earlier run below.

| Tier | Tiles | Recall @0.35 | Precision @0.35 | Recall @0.5 | AP50 | Recall @0.35 small / medium | ms/frame |
|---|---|---|---|---|---|---|---|
| Fast | off | 84.8% | 93.8% | 69.9% | 0.916 | 79.5% / 90.2% | 1242 |
| Fast | r1 (3 passes) | 93.6% | 88.8% | 87.7% | 0.947 | 90.8% / 96.8% | 3892 |
| Fast | r2 (9 passes) | 96.9% | 73.8% | 93.4% | 0.944 | 95.2% / 99.1% | 11603 |
| Balanced | off | 89.5% | 95.3% | 78.5% | 0.950 | 85.4% / 93.7% | 2814 |
| Balanced | r1 (3 passes) | 95.7% | 90.6% | 89.5% | 0.960 | 93.6% / 98.3% | 8443 |
| Accurate | off | 89.7% | 95.7% | 75.3% | 0.959 | 84.9% / 94.5% | 3653 |
| Accurate | r1 (3 passes) | 95.3% | 91.1% | 89.0% | 0.968 | 93.0% / 98.0% | 11140 |

All 130 images, untiled (run 46552841365): Fast 86.3% / 93.7% / AP50 0.911, Balanced 91.2% /
94.5% / 0.943, Accurate 91.3% / 95.0% / 0.955.

### American football photos (sanity check): 4 images, 17 labelled people

Public-domain (US government) game photos from Wikimedia Commons, listed with hand-checked boxes
in `scripts/detector/commons-pd.json`. Close-up, large players. Small and biased (boxes seeded from
the Accurate model's proposals): a check that the models handle uniforms and helmets, not a
benchmark. Untiled: Fast 94.1% recall / 100% precision / AP50 0.981, Balanced 94.1% / 94.1% /
0.967, Accurate 94.1% / 100% / 0.997. Tiling doesn't hurt large players (r1: 94-100% recall).

### Tiling: decision

Tiling stays **off by default** (`DetectorConfig.tiles`, available to the pipeline but not yet in
the film room UI). On real American-football film it trades precision for recall at 3-5x the
compute without raising AP50; on broadcast-style frames `r1` is a real gain (+5-9 recall points,
AP50 +0.01-0.03) at 3x the compute, which only a WebGPU laptop can afford. Untiled Medium beats
tiled Nano on both sets for less compute, so choosing a bigger tier is the better first step. A
"merge body-part fragments" filter was tried and left off: it removed real players inside loose
boxes (photo-set recall 100% -> 65%) and gained little precision.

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
