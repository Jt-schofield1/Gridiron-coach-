import { applyH, HALF_WIDTH, HASH_FROM_CENTER, invertH, type H3 } from './homography'
import type { Pixels } from './types'

/**
 * Synthetic football field frames with exact ground truth, for testing field
 * registration (fieldreg.ts) and for the e2e drop-in clip. Pure TypeScript.
 * Everything is generated, so frames are CC0.
 *
 * A pinhole camera looks at a painted field (yard lines, sidelines, hash ticks,
 * goal lines, numbers) with optional grass stripes, turf, night lighting, worn
 * paint, a scoreboard overlay, players and sensor noise.
 */
export interface Camera {
  /** camera position in field yards (x across, y along, z up) */
  pos: [number, number, number]
  /** point on the ground it looks at */
  look: [number, number]
  /** horizontal field of view, degrees */
  fov: number
  width: number
  height: number
  /** roll, degrees (handheld tilt) */
  roll?: number
}

export interface Look {
  surface?: 'grass' | 'turf'
  night?: boolean
  /** 0 = fresh paint, 1 = mostly gone */
  wear?: number
  /** paint brightness 0..1 (faded lines are greyer) */
  paint?: number
  noise?: number
  overlay?: boolean
  players?: number
  numbers?: boolean
  hash?: keyof typeof HASH_FROM_CENTER
  seed?: number
}

/** Field -> image homography for a pinhole camera over the ground plane z = 0. */
export function cameraH(c: Camera): H3 {
  const [px, py, pz] = c.pos
  const f = [c.look[0] - px, c.look[1] - py, -pz]
  const fl = Math.hypot(...f)
  const fw = f.map((v) => v / fl)
  // right = forward x up
  let r = [fw[1] * 1 - fw[2] * 0, fw[2] * 0 - fw[0] * 1, 0]
  const rl = Math.hypot(...r)
  r = r.map((v) => v / rl)
  // down = forward x right
  let d = [fw[1] * r[2] - fw[2] * r[1], fw[2] * r[0] - fw[0] * r[2], fw[0] * r[1] - fw[1] * r[0]]
  const roll = ((c.roll ?? 0) * Math.PI) / 180
  if (roll) {
    const cr = Math.cos(roll), sr = Math.sin(roll)
    const r2 = r.map((v, i) => cr * v + sr * d[i])
    const d2 = d.map((v, i) => -sr * r[i] + cr * v)
    r = r2
    d = d2
  }
  const foc = c.width / 2 / Math.tan(((c.fov / 2) * Math.PI) / 180)
  const cx = c.width / 2, cy = c.height / 2
  // p_cam = R (X - C); rows r, d, fw. Columns for X = (x, y, 0, 1).
  const R = [r, d, fw]
  const t = R.map((row) => -(row[0] * px + row[1] * py + row[2] * pz))
  const M = [
    [R[0][0], R[0][1], t[0]],
    [R[1][0], R[1][1], t[1]],
    [R[2][0], R[2][1], t[2]],
  ]
  const K = [[foc, 0, cx], [0, foc, cy], [0, 0, 1]]
  const out: number[] = []
  for (let i = 0; i < 3; i++) for (let j = 0; j < 3; j++) out.push(K[i][0] * M[0][j] + K[i][1] * M[1][j] + K[i][2] * M[2][j])
  return out.map((v) => v / out[8]) as H3
}

function rng(seed: number) {
  let s = seed >>> 0 || 1
  return () => ((s = (s * 1664525 + 1013904223) >>> 0) / 2 ** 32)
}
/** Smooth deterministic value noise in 0..1. */
function vnoise(x: number, y: number, seed: number): number {
  const h = (i: number, j: number) => {
    let n = (i * 374761393 + j * 668265263 + seed * 2147483647) | 0
    n = (n ^ (n >>> 13)) * 1274126177
    return ((n ^ (n >>> 16)) >>> 0) / 4294967295
  }
  const i = Math.floor(x), j = Math.floor(y)
  const fx = x - i, fy = y - j
  const u = fx * fx * (3 - 2 * fx), v = fy * fy * (3 - 2 * fy)
  return (h(i, j) * (1 - u) + h(i + 1, j) * u) * (1 - v) + (h(i, j + 1) * (1 - u) + h(i + 1, j + 1) * u) * v
}

type RGB = [number, number, number]

