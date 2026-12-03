# Training a football detector (RF-DETR fine-tuning)

The film engine (`src/film/ai/`) ships with COCO-pretrained RF-DETR (Apache-2.0). On real
all-22 style American-football frames it finds about 55% of players at the app threshold with
about 75% precision (AP50 0.65-0.69, `docs/detector-eval.md`); tiling raises recall but not AP50.
That is a domain gap, so this folder fine-tunes a small RF-DETR on football data and exports an
ONNX file that drops straight into the browser engine.

## Pipeline

Everything runs inside one private Kaggle kernel on a free T4 (Kaggle kernels have internet), so a run
costs no GitHub Actions time beyond a minute to launch it. Start, check and collect it from any machine
with the Kaggle CLI, or from Actions (`.github/workflows/finetune.yml`, `mode` = push / collect / smoke / eval):

```
python training/kaggle/launch.py push [--student nano --resolution 384 --epochs 30]   # ~1 min, returns at once
python training/kaggle/launch.py status                                               # running / complete / failed
python training/kaggle/launch.py collect --out ./kaggle-out [--wait-min 600]          # model + eval.md
```

```
launch.py: private dataset (params.json, code.bundle, keys.json) + private GPU kernel
Kaggle kernel (kernel.py)
 fetch.py       held-out nfl-amfb + Commons eval photos -> pHash (leakage.py)
                sources/roboflow_ccby.py  CC BY sets -> COCO
                sources/commons.py        PD-USGov photos + video (paced, Retry-After, 429 breaker)
                sources/dvids.py          PD video (needs key)
                frames.py                 ffmpeg 10 fps, pHash
 pseudolabel.py teacher RF-DETR Large: full + flip + 3x2 tiles, WBF, field mask, ByteTrack, size, grey fill
 assemble.py    merge + held-out check + augment.py mosaics
 train_rfdetr.py student Nano/Small, ONNX export
 heldout_eval.py baseline vs fine-tuned on the nfl-amfb test split
 -> out/: .onnx, classmap.json, model-card.json, eval.json, eval.md, ATTRIBUTION.md, licence-manifest.json
```

| Step | File | What it does |
| --- | --- | --- |
| Fetch | `fetch.py` | Runs every data step below in order inside the kernel (or on any machine with network + ffmpeg). |
| Held-out hashes | `leakage.py hash` | pHash of every held-out eval image (nfl-amfb test split, the Commons photos in `scripts/detector/commons-pd.json`). |
| CC BY sets | `sources/roboflow_ccby.py` | Reads each candidate's licence from the Roboflow API, vets it (`licences.py`), downloads COCO, maps every person class to `player`, drops balls, dedups across sets by pHash, drops anything near a held-out image. Writes `roboflow-manifest.json` and `ATTRIBUTION.md`. `--thumbs N` prints sample frames to the log for a human footage check; review-only sets are fetched after the sets used for training, so export-API rate limits (HTTP 429) cannot cost training data. |
| PD media | `sources/commons.py`, `sources/dvids.py` | MediaWiki / DVIDS search; licence verified **per file** from `extmetadata` (PD-USGov template or category, no "courtesy" or network credit); title, description or categories must mention football. DVIDS only runs when `DVIDS_API_KEY` is set. Commons downloads are spaced 1.5 s apart, honour Retry-After, fetch 720p/480p transcodes of videos, and stop (keeping what they have) after 6 files in a row get HTTP 429 or after 45 min. |
| Frames | `frames.py` | ffmpeg at 10 fps (tracking), shot cuts by pHash jumps, every 5th frame (2 fps) is a training candidate; dedup + held-out check. |
| Pseudo-labels | `pseudolabel.py` | Teacher RF-DETR Large on the full frame, its flip and a 3x2 tile grid (25% overlap); weighted box fusion (`ensemble-boxes`) with scores rescaled by how many passes could see the box. Filters: video windows with no field in their training frames skipped before the teacher runs (no frame budget spent); frames where under 25% of the area outside the person boxes is field skipped; boxes dropped unless 30% of their bottom half, or half the band around their feet (close-ups), is on the field; ByteTrack (`supervision`) keeps >= 0.5, keeps 0.2-0.5 only on tracks >= 8 frames at 10 fps, interpolates gaps <= 3; boxes far off their row band's median height and unconfirmed boxes are painted grey. Split by source game. |
| Assemble | `assemble.py`, `augment.py` | Merges the CC BY sets and pseudo-labels, **fails the build** if any image is within 8 bits of a held-out image, then adds zoom-out mosaics: 2-4 images downscaled 0.1-0.5x onto a field-coloured canvas, with flip, brightness and motion blur. |
| Train + export | `train_rfdetr.py` | Student RF-DETR Nano (384) or Small (512) from COCO weights; RF-DETR's own flip + multi-scale aug on top; `model.export(shape=(S,S), opset_version=17)`; `classmap.json` from the logits. |
| Eval | `heldout_eval.py` | In the kernel: a Python port of `scripts/detector/eval.mjs`'s browser path (toTensor, decodeDetr, IoU 0.5 greedy matching, AP50), baseline tier (pinned file from `models.ts`) vs the fine-tuned ONNX on the held-out nfl-amfb test split. `eval.mjs --modelFile --classmap` gives the same comparison in Node. |

