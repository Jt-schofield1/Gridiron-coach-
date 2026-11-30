# Training a football detector (RF-DETR Nano)

The film engine (`src/film/ai/`) ships with the COCO-pretrained RF-DETR Nano as a
baseline: it detects `person` and `sports ball`. It cannot tell players from
referees or coaches on the sideline, and it struggles with piles at the line.
This folder fine-tunes it on football data and exports an ONNX file that drops
straight into the browser engine. **No model has been trained yet.**

## Licences

| Piece | Licence | Notes |
| --- | --- | --- |
| RF-DETR code + Nano weights | Apache-2.0 | OK for us. Do not use Ultralytics/YOLO (AGPL). |
| Seed data: Roboflow Universe `bronkscottema/football-players-zm06l` | listed as public domain on Universe | Re-check the dataset page before shipping; record it in the model card. |
| Our own film | the coach's | Labelling the coach's own games is the best data you can get. |

## Run on Google Colab (free T4)

1. New notebook, Runtime > Change runtime type > T4 GPU.
2. Add a Colab secret `ROBOFLOW_API_KEY` (free Roboflow account) and expose it:
   ```python
   from google.colab import userdata; import os
   os.environ["ROBOFLOW_API_KEY"] = userdata.get("ROBOFLOW_API_KEY")
   ```
3. Upload `train_rfdetr.py` (or `!wget` it from the repo) and run:
   ```
   !pip install -q "rfdetr[train]" roboflow onnx onnxruntime
   !python train_rfdetr.py --roboflow-workspace bronkscottema \
       --roboflow-project football-players-zm06l --roboflow-version 1 --epochs 40
   ```
   Check the version number on the dataset page. 40 epochs of Nano at 384 px on a
   few thousand images is roughly 1 to 2 h on a T4 (estimate, not measured).
4. Download `output/rfdetr-nano-football/onnx/rfdetr-nano-football.onnx` and `classmap.json`.

Local alternative: `python train_rfdetr.py --dataset-dir ./my-coco-export`.

## Use it in the app

```ts
createRfDetr({
  modelUrl: '/models/rfdetr-nano-football.onnx', // or an R2 URL
  inputSize: 384,
  classMap: { 1: 'player', 2: 'referee', 3: 'ball' }, // paste classmap.json
})
```

Then open `lab/film-lab.html?detector=rfdetr&model=/models/rfdetr-nano-football.onnx` to check it.

## Size and speed

- fp32 Nano export is ~113 MB (measured). That is a lot for an iPad on stadium Wi-Fi:
  self-host it, cache it (Cache Storage), and consider fp16 (half the size; WebGPU only).
- Dynamic int8 quantisation (`onnxruntime.quantization.quantize_dynamic`) gave a 30 MB file,
  but it ran *slower* than fp32 on the WASM backend in our test (1.24 vs 1.78 frames/s, 4 threads).
  Prefer fp16 + WebGPU on capable devices.
- Measured in the build container (no GPU, 4 vCPU, headless Chromium 158, random weights so
  speed is representative but detections are not): fp32 WASM 0.66 frames/s single-thread,
  ~1.4 to 1.8 frames/s with 4 threads (needs cross-origin isolation). WebGPU was not
  available headless and is unmeasured.

## Labelling tips

Classes: `player`, `referee`, `ball` (keep it to these three; team comes from jersey colour).
Label every visible player including partial ones in piles. Mix sideline and end-zone angles,
day and night, and phone footage from the stands, which is what coaches actually have.
