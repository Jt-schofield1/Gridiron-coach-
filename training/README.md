# Training a football detector (RF-DETR fine-tuning)

The film engine (`src/film/ai/`) ships with COCO-pretrained RF-DETR (Apache-2.0). On real
all-22 style American-football frames it finds about 55% of players at the app threshold with
about 75% precision (AP50 0.65-0.69, `docs/detector-eval.md`); tiling raises recall but not AP50.
That is a domain gap, so this folder fine-tunes a small RF-DETR on football data and exports an
ONNX file that drops straight into the browser engine.

## Pipeline

Everything runs from `.github/workflows/finetune.yml` (Actions > Detector fine-tune > Run workflow).
The dev sandbox cannot reach Roboflow, Commons, DVIDS or Kaggle, so all network work happens there.

```
CPU runner (GitHub)                                   Kaggle kernel (free T4, private)
 held-out hashes  (leakage.py)                         pseudolabel.py  teacher RF-DETR Large
 sources/roboflow_ccby.py  CC BY sets -> COCO                          full + flip + 3x2 tiles, WBF
 sources/commons.py        PD-USGov photos + video                     field mask, ByteTrack, size, grey fill
 sources/dvids.py          PD video (needs key)        assemble.py     merge + held-out check + augment.py mosaics
 frames.py                 ffmpeg 10 fps, pHash        train_rfdetr.py student Nano/Small, ONNX export
        |  private Kaggle dataset (data.tar, code, params)         |  out/: .onnx, classmap.json, model-card.json,
        +------------------------------------------------------->+       ATTRIBUTION.md, licence-manifest.json
CPU runner: eval.mjs baseline vs fine-tuned on the held-out nfl-amfb test split -> step summary + artifact
```

| Step | File | What it does |
| --- | --- | --- |
| Held-out hashes | `leakage.py hash` | pHash of every held-out eval image (nfl-amfb test split, the Commons photos in `scripts/detector/commons-pd.json`). |
| CC BY sets | `sources/roboflow_ccby.py` | Reads each candidate's licence from the Roboflow API, vets it (`licences.py`), downloads COCO, maps every person class to `player`, drops balls, dedups across sets by pHash, drops anything near a held-out image. Writes `roboflow-manifest.json` and `ATTRIBUTION.md`. `--thumbs N` prints sample frames to the log for a human footage check. |
| PD media | `sources/commons.py`, `sources/dvids.py` | MediaWiki / DVIDS search; licence verified **per file** from `extmetadata` (PD-USGov template or category, no "courtesy" or network credit). DVIDS only runs when `DVIDS_API_KEY` is set. Commons downloads are spaced 1.5 s apart, honour Retry-After, fetch 720p/480p transcodes of videos, and stop (keeping what they have) after 6 files in a row get HTTP 429 or after 45 min. |
| Frames | `frames.py` | ffmpeg at 10 fps (tracking), shot cuts by pHash jumps, every 5th frame (2 fps) is a training candidate; dedup + held-out check. |
| Pseudo-labels | `pseudolabel.py` | Teacher RF-DETR Large on the full frame, its flip and a 3x2 tile grid (25% overlap); weighted box fusion (`ensemble-boxes`) with scores rescaled by how many passes could see the box. Filters: frames under 25% field skipped; boxes with under 30% of their bottom half on the field dropped; ByteTrack (`supervision`) keeps >= 0.5, keeps 0.2-0.5 only on tracks >= 8 frames at 10 fps, interpolates gaps <= 3; boxes far off their row band's median height and unconfirmed boxes are painted grey. Split by source game. |
| Assemble | `assemble.py`, `augment.py` | Merges the CC BY sets and pseudo-labels, **fails the build** if any image is within 8 bits of a held-out image, then adds zoom-out mosaics: 2-4 images downscaled 0.1-0.5x onto a field-coloured canvas, with flip, brightness and motion blur. |
| Train + export | `train_rfdetr.py` | Student RF-DETR Nano (384) or Small (512) from COCO weights; RF-DETR's own flip + multi-scale aug on top; `model.export(shape=(S,S), opset_version=17)`; `classmap.json` from the logits. |
| Eval | `scripts/detector/eval.mjs` | Browser code path; baseline tier vs `--modelFile --classmap` on the held-out set. |

Run options: `student` (nano/small), `resolution` (384/512), `epochs`, `sources`, `teacher`,
`max_frames`, `smoke`, `collect`. A Kaggle GPU session is capped at 12 h and an Actions job at 6 h:
if training outlives the job, re-run with `collect=true` to wait for the kernel and evaluate it.
`smoke=true` skips Kaggle and runs the same kernel on the CPU runner with a handful of images and
one epoch of Nano (teacher Nano), to prove the plumbing.

Secrets (Settings > Secrets and variables > Actions): `ROBOFLOW_API_KEY` (free Roboflow key),
`KAGGLE_USERNAME` + `KAGGLE_KEY` (Kaggle > Settings > API > Create New Token; the account must be
phone-verified for GPU and internet in kernels), optional `DVIDS_API_KEY`. The first job reports
each as present/missing and stops a real run with instructions if Kaggle's are missing.

Unit tests (synthetic data, no network): `pip install -r training/requirements.txt && python -m pytest training/tests`;
CI runs them in `.github/workflows/training-tests.yml` when `training/` changes.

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
its sample frames (`THUMB` lines in the data job log) and written a decision into `licences.MANUAL`.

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

```ts
createRfDetr({
  modelUrl: '/models/rfdetr-nano-football-384.onnx', // or an R2 URL
  inputSize: 384,
  classMap: { 1: 'player' }, // paste classmap.json
})
```

One class: officials are labelled `player` (the pipeline treats `player` and `referee` the same way,
and the COCO teacher can't tell them apart) and balls are dropped (nothing consumes them).
Check it in `lab/film-lab.html?detector=rfdetr&model=/models/rfdetr-nano-football-384.onnx`.

## Run by hand (Colab / local GPU)

```
pip install "rfdetr[train,onnx]==1.12.1" onnxruntime -r training/requirements.txt
python -m training.assemble --part ./my-coco-export --out ./dataset --mosaics 0.5
python training/train_rfdetr.py --dataset-dir ./dataset --model nano --resolution 384 --epochs 30
```

The coach's own film, labelled, is still the best data there is; add it as another `--part`.

## Size and speed

- fp32 Nano export is ~108-113 MB. Self-host it, cache it (Cache Storage), consider fp16 on WebGPU.
- Dynamic int8 quantisation gave a 30 MB file but ran *slower* than fp32 on WASM in our test.
- CPU speeds per tier are in `docs/detector-eval.md`; a fine-tuned model at the same size and input
  runs at the same speed as its baseline tier.

## Labelling tips

Label every visible player including partial ones in piles. Mix sideline and end-zone angles,
day and night, and phone footage from the stands, which is what coaches actually have.