Run options: `student` (nano/small), `resolution` (384/512), `epochs`, `sources`, `teacher`,
`max_frames`, `max_videos`, `thumbs`. A Kaggle GPU session is capped at 12 h; training is capped at
`train_hours` (4 h) by trimming epochs. `mode=smoke` runs the same kernel on a GitHub CPU runner with a
handful of images and one epoch of Nano (teacher Nano), to prove the plumbing. `mode=eval` with
`source_run=<collect run id>` re-runs the held-out check on a GitHub CPU runner for a model a collect
run already downloaded (about 5 minutes, no GPU), prints a digest of that kernel's log and uploads
`eval.json`; use it when a kernel trained and exported but its own eval step failed.
`mode=package` with `source_run` makes the browser file (see "Use the model in the app").

Keys: the kernel needs `ROBOFLOW_API_KEY` (free Roboflow key; without it there is no held-out set and
no CC BY data) and optionally `DVIDS_API_KEY`. Either attach Kaggle Secrets with those names to the
kernel (Add-ons > Secrets) and push with `--no-keys`, or let `launch.py push` put the ones in its
environment into the private dataset as `keys.json` (the Actions workflow does this from repository
secrets). `KAGGLE_USERNAME` + `KAGGLE_KEY` (Kaggle > Settings > API > Create New Token) authenticate
the CLI; the account must be phone-verified for GPU and internet in kernels.

Unit tests (synthetic data, no network): `pip install -r training/requirements.txt && python -m pytest training/tests`;
CI runs them on pull requests that change `training/`.

## Data and licences

Owner's rule: **public-domain US-government media plus CC BY 4.0 Roboflow Universe sets, legal film
only.** A source is refused when its licence is not CC BY 4.0 / CC0 / public domain (NC, ND, SA,
unknown all refused), or when it is clearly ripped broadcast, league film (NFL/NCAA, All-22, Game
Pass), video-game capture, soccer broadcast, or someone else's Hudl/YouTube footage. Every decision
and its reasons go into `licence-manifest.json`, and every CC BY set used is credited in
`ATTRIBUTION.md`; both ship next to the `.onnx`. Keep them with the weights wherever they are hosted.

Vetted Roboflow sets. Candidates are in `sources/roboflow_ccby.py` (`CANDIDATES` plus a Universe
search). A set passes the automatic checks only if the Roboflow API reports CC BY 4.0 (or public
domain), it is object detection, and its name, description and classes show no red flags (NFL, All-22,
broadcast/network names, Hudl, YouTube, highlights, NCAA, video game, soccer) and look like football
players. **That is not enough to train on it:** it stays `pending-review` until someone has looked at
its sample frames (`THUMB` lines in the kernel log) and written a decision into `licences.MANUAL`.