/** Paint colour at a field point (yards), or null for off-field. */
function paintAt(x: number, y: number, look: Look): number {
  const hash = HASH_FROM_CENTER[look.hash ?? 'hs']
  const ax = Math.abs(x)
  const W2 = 0.0555 // half of a 4-inch line
  const wear = look.wear ?? 0
  const intact = (u: number, v: number) => (wear <= 0 ? 1 : vnoise(u * 0.35, v * 0.35, (look.seed ?? 1) + 7) > wear * 0.85 ? 1 : 0.15)
  if (ax <= HALF_WIDTH + W2 && y >= -10 - W2 && y <= 110 + W2) {
    // sidelines and end lines
    if (Math.abs(ax - HALF_WIDTH) <= W2 * 1.6) return intact(x, y)
    if (Math.abs(y + 10) <= W2 * 1.6 || Math.abs(y - 110) <= W2 * 1.6) return intact(x, y)
    if (y >= 0 && y <= 100) {
      const ny = Math.round(y / 5) * 5
      if (Math.abs(y - ny) <= W2 && ax <= HALF_WIDTH) return intact(x, y)
      // hash ticks (2 ft) every yard, centred on the hash
      const iy = Math.round(y)
      if (iy % 5 !== 0 && Math.abs(y - iy) <= W2 && Math.abs(ax - hash) <= 0.333) return intact(x, y)
      // numbers every 10 yards, 6 ft tall boxes 7-9 yd in from the sideline (blocky digits)
      if (look.numbers !== false && ny % 10 === 0 && ny > 0 && ny < 100 && ax >= HALF_WIDTH - 9 && ax <= HALF_WIDTH - 7) {
        const dy = y - ny
        const stroke = (lo: number, hi: number) => dy >= lo && dy <= hi
        const v = ax - (HALF_WIDTH - 9)
        const box = (stroke(-1.7, -0.5) || stroke(0.5, 1.7)) && (v < 0.25 || v > 1.75 || Math.abs(v - 1) < 0.15)
        if (box) return intact(x, y) * 0.95
      }
    } else if (Math.abs(y) <= W2 || Math.abs(y - 100) <= W2) return intact(x, y)
  }
  return 0
}

export function renderField(cam: Camera, look: Look = {}): { px: Pixels; f2i: H3 } {
  const W = cam.width, H = cam.height
  const f2i = cameraH(cam)
  const i2f = invertH(f2i)
  const data = new Uint8ClampedArray(W * H * 4)
  const night = !!look.night
  const turf = look.surface === 'turf'
  const paint = look.paint ?? 1
  const seed = look.seed ?? 1
  const grassA: RGB = turf ? [46, 132, 62] : [58, 122, 46]
  const grassB: RGB = turf ? [46, 132, 62] : [68, 138, 54]
  const white: RGB = [238, 240, 236]
  const lightK = night ? 0.55 : 1
  // which side of the horizon is the ground: w sign under the image centre bottom
  const refW = Math.sign(i2f[6] * (W / 2) + i2f[7] * H + i2f[8])
  const r = rng(seed)
  const sub = [[0.25, 0.25], [0.75, 0.25], [0.25, 0.75], [0.75, 0.75]]
  for (let v = 0; v < H; v++)
    for (let u = 0; u < W; u++) {
      let R = 0, G = 0, B = 0
      for (const [ox, oy] of sub) {
        const iu = u + ox, iv = v + oy
        const w = i2f[6] * iu + i2f[7] * iv + i2f[8]
        let c: RGB
        if (Math.sign(w) !== refW) c = night ? [14, 16, 24] : [128, 150, 180] // sky / stands
        else {
          const p = applyH(i2f, { x: iu, y: iv })
          const ax = Math.abs(p.x)
          if (ax > HALF_WIDTH + 6 || p.y < -16 || p.y > 116) c = night ? [30, 30, 34] : [92, 88, 84] // track / stands
          else {
            const stripe = turf ? 0 : Math.floor((p.y + 100) / 5) % 2
            const base = stripe ? grassB : grassA
            const tex = 0.88 + 0.24 * vnoise(p.x * 1.3, p.y * 1.3, seed)
            c = [base[0] * tex, base[1] * tex, base[2] * tex]
            if (ax > HALF_WIDTH) c = [c[0] * 0.92, c[1] * 0.9, c[2] * 0.92]
            const pa = paintAt(p.x, p.y, look) * paint
            if (pa > 0) c = [c[0] + (white[0] - c[0]) * pa, c[1] + (white[1] - c[1]) * pa, c[2] + (white[2] - c[2]) * pa]
          }
        }
        R += c[0]; G += c[1]; B += c[2]
      }
      // night: light falls off away from the centre of the field
      let k = lightK
      if (night) k *= 0.75 + 0.35 * (1 - Math.min(1, Math.hypot(u / W - 0.5, v / H - 0.6) * 1.6))
      const i = (v * W + u) * 4
      data[i] = (R / 4) * k
      data[i + 1] = (G / 4) * k
      data[i + 2] = (B / 4) * k
      data[i + 3] = 255
    }
  // players: upright boxes standing on the field
  const pr = rng(seed + 99)
  for (let n = 0; n < (look.players ?? 0); n++) {
    const fx = (pr() - 0.5) * 30, fy = 50 + (pr() - 0.5) * 30
    const foot = applyH(f2i, { x: fx, y: fy })
    const a = applyH(f2i, { x: fx, y: fy - 0.5 }), b = applyH(f2i, { x: fx, y: fy + 0.5 })
    const s = Math.hypot(b.x - a.x, b.y - a.y)
    const col: RGB = n % 2 ? [236, 236, 232] : [160, 30, 40]
    fill(data, W, H, foot.x - s * 0.32, foot.y - s * 2, foot.x + s * 0.32, foot.y, col)
  }
  if (look.overlay) {
    // broadcast-style score bug along the bottom with white text strokes
    const y0 = Math.round(H * 0.86), y1 = Math.round(H * 0.95), x0 = Math.round(W * 0.2), x1 = Math.round(W * 0.8)
    fill(data, W, H, x0, y0, x1, y1, [20, 30, 70])
    for (let k = 0; k < 14; k++) {
      const tx = x0 + 12 + k * ((x1 - x0 - 24) / 14)
      fill(data, W, H, tx, y0 + 6, tx + 3, y1 - 6, [250, 250, 250])
      fill(data, W, H, tx, y0 + 6, tx + 14, y0 + 9, [250, 250, 250])
    }
  }
  const amp = look.noise ?? 3
  for (let i = 0; i < data.length; i += 4) {
    const n = (r() - 0.5) * 2 * amp
    data[i] += n
    data[i + 1] += n
    data[i + 2] += n
  }
  return { px: { data, width: W, height: H }, f2i }
}

