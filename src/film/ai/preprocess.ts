import type { Box, DetClass, Pixels } from './types'

/**
 * Pure pre/post-processing for DETR-style detectors (RF-DETR). Kept separate
 * from detector.ts so it can be unit-tested without onnxruntime.
 */

export const IMAGENET_MEAN: [number, number, number] = [0.485, 0.456, 0.406]
export const IMAGENET_STD: [number, number, number] = [0.229, 0.224, 0.225]

/**
 * Bilinear resize (squash, no letterbox: RF-DETR is trained on square-resized
 * images) + normalisation into a 1x3xSxS Float32 CHW tensor.
 */
export function toTensor(px: Pixels, size: number, mean = IMAGENET_MEAN, std = IMAGENET_STD, out = new Float32Array(3 * size * size)): Float32Array {
  const { width: W, height: H, data } = px
  const sx = W / size
  const sy = H / size
  const plane = size * size
  for (let y = 0; y < size; y++) {
    const fy = Math.min(H - 1, Math.max(0, (y + 0.5) * sy - 0.5))
    const y0 = Math.floor(fy)
    const y1 = Math.min(H - 1, y0 + 1)
    const wy = fy - y0
    for (let x = 0; x < size; x++) {
      const fx = Math.min(W - 1, Math.max(0, (x + 0.5) * sx - 0.5))
      const x0 = Math.floor(fx)
      const x1 = Math.min(W - 1, x0 + 1)
      const wx = fx - x0
      const i00 = (y0 * W + x0) * 4
      const i01 = (y0 * W + x1) * 4
      const i10 = (y1 * W + x0) * 4
      const i11 = (y1 * W + x1) * 4
      const o = y * size + x
      for (let c = 0; c < 3; c++) {
        const top = data[i00 + c] * (1 - wx) + data[i01 + c] * wx
        const bot = data[i10 + c] * (1 - wx) + data[i11 + c] * wx
        const v = (top * (1 - wy) + bot * wy) / 255
        out[c * plane + o] = (v - mean[c]) / std[c]
      }
    }
  }
  return out
}

const sigmoid = (v: number) => 1 / (1 + Math.exp(-v))

/** COCO ids in the 91-slot space used by the original RF-DETR export (person=1, sports ball=37). */
export const COCO91_CLASSMAP: Record<number, DetClass> = { 1: 'player', 37: 'ball' }
/** Contiguous 80-class COCO (person=0, sports ball=32), used by some HF exports. */
export const COCO80_CLASSMAP: Record<number, DetClass> = { 0: 'player', 32: 'ball' }

/**
 * Decode DETR outputs.
 * boxes: [Q,4] normalised (cx, cy, w, h); logits: [Q,C] (sigmoid per class, as RF-DETR uses focal loss).
 * Each (query, mapped class) pair above `threshold` becomes a box in source pixels.
 */
export function decodeDetr(boxes: Float32Array, logits: Float32Array, numQueries: number, numClasses: number, classMap: Record<number, DetClass>, frameW: number, frameH: number, threshold = 0.3): Box[] {
  const out: Box[] = []
  const mapped = Object.keys(classMap).map(Number).filter((c) => c < numClasses)
  for (let q = 0; q < numQueries; q++) {
    for (const c of mapped) {
      const s = sigmoid(logits[q * numClasses + c])
      if (s < threshold) continue
      const cx = boxes[q * 4] * frameW
      const cy = boxes[q * 4 + 1] * frameH
      const w = boxes[q * 4 + 2] * frameW
      const h = boxes[q * 4 + 3] * frameH
      out.push({ x: cx - w / 2, y: cy - h / 2, w, h, score: s, cls: classMap[c], rawCls: c })
    }
  }
  return nms(out, 0.7)
}

/** Class-wise greedy NMS (DETR rarely needs it, but duplicate queries happen on crowded line play). */
export function nms(boxes: Box[], thresh: number): Box[] {
  const sorted = [...boxes].sort((a, b) => b.score - a.score)
  const keep: Box[] = []
  for (const b of sorted) {
    if (keep.some((k) => k.cls === b.cls && iouXYWH(k, b) > thresh)) continue
    keep.push(b)
  }
  return keep
}

function iouXYWH(a: Box, b: Box) {
  const ix = Math.max(0, Math.min(a.x + a.w, b.x + b.w) - Math.max(a.x, b.x))
  const iy = Math.max(0, Math.min(a.y + a.h, b.y + b.h) - Math.max(a.y, b.y))
  const i = ix * iy
  return i / (a.w * a.h + b.w * b.h - i || 1)
}