| Set | Images | Decision |
| --- | ---: | --- |
| `jonathan-kerbelis-h8vqg/high-school-football-yyjqo` | 35 | **used**: high-school press-box/sideline film, no broadcast/Hudl/YouTube marks (one scoreboard-camera inset, as in a school's own film) |
| `checkboxllm/american-football-wo4dt` | 3727 | refused: a sample shows a video player's control bar (screen capture of a stream) |
| `bronkscottema/football-players-zm06l` (old seed) | | refused: NFL TV broadcast graphics and a social-media watermark |
| `americanfootballcv/american_football_detector` | | refused: CBS Sports / FOX NFL score bugs |
| `football-player-identification/football-player-detection-jdtdh` | | refused: college broadcast with a video player bar |
| `university-of-michigan-28vnm/sportslocationtracking_players` | | refused: NFL on CBS graphics |
| `max-schneider-t7ycs/player-detection-e9ek8` | | refused: video game |
| `myworkspace-dtna9/football-players-xjtd7`, `dan-fzhxf/...-gjtpl`, `football-tkegx/football1-udxft` | | refused: soccer broadcast |
| `fh-technikum-wien-m15r2/american-football-player-detection` | | held out for evaluation (and NFL All-22) |

Sets named for the NFL or NCAA, NC/SA/ND-licensed sets and off-topic search hits are refused
automatically; the full list with reasons is in each run's `licence-manifest.json`. Sets the API
would not export when last checked (rate limits) stay pending and are not used. To add one, look at
its frames and add a `MANUAL` entry with the reason.

| Piece | Licence |
| --- | --- |
| RF-DETR code + Nano/Small/Medium/Large weights | Apache-2.0 (never Atto/Femto/Pico/XL/2XL: PML) |
| `supervision` 0.30 (ByteTrack) | MIT (pinned: later releases moved ByteTrack to `trackers`, which conflicts with rfdetr 1.12.1) |
| `ensemble-boxes` (WBF) | MIT |
| `imagehash` (pHash) | BSD-2-Clause |
| No Ultralytics / YOLOv5+ / AlbumentationsX | AGPL: never |

## Held-out evaluation rule

The baseline-vs-fine-tuned comparison is only honest if the test images were never seen in
training. So:

- `fh-technikum-wien-m15r2/american-football-player-detection` (nfl-amfb) is **never trained on**,
  any split: its test split is the benchmark (`docs/detector-eval.md`), and its frames are NFL
  All-22 film, which the licence rule excludes anyway.
- The Commons photos in `scripts/detector/commons-pd.json` are refused by title in `commons.py`.
- Every candidate training image (CC BY sets, PD frames, PD photos) is compared by 64-bit pHash
  against every held-out image; within 8 bits (re-encodes, resizes, neighbouring video frames)
  it is dropped at fetch time, and `assemble.py` repeats the check on the final set and refuses
  to train if anything slips through.
- Report results on the held-out split only; the training sets' own valid splits are for
  checkpoint selection.

## Use the model in the app

1. Run the workflow with `mode=package`, `source_run=<collect run id>`, a new `name` (e.g.
   `football-nano-384-v10`) and `commit=true`. It downloads that run's artifact, writes the
   variants with `training/quantize.py` (fp32, w16 = fp16 weights + Cast, w8 = int8 Conv/MatMul weights
   + DequantizeLinear, and for comparison full fp16 and dynamic int8), scores each on the held-out split
   in onnxruntime (`heldout_eval.py --variant`) and in onnxruntime-web WASM (`eval.mjs --modelFile`), and
   picks the smallest one within 0.01 AP50 of fp32 whose ops all run on WebGPU. If it is at most
   `max_mb` (50) it commits `public/models/<name>-<variant>.onnx`, its `.json` card (bytes, sha256, class
   map, held-out numbers), `<name>-ATTRIBUTION.md` and `<name>-licence-manifest.json` to the branch.
   The run summary has the table for every variant.
2. Point the tier in `src/film/ai/models.ts` at it: `path`, `bytes`, `sha256` (from the `.json`),
   `inputSize`, `classMap` (the card's `classmap`) and `training` (credits shown in Settings >
   Credits). `models.test.ts` checks the committed file against the catalogue byte for byte.

One class: officials are labelled `player` (the pipeline treats `player` and `referee` the same way,
and the COCO teacher can't tell them apart) and balls are dropped (nothing consumes them). The
export's `labels` output is `[1, 300, 2]`: logit 0 is `player` (`classmap.json` `{"0": "player"}`;
the training log measures the index offset) and the last is the no-object slot.
Check it in `lab/film-lab.html?detector=rfdetr` (the default model is the Fast tier).

## Run by hand (Colab / local GPU)

```
pip install "rfdetr[train,onnx]==1.12.1" onnxruntime -r training/requirements.txt
python -m training.assemble --part ./my-coco-export --out ./dataset --mosaics 0.5
python training/train_rfdetr.py --dataset-dir ./dataset --model nano --resolution 384 --epochs 30
```

The coach's own film, labelled, is still the best data there is; add it as another `--part`.

## Size and speed

- fp32 Nano export is ~108-113 MB; int8 weight-only (w8) is 34 MB with the same held-out AP50 and
  runs ~8% slower than fp32 on WASM (it dequantises the weights each frame). Full fp16 does not
  load in onnxruntime (mixed-type Conv). Dynamic int8 (39 MB) ran about 1.8x *faster* than fp32 on
  WASM in run 47037557762 but uses MatMulInteger/DynamicQuantizeLinear, which WebGPU has no kernels for.
- CPU speeds per tier are in `docs/detector-eval.md`; a fine-tuned model at the same size and input
  runs at the same speed as its baseline tier.

## Labelling tips

Label every visible player including partial ones in piles. Mix sideline and end-zone angles,
day and night, and phone footage from the stands, which is what coaches actually have.
