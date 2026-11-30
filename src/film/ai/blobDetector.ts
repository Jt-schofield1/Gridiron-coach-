import type { Detector } from './detector'
import { isGrass, rgbToLab } from './teams'
import type { Box, Pixels } from './types'

/**
 * Model-free fallback detector: "everything on the grass that is not grass and
 * is roughly player-shaped". Used when the ML model is unavailable (offline
 * first run, blocked download) and by the synthetic test harness.
 *
 * It is NOT a replacement for RF-DETR on real film: players in a pile merge
 * into one blob, painted logos/numbers and sideline crowds create false
 * positives, and it cannot tell a referee from a player.
 */
export interface BlobOptions {
  /** analyse at this width (px) for speed */
  workWidth?: number
  /** min/max blob area as a fraction of the frame */
  minArea?: number
  maxArea?: number
  /** morphological opening radius in work pixels (removes painted lines) */
  open?: number
  /** expected height/width of one player blob (used to split merged rows) */
  playerAspect?: number
}

export function blobDetect(px: Pixels, o: BlobOptions = {}): Box[] {
  const ww = Math.min(px.width, o.workWidth ?? 320)
  const f = px.width / ww
  const wh = Math.floor(px.height / f)
  const N = ww * wh
  const mask = new Uint8Array(N)
  for (let y = 0; y < wh; y++)
    for (let x = 0; x < ww; x++) {
      const i = (Math.floor(y * f) * px.width + Math.floor(x * f)) * 4
      const lab = rgbToLab(px.data[i], px.data[i + 1], px.data[i + 2])
      mask[y * ww + x] = isGrass(lab) ? 0 : 1
    }
  // Opening removes thin painted lines/hash marks; closing re-joins a player's
  // helmet/jersey/pants into one blob.
  const r = o.open ?? 1
  const opened = dilate(erode(mask, ww, wh, r), ww, wh, r)
  const closed = erode(dilate(opened, ww, wh, 2), ww, wh, 2)

  const labels = new Int32Array(N).fill(-1)
  const boxes: Box[] = []
  const minA = (o.minArea ?? 0.00025) * N
  const maxA = (o.maxArea ?? 0.06) * N
  const stack: number[] = []
  const comps: { id: number; x0: number; y0: number; x1: number; y1: number; area: number }[] = []
  for (let s = 0; s < N; s++) {
    if (!closed[s] || labels[s] >= 0) continue
    let x0 = ww, y0 = wh, x1 = 0, y1 = 0, area = 0
    labels[s] = s
    stack.push(s)
    while (stack.length) {
      const p = stack.pop()!
      const x = p % ww
      const y = (p - x) / ww
      area++
      if (x < x0) x0 = x
      if (x > x1) x1 = x
      if (y < y0) y0 = y
      if (y > y1) y1 = y
      for (const q of [p - 1, p + 1, p - ww, p + ww]) {
        if (q < 0 || q >= N) continue
        if ((q === p - 1 && x === 0) || (q === p + 1 && x === ww - 1)) continue
        if (closed[q] && labels[q] < 0) {
          labels[q] = s
          stack.push(q)
        }
      }
    }
    if (area < minA || area > maxA) continue
    if ((y1 - y0 + 1) / (x1 - x0 + 1) < 0.7) continue
    comps.push({ id: s, x0, y0, x1, y1, area })
  }

  // Expected single-player height as a function of image row (perspective):
  // least-squares fit h = a + b * bottom over blobs that look like one player.
  const singles = comps.filter((c) => {
    const asp = (c.y1 - c.y0 + 1) / (c.x1 - c.x0 + 1)
    return asp >= 2.2 && asp <= 4.5
  })
  const pa = o.playerAspect ?? 3
  let fitA = 0
  let fitB = 0
  if (singles.length >= 3) {
    const n = singles.length
    const xs = singles.map((c) => c.y1)
    const ys = singles.map((c) => c.y1 - c.y0 + 1)
    const mx = xs.reduce((p, q) => p + q, 0) / n
    const my = ys.reduce((p, q) => p + q, 0) / n
    const sxx = xs.reduce((p, q) => p + (q - mx) ** 2, 0)
    fitB = sxx > 1e-6 ? xs.reduce((p, q, i) => p + (q - mx) * (ys[i] - my), 0) / sxx : 0
    fitA = my - fitB * mx
  }
  const playerH = (bottom: number) => (singles.length >= 3 ? Math.max(4, fitA + fitB * bottom) : 0)

  for (const c of comps) {
    const bw = c.x1 - c.x0 + 1
    const bh = c.y1 - c.y0 + 1
    const fill = c.area / (bw * bh)
    const score = Math.min(0.95, 0.4 + fill * 0.6)
    const P = playerH(c.y1)
    if (!P) {
      // No reference size: split tall blobs by aspect only.
      const k = Math.max(1, Math.min(8, Math.round(bh / bw / pa)))
      for (let j = 0; j < k; j++) boxes.push({ x: c.x0 * f, y: (c.y0 + (j * bh) / k) * f, w: bw * f, h: (bh / k) * f, score: k > 1 ? score * 0.8 : score, cls: 'player' })
      continue
    }
    // Players in a row on a sideline view overlap into one blob. Split into
    // columns of player width, then stack player-height boxes inside each column
    // (feet evenly spaced between the column's top + P and its bottom).
    const pw = P / pa
    const kx = Math.max(1, Math.min(6, Math.round(bw / pw)))
    for (let cx = 0; cx < kx; cx++) {
      const cx0 = c.x0 + Math.floor((cx * bw) / kx)
      const cx1 = c.x0 + Math.floor(((cx + 1) * bw) / kx) - 1
      let ty = -1
      let by = -1
      for (let y = c.y0; y <= c.y1; y++)
        for (let x = cx0; x <= cx1; x++)
          if (labels[y * ww + x] === c.id) {
            if (ty < 0) ty = y
            by = y
            break
          }
      if (ty < 0) continue
      const colH = by - ty + 1
      if (colH < P * 0.5) continue
      const ky = 1 + Math.max(0, Math.min(6, Math.round((colH - P) / (0.5 * P))))
      const split = kx > 1 || ky > 1
      for (let j = 0; j < ky; j++) {
        const bottom = ky === 1 ? by : ty + P + ((by - ty - P) * j) / (ky - 1)
        const h = ky === 1 ? colH : P
        boxes.push({ x: cx0 * f, y: (bottom - h + 1) * f, w: (cx1 - cx0 + 1) * f, h: h * f, score: split ? score * 0.8 : score, cls: 'player' })
      }
    }
  }
  return boxes
}

