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
}

export const HF_BASE = 'https://huggingface.co'

export const TIERS: Record<TierId, ModelTier> = {
  fast: {
    id: 'fast',
    label: 'Fast',
    blurb: 'Smallest model. Best for iPad and computers without fast graphics.',
    model: 'RF-DETR Nano',
    repo: 'onnx-community/rfdetr_nano-ONNX',
    revision: 'main',
    file: 'onnx/model.onnx',
    bytes: 108_074_865,
    inputSize: 384,
    cocoAp: 48.4,
  },
  balanced: {
    id: 'balanced',
    label: 'Balanced',
    blurb: 'Finds more players in wide shots. Needs WebGPU graphics to stay quick.',
    model: 'RF-DETR Small',
    repo: 'onnx-community/rfdetr_small-ONNX',
    revision: 'main',
    file: 'onnx/model.onnx',
    bytes: 114_680_416,
    inputSize: 512,
    cocoAp: 53.0,
  },
  accurate: {
    id: 'accurate',
    label: 'Accurate',
    blurb: 'Largest model. Slowest; for a laptop with good graphics and time to spare.',
    model: 'RF-DETR Medium',
    repo: 'onnx-community/rfdetr_medium-ONNX',
    revision: 'main',
    file: 'onnx/model.onnx',
    bytes: 121_015_411,
    inputSize: 576,
    cocoAp: 54.7,
  },
}

export const TIER_ORDER: TierId[] = ['fast', 'balanced', 'accurate']

export function modelUrl(t: ModelTier): string {
  return `${HF_BASE}/${t.repo}/resolve/${t.revision}/${t.file}`
}

export const megabytes = (bytes: number) => Math.round(bytes / 1e6)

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