function fill(d: Uint8ClampedArray, W: number, H: number, x0: number, y0: number, x1: number, y1: number, c: RGB) {
  for (let y = Math.max(0, Math.floor(y0)); y < Math.min(H, Math.ceil(y1)); y++)
    for (let x = Math.max(0, Math.floor(x0)); x < Math.min(W, Math.ceil(x1)); x++) {
      const i = (y * W + x) * 4
      d[i] = c[0]; d[i + 1] = c[1]; d[i + 2] = c[2]
    }
}

/**
 * Mean / max error (yards) of an estimated image->field mapping against the truth,
 * over visible field points, after removing the two ambiguities lines can't
 * resolve: the 5-yard numbering offset and the 180-degree field rotation.
 */
export function fieldError(estI2F: H3, trueF2I: H3, W: number, H: number): { mean: number; max: number; n: number } {
  const ti2f = invertH(trueF2I)
  const pts: { e: { x: number; y: number }; t: { x: number; y: number } }[] = []
  const refW = Math.sign(ti2f[6] * (W / 2) + ti2f[7] * H + ti2f[8])
  for (let v = 0.1; v < 1; v += 0.1)
    for (let u = 0.1; u < 1; u += 0.1) {
      const ip = { x: u * W, y: v * H }
      const w = ti2f[6] * ip.x + ti2f[7] * ip.y + ti2f[8]
      if (Math.sign(w) !== refW) continue
      const t = applyH(ti2f, ip)
      if (Math.abs(t.x) > HALF_WIDTH + 2 || t.y < -5 || t.y > 105) continue
      pts.push({ e: applyH(estI2F, ip), t })
    }
  if (!pts.length) return { mean: Infinity, max: Infinity, n: 0 }
  let best = { mean: Infinity, max: Infinity, n: pts.length }
  for (const rot of [false, true]) {
    const e = pts.map((p) => (rot ? { x: -p.e.x, y: 100 - p.e.y } : p.e))
    const dy = pts.reduce((s, p, i) => s + (p.t.y - e[i].y), 0) / pts.length
    const k = Math.round(dy / 5) * 5
    const errs = pts.map((p, i) => Math.hypot(p.t.x - e[i].x, p.t.y - (e[i].y + k)))
    const mean = errs.reduce((a, b) => a + b, 0) / errs.length
    if (mean < best.mean) best = { mean, max: Math.max(...errs), n: errs.length }
  }
  return best
}
