import type { Pixels } from './types'

/**
 * Motion energy via frame differencing on downscaled grayscale frames.
 * Pure functions: callers downscale with a canvas (fast, GPU) or use `toGray`.
 */

/** RGBA -> grayscale (BT.601 luma), with optional box-filter downscale by integer factor. */
export function toGray(px: Pixels, factor = 1): { data: Uint8Array; width: number; height: number } {
  const f = Math.max(1, Math.floor(factor))
  const w = Math.floor(px.width / f)
  const h = Math.floor(px.height / f)
  const out = new Uint8Array(w * h)
  const src = px.data
  const n = f * f
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      let acc = 0
      for (let dy = 0; dy < f; dy++) {
        let i = ((y * f + dy) * px.width + x * f) * 4
        for (let dx = 0; dx < f; dx++, i += 4) acc += 0.299 * src[i] + 0.587 * src[i + 1] + 0.114 * src[i + 2]
      }
      out[y * w + x] = acc / n
    }
  }
  return { data: out, width: w, height: h }
}

export interface MotionSample {
  /** fraction of pixels whose |diff| exceeds `pixelThreshold` (0..1) */
  changed: number
  /** mean absolute difference, 0..255 */
  mad: number
}

/** Compare two equally sized grayscale frames. `pixelThreshold` rejects sensor noise / compression shimmer. */
export function frameDiff(a: Uint8Array, b: Uint8Array, pixelThreshold = 14): MotionSample {
  if (a.length !== b.length) throw new Error('frameDiff: size mismatch')
  let changed = 0
  let sum = 0
  for (let i = 0; i < a.length; i++) {
    const d = Math.abs(a[i] - b[i])
    sum += d
    if (d > pixelThreshold) changed++
  }
  return { changed: changed / a.length, mad: sum / a.length }
}

/** Stateful helper: push gray frames, get a motion sample per frame (first frame = 0). */
export class MotionMeter {
  private prev: Uint8Array | null = null
  private pixelThreshold: number
  constructor(pixelThreshold = 14) {
    this.pixelThreshold = pixelThreshold
  }
  push(gray: Uint8Array): MotionSample {
    const p = this.prev
    this.prev = gray
    if (!p || p.length !== gray.length) return { changed: 0, mad: 0 }
    return frameDiff(p, gray, this.pixelThreshold)
  }
  reset() {
    this.prev = null
  }
}