function erode(m: Uint8Array, w: number, h: number, r: number): Uint8Array {
  return morph(m, w, h, r, true)
}
function dilate(m: Uint8Array, w: number, h: number, r: number): Uint8Array {
  return morph(m, w, h, r, false)
}
/** Separable square structuring element. */
function morph(m: Uint8Array, w: number, h: number, r: number, isErode: boolean): Uint8Array {
  if (r <= 0) return m
  const tmp = new Uint8Array(m.length)
  const out = new Uint8Array(m.length)
  for (let y = 0; y < h; y++)
    for (let x = 0; x < w; x++) {
      let v = isErode ? 1 : 0
      for (let k = -r; k <= r; k++) {
        const xx = Math.min(w - 1, Math.max(0, x + k))
        const s = m[y * w + xx]
        if (isErode ? !s : s) {
          v = isErode ? 0 : 1
          break
        }
      }
      tmp[y * w + x] = v
    }
  for (let y = 0; y < h; y++)
    for (let x = 0; x < w; x++) {
      let v = isErode ? 1 : 0
      for (let k = -r; k <= r; k++) {
        const yy = Math.min(h - 1, Math.max(0, y + k))
        const s = tmp[yy * w + x]
        if (isErode ? !s : s) {
          v = isErode ? 0 : 1
          break
        }
      }
      out[y * w + x] = v
    }
  return out
}

export function createBlobDetector(o: BlobOptions = {}): Detector {
  return {
    backend: 'blob (model-free)',
    detect: async (px) => blobDetect(px, o),
    dispose: async () => {},
  }
}
