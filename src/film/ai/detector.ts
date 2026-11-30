import type * as OrtNS from 'onnxruntime-web'
import { COCO80_CLASSMAP, COCO91_CLASSMAP, decodeDetr, IMAGENET_MEAN, IMAGENET_STD, toTensor } from './preprocess'
import type { Box, DetClass, Pixels } from './types'

/**
 * RF-DETR detector on onnxruntime-web: WebGPU when available (Chrome/Edge,
 * Safari 26+), WASM otherwise. Runs in a worker or on the main thread.
 *
 * Model contract (both are handled automatically):
 *  - RF-DETR's own `model.export()`:  input `input` [1,3,S,S] -> `dets` [1,Q,4] (cxcywh, 0..1), `labels` [1,Q,C] logits
 *  - HF / transformers.js layout:     input `pixel_values`    -> `pred_boxes` [1,Q,4], `logits` [1,Q,C]
 * A fine-tuned football model drops in by changing `modelUrl` + `classMap`
 * (e.g. {0:'player', 1:'referee', 2:'ball'}); see training/README.md.
 */
export interface DetectorConfig {
  modelUrl: string
  /** square input side; RF-DETR Nano = 384 */
  inputSize: number
  /** raw class id -> our class. 'auto' picks COCO-91 or COCO-80 from the logits width. */
  classMap: Record<number, DetClass> | 'auto'
  threshold: number
  backend: 'auto' | 'webgpu' | 'wasm'
  /** where ORT fetches its .wasm/.mjs runtime files (bundler-provided URLs or a directory URL) */
  wasmPaths?: string | { wasm?: string; mjs?: string }
  numThreads?: number
  mean?: [number, number, number]
  std?: [number, number, number]
}

/**
 * Baseline: RF-DETR Nano COCO (Apache-2.0) from Hugging Face. NOTE: the exact
 * file path inside the onnx-community repo was not verifiable from the build
 * container (huggingface.co was blocked by its network policy); check the repo
 * file list and adjust if needed. Self-hosting the file (R2/public/) is recommended
 * so the app works offline after first load.
 */
export const DEFAULT_MODEL_URL = 'https://huggingface.co/onnx-community/rfdetr_nano-ONNX/resolve/main/onnx/model.onnx'

export const DEFAULT_DETECTOR: DetectorConfig = {
  modelUrl: DEFAULT_MODEL_URL,
  inputSize: 384,
  classMap: 'auto',
  threshold: 0.35,
  backend: 'auto',
}

export interface Detector {
  readonly backend: string
  detect(px: Pixels): Promise<Box[]>
  dispose(): Promise<void>
}

async function hasWebGPU(): Promise<boolean> {
  const gpu = (globalThis.navigator as Navigator & { gpu?: { requestAdapter(): Promise<unknown> } })?.gpu
  if (!gpu) return false
  try {
    return !!(await gpu.requestAdapter())
  } catch {
    return false
  }
}

export async function createRfDetr(cfg: Partial<DetectorConfig> = {}, onProgress?: (msg: string) => void): Promise<Detector> {
  const c: DetectorConfig = { ...DEFAULT_DETECTOR, ...cfg }
  const ort: typeof OrtNS = await import('onnxruntime-web/webgpu')
  if (c.wasmPaths) ort.env.wasm.wasmPaths = c.wasmPaths
  const isolated = (globalThis as { crossOriginIsolated?: boolean }).crossOriginIsolated === true
  const hc = (globalThis.navigator as Navigator | undefined)?.hardwareConcurrency ?? 1
  ort.env.wasm.numThreads = c.numThreads ?? (isolated ? Math.min(4, hc) : 1)

  const wantGpu = c.backend === 'webgpu' || (c.backend === 'auto' && (await hasWebGPU()))
  onProgress?.(`downloading model ${c.modelUrl}`)
  const res = await fetch(c.modelUrl)
  if (!res.ok) throw new Error(`model download failed: HTTP ${res.status} ${c.modelUrl}`)
  const bytes = new Uint8Array(await res.arrayBuffer())
  onProgress?.(`model ${(bytes.length / 1e6).toFixed(1)} MB; creating ${wantGpu ? 'webgpu' : 'wasm'} session`)

  let session: OrtNS.InferenceSession
  let backend = wantGpu ? 'webgpu' : 'wasm'
  try {
    session = await ort.InferenceSession.create(bytes, { executionProviders: wantGpu ? ['webgpu', 'wasm'] : ['wasm'], graphOptimizationLevel: 'all' })
  } catch (e) {
    if (!wantGpu) throw e
    onProgress?.(`webgpu session failed (${String(e)}), falling back to wasm`)
    backend = 'wasm'
    session = await ort.InferenceSession.create(bytes, { executionProviders: ['wasm'], graphOptimizationLevel: 'all' })
  }
  if (backend === 'wasm') backend = `wasm x${ort.env.wasm.numThreads}`

  const inName = session.inputNames.includes('pixel_values') ? 'pixel_values' : session.inputNames[0]
  const boxName = session.outputNames.find((n) => n === 'dets' || n === 'pred_boxes') ?? session.outputNames[0]
  const logitName = session.outputNames.find((n) => n === 'labels' || n === 'logits') ?? session.outputNames[1]
  const S = c.inputSize
  const buf = new Float32Array(3 * S * S)

  return {
    backend,
    async detect(px: Pixels): Promise<Box[]> {
      toTensor(px, S, c.mean ?? IMAGENET_MEAN, c.std ?? IMAGENET_STD, buf)
      const input = new ort.Tensor('float32', buf, [1, 3, S, S])
      const out = await session.run({ [inName]: input })
      const b = out[boxName]
      const l = out[logitName]
      const Q = b.dims[1]
      const C = l.dims[2]
      const map = c.classMap === 'auto' ? (C >= 91 ? COCO91_CLASSMAP : COCO80_CLASSMAP) : c.classMap
      const boxes = decodeDetr((await b.getData()) as Float32Array, (await l.getData()) as Float32Array, Q, C, map, px.width, px.height, c.threshold)
      b.dispose()
      l.dispose()
      return boxes
    },
    async dispose() {
      await session.release()
    },
  }
}
