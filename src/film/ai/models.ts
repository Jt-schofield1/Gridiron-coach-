/**
 * Detector model catalogue and device-tier selection. Pure TypeScript (no DOM
 * imports) so the Node evaluation script (scripts/detector/eval.mjs) loads the
 * exact same URLs, input sizes and preprocessing the browser uses.
 *
 * Every model here is Apache-2.0 (see MODELS.md). RF-DETR Atto/Femto/Pico/XL/2XL
 * are under the PML licence and must never be added.
 */

export type TierId = 'fast' | 'balanced' | 'accurate'
/** What the coach picked in the film room: a tier, or let the device decide. */
export type TierChoice = 'auto' | TierId

export interface ModelTier {
  id: TierId
  label: string
  /** one line for the settings sheet */
  blurb: string
  model: string
  /** Hugging Face repo (onnx-community, Apache-2.0) */
  repo: string
  /** pinned commit so a cached file never silently changes under us */
  revision: string
  file: string
  /** exact size of `file`, from the Hugging Face API */
  bytes: number
  /** square input side the export was traced at */
  inputSize: number
  /** COCO val2017 AP50:95 published by the RF-DETR authors */
  cocoAp: number
  /** input normalisation (ImageNet for RF-DETR), applied after scaling pixels to 0..1 */
  mean: [number, number, number]
  std: [number, number, number]
  /** licence of the weights + where it is stated */
  licence: { name: string; url: string }
}

// Duplicated from preprocess.ts on purpose: this file has no runtime imports so Node can load it directly.
const IMAGENET = { mean: [0.485, 0.456, 0.406] as [number, number, number], std: [0.229, 0.224, 0.225] as [number, number, number] }
const apache = (repo: string) => ({ name: 'Apache-2.0', url: `https://huggingface.co/${repo}` })

export const HF_BASE = 'https://huggingface.co'

export const TIERS: Record<TierId, ModelTier> = {
  fast: {
    id: 'fast',
    label: 'Fast',
    blurb: 'Smallest model. Best for iPad and computers without fast graphics.',
    model: 'RF-DETR Nano',
    repo: 'onnx-community/rfdetr_nano-ONNX',
    revision: 'eae21cee0687a91bcf9fa071605c48d7705d2d91',
    file: 'onnx/model.onnx',
    bytes: 108_074_865,
    inputSize: 384,
    cocoAp: 48.4,
    ...IMAGENET,
    licence: apache('onnx-community/rfdetr_nano-ONNX'),
  },
  balanced: {
    id: 'balanced',
    label: 'Balanced',
    blurb: 'Finds more players in wide shots. Needs WebGPU graphics to stay quick.',
    model: 'RF-DETR Small',
    repo: 'onnx-community/rfdetr_small-ONNX',
    revision: '63463b68b200177d1fea7015f11f3cebb0ba4eeb',
    file: 'onnx/model.onnx',
    bytes: 114_680_416,
    inputSize: 512,
    cocoAp: 53.0,
    ...IMAGENET,
    licence: apache('onnx-community/rfdetr_small-ONNX'),
  },
  accurate: {
    id: 'accurate',
    label: 'Accurate',
    blurb: 'Largest model. Slowest; for a laptop with good graphics and time to spare.',
    model: 'RF-DETR Medium',
    repo: 'onnx-community/rfdetr_medium-ONNX',
    revision: '8553cefdd984bbaeb9d9ca8743d6a6a1c3e29dce',
    file: 'onnx/model.onnx',
    bytes: 121_015_411,
    inputSize: 576,
    cocoAp: 54.7,
    ...IMAGENET,
    licence: apache('onnx-community/rfdetr_medium-ONNX'),
  },
}

/**
 * Stock COCO weights kept outside the tiers: the held-out baseline for a fine-tuned student
 * (training/heldout_eval.py reads `nanoStock` from this file).
 */
export const STOCK: Record<'nanoStock', ModelTier> = {
  nanoStock: {
    id: 'fast',
    label: 'Fast (standard)',
    blurb: 'The stock RF-DETR Nano, trained on everyday photos (COCO) rather than football film.',
    model: 'RF-DETR Nano',
    repo: 'onnx-community/rfdetr_nano-ONNX',
    revision: 'eae21cee0687a91bcf9fa071605c48d7705d2d91',
    file: 'onnx/model.onnx',
    bytes: 108_074_865,
    inputSize: 384,
    cocoAp: 48.4,
    ...IMAGENET,
    licence: apache('onnx-community/rfdetr_nano-ONNX'),
  },
}

export const TIER_ORDER: TierId[] = ['fast', 'balanced', 'accurate']

export function modelUrl(t: ModelTier): string {
  return `${HF_BASE}/${t.repo}/resolve/${t.revision}/${t.file}`
}

export const megabytes = (bytes: number) => Math.round(bytes / 1e6)

/** The detector settings for a tier (structurally a Partial<DetectorConfig>). */
export function tierConfig(t: ModelTier) {
  return { modelUrl: modelUrl(t), expectedBytes: t.bytes, inputSize: t.inputSize, mean: t.mean, std: t.std }
}

export interface DeviceCaps {
  /** navigator.gpu returned an adapter */
  webgpu: boolean
  /** iPad / iPhone / Android tablet or phone (touch-first, thermally limited) */
  mobile: boolean
  /** navigator.deviceMemory in GB (Chromium only; capped at 8) */
  memoryGB?: number
  cores: number
}

/**
 * Pick the tier for a device. Measured speeds are in docs/detector-eval.md:
 * on WASM even Nano is the only tier that keeps a breakdown practical, so
 * anything without WebGPU (or any phone/tablet) gets Fast. A laptop/desktop
 * with WebGPU, at least 8 GB and 4+ cores gets Balanced.
 */
export function recommendTier(c: DeviceCaps): TierId {
  if (!c.webgpu || c.mobile) return 'fast'
  if (c.memoryGB !== undefined && c.memoryGB < 8) return 'fast'
  if (c.cores < 4) return 'fast'
  return 'balanced'
}

export function resolveTier(choice: TierChoice, c: DeviceCaps): TierId {
  return choice === 'auto' ? recommendTier(c) : choice
}

/** iPadOS reports itself as a Mac; a Mac with a touch screen is an iPad. */
export function isMobileUA(ua: string, maxTouchPoints: number): boolean {
  if (/iPad|iPhone|iPod|Android|Mobile/i.test(ua)) return true
  return /Macintosh/.test(ua) && maxTouchPoints > 1
}

type GpuNavigator = Navigator & { gpu?: { requestAdapter(): Promise<unknown> }; deviceMemory?: number }

let capsPromise: Promise<DeviceCaps> | null = null

/** Probe the device once (WebGPU adapter, memory, cores, form factor). Works in a window or a worker. */
export function probeDevice(): Promise<DeviceCaps> {
  capsPromise ??= (async () => {
    const nav = (globalThis as { navigator?: GpuNavigator }).navigator
    let webgpu = false
    if (nav?.gpu) {
      try {
        webgpu = !!(await nav.gpu.requestAdapter())
      } catch {
        webgpu = false
      }
    }
    return {
      webgpu,
      mobile: nav ? isMobileUA(nav.userAgent ?? '', nav.maxTouchPoints ?? 0) : false,
      memoryGB: nav?.deviceMemory,
      cores: nav?.hardwareConcurrency ?? 1,
    }
  })()
  return capsPromise
}
