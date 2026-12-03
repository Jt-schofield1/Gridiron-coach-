/**
 * Detector model catalogue and device-tier selection. Pure TypeScript (no DOM
 * imports) so the Node evaluation script (scripts/detector/eval.mjs) loads the
 * exact same URLs, input sizes and preprocessing the browser uses.
 *
 * Every model here is Apache-2.0 (see MODELS.md). RF-DETR Atto/Femto/Pico/XL/2XL
 * are under the PML licence and must never be added.
 *
 * Two kinds of file: stock COCO weights pinned on Hugging Face (`repo` + `revision`), and our own
 * fine-tuned football model, committed under public/ and served from the app's own origin (`path`).
 */
import type { DetClass } from './types'

export type TierId = 'fast' | 'balanced' | 'accurate'
/** What the coach picked in the film room: a tier, or let the device decide. */
export type TierChoice = 'auto' | TierId

export interface ModelTier {
  id: TierId
  label: string
  /** one line for the settings sheet */
  blurb: string
  model: string
  /** Hugging Face repo (onnx-community, Apache-2.0); unset for a file the app serves itself */
  repo?: string
  /** pinned commit so a cached file never silently changes under us */
  revision?: string
  /** path inside the Hugging Face repo */
  file?: string
  /**
   * A file the app serves itself (public/, same origin): its URL path. The file name carries the
   * version, so a new model is a new URL and a stored old one is never mistaken for it.
   */
  path?: string
  /** exact size of the file (Hugging Face API, or the committed file) */
  bytes: number
  /** sha256 of the file, checked after download before it is stored (set for files we publish) */
  sha256?: string
  /** square input side the export was traced at */
  inputSize: number
  /** COCO val2017 AP50:95 published by the RF-DETR authors (stock weights only) */
  cocoAp?: number
  /** logit index -> our class; unset = COCO, picked from the logits width */
  classMap?: Record<number, DetClass>
  /** input normalisation (ImageNet for RF-DETR), applied after scaling pixels to 0..1 */
  mean: [number, number, number]
  std: [number, number, number]
  /** licence of the weights + where it is stated */
  licence: { name: string; url: string }
  /** fine-tuned models: what it was trained on, and the attribution its data requires (shown in Settings > Credits) */
  training?: FineTune
}

export interface FineTune {
  /** the stock model it started from */
  base: string
  /** fine-tune workflow run that collected it (and its Kaggle kernel version) */
  run: string
  /** how the file was shrunk for the browser (training/quantize.py), and from how big */
  packaging: string
  /** held-out nfl-amfb test split (18 frames, 501 people), app threshold 0.35, this file vs the stock model, in onnxruntime-web WASM */
  heldout: { recall: number; precision: number; ap50: number; baseline: { recall: number; precision: number; ap50: number } }
  /** training data, each with the credit its licence asks for */
  data: { name: string; by: string; url: string; licence: string; licenceUrl: string; changes?: string }[]
}

// Duplicated from preprocess.ts on purpose: this file has no runtime imports so Node can load it directly.
const IMAGENET = { mean: [0.485, 0.456, 0.406] as [number, number, number], std: [0.229, 0.224, 0.225] as [number, number, number] }
const apache = (repo: string) => ({ name: 'Apache-2.0', url: `https://huggingface.co/${repo}` })

export const HF_BASE = 'https://huggingface.co'

export const TIERS: Record<TierId, ModelTier> = {
  fast: {
    id: 'fast',
    label: 'Fast',
    blurb: 'Trained on football film. Smallest download; best for iPad and computers without fast graphics.',
    model: 'RF-DETR Nano, football',
    path: '/models/football-nano-384-v9-w8.onnx',
    bytes: 33_535_324,
    sha256: '55f7b233d1d8ec3c0c35ea521ecce975594abb84a59a1c8ca7992a5e50076b7f',
    inputSize: 384,
    classMap: { 0: 'player' },
    ...IMAGENET,
    licence: { name: 'Apache-2.0', url: 'https://github.com/roboflow/rf-detr/blob/develop/LICENSE' },
    training: {
      base: 'RF-DETR Nano (COCO), Apache-2.0',
      run: 'fine-tune workflow run 47036280192 (Kaggle kernel v9)',
      packaging: 'Weights stored as 8-bit integers for a 34 MB download (113 MB at full precision), the same accuracy on the held-out check (training/quantize.py, w8)',
      heldout: { recall: 0.767, precision: 0.84, ap50: 0.804, baseline: { recall: 0.545, precision: 0.744, ap50: 0.645 } },
      data: [
        {
          name: 'High School Football',
          by: 'Jonathan Kerbelis (Roboflow Universe)',
          url: 'https://universe.roboflow.com/jonathan-kerbelis-h8vqg/high-school-football-yyjqo',
          licence: 'CC BY 4.0',
          licenceUrl: 'https://creativecommons.org/licenses/by/4.0/',
          changes: 'all person classes (players, officials) relabelled to one "player" class, balls dropped, near-duplicates removed, images resized and augmented (mosaics, flips, brightness, motion blur)',
        },
        {
          name: 'US government football photos and video',
          by: 'US federal agencies (mostly the Department of Defense), via Wikimedia Commons',
          url: 'https://commons.wikimedia.org/wiki/Category:American_football',
          licence: 'Public domain (17 U.S.C. § 105)',
          licenceUrl: 'https://commons.wikimedia.org/wiki/Template:PD-USGov',
          changes: '1617 public-domain files; players boxed automatically by a larger RF-DETR model',
        },
      ],
    },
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
 * (training/heldout_eval.py reads `nanoStock` from this file), and the offline fallback for Fast
 * on a device that stored it before the football model shipped (detectorChoice.ts).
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
  if (t.path) return t.path
  return `${HF_BASE}/${t.repo}/resolve/${t.revision}/${t.file}`
}

export const megabytes = (bytes: number) => Math.round(bytes / 1e6)

/** The detector settings for a tier (structurally a Partial<DetectorConfig>). */
export function tierConfig(t: ModelTier) {
  return { modelUrl: modelUrl(t), expectedBytes: t.bytes, expectedSha256: t.sha256, inputSize: t.inputSize, mean: t.mean, std: t.std, classMap: t.classMap ?? ('auto' as const) }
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
