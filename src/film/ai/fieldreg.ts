import { applyH, fitHomography, HALF_WIDTH, HASH_FROM_CENTER, invertH, type H3 } from './homography'
import type { Box, FieldPoint, Pixels } from './types'

/**
 * Automatic field registration: finds the image <-> field homography from a
 * single video frame, with no taps from the coach. Pure TypeScript, runs in the
 * film worker on every analysed frame.
 *
 * Classical pipeline (after Farin et al., "Robust camera calibration for sport
 * videos using court models", 2004, adapted to an American football field):
 *
 *  1. Field mask: the dominant grass/turf hue is estimated from the frame
 *     itself (works for natural grass, bright turf, blue-green turf, night
 *     games). Cells that are mostly that hue form the field; the largest
 *     connected region, holes filled, is kept. Scoreboard overlays and stands
 *     fall outside it.
 *  2. Painted-line pixels: a pixel is "line" if it is brighter (in a
 *     whiteness channel) than the pixels a few pixels away on BOTH sides,
 *     horizontally or vertically. Thick bright blobs (jerseys, signs) fail the
 *     test; player boxes from the detector are masked out too.
 *  3. Lines: Hough transform with iterative peak extraction and least-squares
 *     refinement. Lines are split into two direction families.
 *  4. Model fit: every pair of lines from one family (yard lines, 5 yd apart
 *     times 1..4) and every pair from the other (sidelines / hash rows) gives
 *     four intersection points and so a candidate homography. Each candidate
 *     projects the whole field model (yard lines, sidelines, hash ticks) and is
 *     scored by how many model points land on line pixels and how many land on
 *     plain grass. The best few are refined (ICP + Gauss-Newton on four control
 *     points, robust weights) and the winner is kept.
 *  5. Confidence 0..1 from model support and how many independent lines agree.
 *
 * What it cannot know from lines alone: WHICH yard line is which. The yard
 * offset is a multiple of 5 picked so the first frame's centre sits near
 * midfield; `FieldTracker` keeps it consistent while the camera pans, so
 * relative geometry (formations, hash, depth, motion) is exact while absolute
 * field position stays unanchored until a coach labels one line.
 *
 * Field frame is the one in homography.ts: y along the field (yards), x
 * across it (0 = middle, +x toward the camera for a sideline camera).
 */

export type HashSpec = keyof typeof HASH_FROM_CENTER
export type View = 'sideline' | 'endzone'

export interface LineMap {
  width: number
  height: number
  /** 1 where a painted-line pixel was found */
  line: Uint8Array
  /** chamfer distance (px, capped at 15) to the nearest line pixel */
  dist: Uint8Array
  /** field mask in cells of `cell` px */
  cell: number
  cols: number
  rows: number
  field: Uint8Array
  /** number of line pixels */
  count: number
  /** an even subset of line pixel indices (y * width + x), for "does the model explain the paint" */
  subset: Int32Array
  /** share of the frame that is field */
  fieldFrac: number
  /** estimated field hue (degrees), null when no field colour was found */
  fieldHue: number | null
}

export interface Line {
  /** unit normal and offset: nx*x + ny*y = c */
  nx: number
  ny: number
  c: number
  votes: number
  /** extent along the line direction (-ny, nx) */
  t0: number
  t1: number
}

export interface FieldFit {
  /** image px -> field yards */
  imageToField: H3
  /** field yards -> image px */
  fieldToImage: H3
  /** 0..1 */
  confidence: number
  view: View
  hashSpec: HashSpec
  /** share of visible model points that sit on paint */
  support: number
  /** robust RMS distance (px) from model lines to paint */
  rms: number
  /** distinct yard lines / longitudinal lines (sidelines, hash rows) that agree */
  yardLines: number
  sideLines: number
  /** share of the frame's paint the fitted model explains */
  explained: number
}

export interface RegisterOptions {
  /** preferred hash spacing (others are tried with a small penalty) */
  hashSpec?: HashSpec
  /** try only the preferred hash spec */
  strictSpec?: boolean
  /** detector boxes to ignore (players paint no lines) */
  boxes?: Pick<Box, 'x' | 'y' | 'w' | 'h'>[]
  /** previous fit to track from (camera moved a little) */
  prior?: FieldFit | null
}

// ------------------------------------------------------------------ 1+2. field mask and line pixels

const hueDist = (a: number, b: number) => {
  const d = Math.abs(a - b) % 360
  return d > 180 ? 360 - d : d
}

/** Field mask + painted-line pixels + distance map for one frame. */
export function lineMap(px: Pixels, boxes: RegisterOptions['boxes'] = []): LineMap {
  const { width: W, height: H, data } = px
  const N = W * H
  const hue = new Uint16Array(N)
  const sat = new Uint8Array(N)
  const val = new Uint8Array(N)
  const white = new Uint8Array(N)
  for (let i = 0, j = 0; i < N; i++, j += 4) {
    const r = data[j], g = data[j + 1], b = data[j + 2]
    const mx = r > g ? (r > b ? r : b) : g > b ? g : b
    const mn = r < g ? (r < b ? r : b) : g < b ? g : b
    const d = mx - mn
    let h = 0
    if (d > 0) {
      if (mx === r) h = 60 * (((g - b) / d) % 6)
      else if (mx === g) h = 60 * ((b - r) / d + 2)
      else h = 60 * ((r - g) / d + 4)
      if (h < 0) h += 360
    }
    hue[i] = h
    sat[i] = mx ? (255 * d) / mx : 0
    val[i] = mx
    // Whiteness: luma blended with the darkest channel, so white paint stands out from green strongly.
    white[i] = (0.299 * r + 0.587 * g + 0.114 * b + mn) / 2
  }

  // Dominant field hue (green to blue-green), weighted toward the lower part of the frame.
  const bins = new Float64Array(72)
  for (let y = Math.floor(H * 0.15); y < H; y += 2) {
    const wgt = 0.5 + y / H
    for (let x = 0; x < W; x += 2) {
      const i = y * W + x
      if (sat[i] < 30 || val[i] < 18) continue
      const h = hue[i]
      if (h < 45 || h > 200) continue
      bins[Math.floor(h / 5)] += wgt
    }
  }
  let peak = -1
  let best = 0
  for (let k = 9; k < 40; k++) {
    const s = bins[k - 1] + bins[k] + bins[k + 1]
    if (s > best) { best = s; peak = k }
  }
  const sampled = (H * 0.85 * W) / 4
  const cell = Math.max(4, Math.round(W / 120))
  const cols = Math.ceil(W / cell)
  const rows = Math.ceil(H / cell)
  const field = new Uint8Array(cols * rows)
  const empty = (fieldHue: number | null): LineMap => ({ width: W, height: H, line: new Uint8Array(N), dist: new Uint8Array(N).fill(15), cell, cols, rows, field, count: 0, subset: new Int32Array(0), fieldFrac: 0, fieldHue })
  if (peak < 0 || best < sampled * 0.08) return empty(null)
  let hs = 0, hw = 0
  for (let k = peak - 2; k <= peak + 2; k++) if (k >= 0 && k < 72) { hs += bins[k] * (k * 5 + 2.5); hw += bins[k] }
  const fieldHue = hs / hw

  // Saturation floor from the field's own pixels (night games and worn grass are greyer).
  const sats: number[] = []
  for (let i = 0; i < N; i += 7) if (hueDist(hue[i], fieldHue) < 20 && sat[i] >= 30 && val[i] >= 18) sats.push(sat[i])
  sats.sort((a, b) => a - b)
  const satMin = Math.max(20, 0.4 * (sats[sats.length >> 1] ?? 60))
  const isGreen = (i: number) => sat[i] >= satMin && val[i] >= 12 && hueDist(hue[i], fieldHue) <= 32
  const green = new Uint8Array(N)
  for (let i = 0; i < N; i++) green[i] = isGreen(i) ? 1 : 0

  // Field cells: mostly field coloured.
  const raw = new Uint8Array(cols * rows)
  for (let cy = 0; cy < rows; cy++)
    for (let cx = 0; cx < cols; cx++) {
      let n = 0, g = 0
      for (let y = cy * cell; y < Math.min(H, (cy + 1) * cell); y += 2)
        for (let x = cx * cell; x < Math.min(W, (cx + 1) * cell); x += 2) { n++; g += green[y * W + x] }
      raw[cy * cols + cx] = g >= n * 0.3 ? 1 : 0
    }
  // Largest 4-connected component.
  const comp = new Int32Array(cols * rows).fill(-1)
  let bestComp = -1, bestSize = 0
  const stack: number[] = []
  for (let s = 0, id = 0; s < raw.length; s++) {
    if (!raw[s] || comp[s] >= 0) continue
    let size = 0
    stack.push(s)
    comp[s] = id
    while (stack.length) {
      const c = stack.pop()!
      size++
      const cx = c % cols, cy = (c / cols) | 0
      for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
        const nx = cx + dx, ny = cy + dy
        if (nx < 0 || ny < 0 || nx >= cols || ny >= rows) continue
        const n = ny * cols + nx
        if (raw[n] && comp[n] < 0) { comp[n] = id; stack.push(n) }
      }
    }
    if (size > bestSize) { bestSize = size; bestComp = id }
    id++
  }
  if (bestComp < 0 || bestSize < raw.length * 0.05) return empty(fieldHue)
  // Fill holes (lines, numbers, players inside the field): anything not reachable from the border.
  const outside = new Uint8Array(cols * rows)
  for (let c = 0; c < raw.length; c++) {
    const cx = c % cols, cy = (c / cols) | 0
    if ((cx === 0 || cy === 0 || cx === cols - 1 || cy === rows - 1) && comp[c] !== bestComp && !outside[c]) {
      outside[c] = 1
      stack.push(c)
      while (stack.length) {
        const q = stack.pop()!
        const qx = q % cols, qy = (q / cols) | 0
        for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
          const nx = qx + dx, ny = qy + dy
          if (nx < 0 || ny < 0 || nx >= cols || ny >= rows) continue
          const n = ny * cols + nx
          if (comp[n] !== bestComp && !outside[n]) { outside[n] = 1; stack.push(n) }
        }
      }
    }
  }
  let fieldCells = 0
  for (let c = 0; c < raw.length; c++) {
    const cx = c % cols, cy = (c / cols) | 0
    let on = !outside[c]
    // one-cell dilation so boundary paint (sidelines) is inside
    if (!on) for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
      const nx = cx + dx, ny = cy + dy
      if (nx >= 0 && ny >= 0 && nx < cols && ny < rows && !outside[ny * cols + nx]) { on = true; break }
    }
    field[c] = on ? 1 : 0
    fieldCells += field[c]
  }

  // Noise level and grass brightness in the whiteness channel.
  const diffs: number[] = []
  const grassW: number[] = []
  for (let i = 0; i < N - 2; i += 11) {
    if (!green[i] || !green[i + 2]) continue
    diffs.push(Math.abs(white[i] - white[i + 2]))
    grassW.push(white[i])
  }
  diffs.sort((a, b) => a - b)
  grassW.sort((a, b) => a - b)
  const mad = diffs[diffs.length >> 1] ?? 3
  const grass = grassW[grassW.length >> 1] ?? 60
  const delta = Math.max(6, Math.min(40, 3.2 * mad + 3))

  // Player boxes paint nothing.
  const blocked = new Uint8Array(N)
  for (const b of boxes) {
    const x0 = Math.max(0, Math.floor(b.x - b.w * 0.1)), x1 = Math.min(W, Math.ceil(b.x + b.w * 1.1))
    const y0 = Math.max(0, Math.floor(b.y - b.h * 0.05)), y1 = Math.min(H, Math.ceil(b.y + b.h * 1.04))
    for (let y = y0; y < y1; y++) blocked.fill(1, y * W + x0, y * W + x1)
  }

  const line = new Uint8Array(N)
  const t1 = Math.max(1, Math.round(W / 480))
  const taus = [t1, 2 * t1, 3 * t1]
  const tmax = taus[taus.length - 1]
  let count = 0
  for (let y = tmax; y < H - tmax; y++) {
    const cy = (y / cell) | 0
    for (let x = tmax; x < W - tmax; x++) {
      if (!field[cy * cols + ((x / cell) | 0)]) continue
      const i = y * W + x
      if (blocked[i]) continue
      const w = white[i]
      if (w < grass + delta) continue
      // paint is white-ish; bright grass blades are saturated green
      if (sat[i] > 115 && w < grass + 3 * delta) continue
      let hit = false
      for (const t of taus) {
        const l = white[i - t], r = white[i + t], u = white[i - t * W], d = white[i + t * W]
        if ((w - l >= delta && w - r >= delta && (green[i - t] || green[i + t])) || (w - u >= delta && w - d >= delta && (green[i - t * W] || green[i + t * W]))) { hit = true; break }
      }
      if (hit) { line[i] = 1; count++ }
    }
  }
  const subset = new Int32Array(Math.min(count, 1500))
  if (subset.length) {
    const stride = count / subset.length
    for (let i = 0, k = 0, seen = 0; i < N && k < subset.length; i++) {
      if (!line[i]) continue
      if (seen >= k * stride) subset[k++] = i
      seen++
    }
  }
  return { width: W, height: H, line, dist: chamfer(line, W, H), cell, cols, rows, field, count, subset, fieldFrac: fieldCells / field.length, fieldHue }
}

/** 3-4 chamfer distance transform, in px (approx), capped at 15. */
function chamfer(line: Uint8Array, W: number, H: number): Uint8Array {
  const INF = 60
  const d = new Uint8Array(W * H)
  for (let i = 0; i < d.length; i++) d[i] = line[i] ? 0 : INF
  for (let y = 0; y < H; y++)
    for (let x = 0; x < W; x++) {
      const i = y * W + x
      let v = d[i]
      if (x > 0) v = Math.min(v, d[i - 1] + 3)
      if (y > 0) {
        v = Math.min(v, d[i - W] + 3)
        if (x > 0) v = Math.min(v, d[i - W - 1] + 4)
        if (x < W - 1) v = Math.min(v, d[i - W + 1] + 4)
      }
      d[i] = v
    }
  for (let y = H - 1; y >= 0; y--)
    for (let x = W - 1; x >= 0; x--) {
      const i = y * W + x
      let v = d[i]
      if (x < W - 1) v = Math.min(v, d[i + 1] + 3)
      if (y < H - 1) {
        v = Math.min(v, d[i + W] + 3)
        if (x < W - 1) v = Math.min(v, d[i + W + 1] + 4)
        if (x > 0) v = Math.min(v, d[i + W - 1] + 4)
      }
      d[i] = v
    }
  for (let i = 0; i < d.length; i++) d[i] = Math.min(15, Math.round(d[i] / 3))
  return d
}

export function inField(m: LineMap, x: number, y: number): boolean {
  if (x < 0 || y < 0 || x >= m.width || y >= m.height) return false
  return m.field[((y / m.cell) | 0) * m.cols + ((x / m.cell) | 0)] === 1
}

// ------------------------------------------------------------------ 3. Hough lines

const THETAS = 360
const COS = Float64Array.from({ length: THETAS }, (_, k) => Math.cos((k * Math.PI) / THETAS))
const SIN = Float64Array.from({ length: THETAS }, (_, k) => Math.sin((k * Math.PI) / THETAS))

export function houghLines(m: LineMap, maxLines = 36): Line[] {
  const { width: W, height: H, line } = m
  let xs: number[] = []
  let ys: number[] = []
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) if (line[y * W + x]) { xs.push(x); ys.push(y) }
  // Keep it fast on busy frames.
  const cap = 30000
  if (xs.length > cap) {
    const step = xs.length / cap
    const nx: number[] = [], ny: number[] = []
    for (let k = 0; k < cap; k++) { const i = Math.floor(k * step); nx.push(xs[i]); ny.push(ys[i]) }
    xs = nx
    ys = ny
  }
  const n = xs.length
  if (n < 30) return []
  const D = Math.ceil(Math.hypot(W, H))
  const R = 2 * D + 1
  const acc = new Int32Array(THETAS * R)
  const vote = (i: number, s: number) => {
    const x = xs[i], y = ys[i]
    for (let k = 0; k < THETAS; k++) acc[k * R + Math.round(x * COS[k] + y * SIN[k]) + D] += s
  }
  for (let i = 0; i < n; i++) vote(i, 1)
  const alive = new Uint8Array(n).fill(1)
  const minVotes = Math.max(14, Math.round(Math.min(W, H) * 0.035))
  const out: Line[] = []
  for (let iter = 0; iter < maxLines; iter++) {
    let bi = 0, bv = 0
    for (let k = 0; k < acc.length; k++) if (acc[k] > bv) { bv = acc[k]; bi = k }
    if (bv < minVotes) break
    const th = Math.floor(bi / R)
    const rho = (bi % R) - D
    let nx = COS[th], ny = SIN[th], c = rho
    // Refine with total least squares on inliers (2 passes), then remove their votes.
    let inl: number[] = []
    for (let pass = 0; pass < 2; pass++) {
      inl = []
      for (let i = 0; i < n; i++) if (alive[i] && Math.abs(xs[i] * nx + ys[i] * ny - c) <= 2) inl.push(i)
      if (inl.length < 5) break
      let mx = 0, my = 0
      for (const i of inl) { mx += xs[i]; my += ys[i] }
      mx /= inl.length
      my /= inl.length
      let sxx = 0, sxy = 0, syy = 0
      for (const i of inl) { const dx = xs[i] - mx, dy = ys[i] - my; sxx += dx * dx; sxy += dx * dy; syy += dy * dy }
      const ang = 0.5 * Math.atan2(2 * sxy, sxx - syy) // direction of the line
      nx = -Math.sin(ang)
      ny = Math.cos(ang)
      c = mx * nx + my * ny
    }
    if (inl.length < 5) {
      acc[bi] = 0
      continue
    }
    let t0 = Infinity, t1 = -Infinity
    for (const i of inl) {
      const t = -xs[i] * ny + ys[i] * nx
      if (t < t0) t0 = t
      if (t > t1) t1 = t
      alive[i] = 0
      vote(i, -1)
    }
    acc[bi] = 0
    if (inl.length >= minVotes * 0.6) out.push({ nx, ny, c, votes: inl.length, t0, t1 })
  }
  return out
}

/** Direction angle of a line in [0, PI). */
const dirAngle = (l: Line) => {
  let a = Math.atan2(l.nx, -l.ny)
  if (a < 0) a += Math.PI
  if (a >= Math.PI) a -= Math.PI
  return a
}
const angDiff = (a: number, b: number) => {
  const d = Math.abs(a - b) % Math.PI
  return Math.min(d, Math.PI - d)
}

function intersect(a: Line, b: Line): { x: number; y: number } | null {
  const det = a.nx * b.ny - a.ny * b.nx
  if (Math.abs(det) < 1e-6) return null
  return { x: (a.c * b.ny - a.ny * b.c) / det, y: (a.nx * b.c - a.c * b.nx) / det }
}

/**
 * Two line families by vanishing point: yard lines all meet at one point (often far
 * outside the frame, or at infinity), sidelines and hash rows at another. Angle
 * clustering alone fails under strong perspective, where the outer yard lines lean
 * almost as much as the sidelines.
 */
export function splitFamilies(lines: Line[]): [Line[], Line[]] {
  if (lines.length < 2) return [lines, []]
  const best1 = bestVanishing(lines)
  const A = lines.filter((l) => towards(l, best1) < 0.035)
  const rest = lines.filter((l) => !A.includes(l))
  if (rest.length < 2) return [A, rest]
  const best2 = bestVanishing(rest)
  const B = rest.filter((l) => towards(l, best2) < 0.035)
  return [A, B]
}

type HPoint = [number, number, number]
const homLine = (l: Line): HPoint => [l.nx, l.ny, -l.c]
const cross3 = (a: HPoint, b: HPoint): HPoint => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]]

/** Angle (rad) between a line's direction and the direction from its midpoint to a vanishing point. */
function towards(l: Line, v: HPoint): number {
  const tm = (l.t0 + l.t1) / 2
  const mx = l.nx * l.c - l.ny * tm
  const my = l.ny * l.c + l.nx * tm
  let dx: number, dy: number
  const n = Math.hypot(v[0], v[1], v[2])
  if (Math.abs(v[2]) / n < 1e-7) { dx = v[0]; dy = v[1] } else { dx = v[0] / v[2] - mx; dy = v[1] / v[2] - my }
  const len = Math.hypot(dx, dy)
  if (len < 1e-9) return 0
  // sin of the angle between the line direction and (dx, dy) = |normal . d| / |d|
  return Math.asin(Math.min(1, Math.abs(l.nx * dx + l.ny * dy) / len))
}

function bestVanishing(lines: Line[]): HPoint {
  let best: HPoint = [1, 0, 0]
  let bestS = -1
  for (let i = 0; i < lines.length; i++)
    for (let j = i + 1; j < lines.length; j++) {
      const v = cross3(homLine(lines[i]), homLine(lines[j]))
      if (!v.some((x) => x !== 0)) continue
      let s = 0
      for (const l of lines) if (towards(l, v) < 0.035) s += Math.sqrt(l.votes)
      if (s > bestS) { bestS = s; best = v }
    }
  return best
}

/** Sort a family along a transversal through the image centre; merges near-duplicates. */
function ordered(fam: Line[], W: number, H: number, keep: number): Line[] {
  if (!fam.length) return []
  // mean direction
  let sx = 0, sy = 0
  for (const l of fam) { const a = dirAngle(l); sx += l.votes * Math.cos(2 * a); sy += l.votes * Math.sin(2 * a) }
  const a = Math.atan2(sy, sx) / 2
  // transversal: through the centre, perpendicular to the mean direction
  const tr: Line = { nx: Math.cos(a), ny: Math.sin(a), c: (W / 2) * Math.cos(a) + (H / 2) * Math.sin(a), votes: 0, t0: 0, t1: 0 }
  const withPos = fam
    .map((l) => {
      const p = intersect(l, tr)
      return p ? { l, s: -p.x * tr.ny + p.y * tr.nx } : null
    })
    .filter((v): v is { l: Line; s: number } => !!v && Math.abs(v.s) < 4 * Math.max(W, H))
    .sort((p, q) => q.l.votes - p.l.votes)
  const kept: { l: Line; s: number }[] = []
  for (const c of withPos) {
    if (kept.some((k) => Math.abs(k.s - c.s) < 4 && angDiff(dirAngle(k.l), dirAngle(c.l)) < 0.05)) continue
    kept.push(c)
    if (kept.length >= keep) break
  }
  return kept.sort((p, q) => p.s - q.s).map((k) => k.l)
}

// ------------------------------------------------------------------ 4. field model + scoring

interface Sample {
  /** field point */
  fx: number
  fy: number
  /** field direction of the painted line through it (unit) */
  dx: number
  dy: number
  /** which model line (for counting distinct supported lines) */
  line: number
  kind: 'yard' | 'side'
}

/** Field y range (a multiple of 5 around the fit) whose yard lines can be visible. */
function visibleYardRange(f2i: H3, W: number, H: number): [number, number] {
  const i2f = invertH(f2i)
  let lo = Infinity, hi = -Infinity
  // Image points above the horizon map "behind" the camera (w changes sign): skip them,
  // and points near the horizon map absurdly far: the visible field is never longer than 130 yd.
  const ref = Math.sign(i2f[6] * (W / 2) + i2f[7] * H + i2f[8])
  const base = applyH(i2f, { x: W / 2, y: H })
  if (!Number.isFinite(base.y)) return [0, 0]
  for (let v = 0; v <= 1.001; v += 0.125)
    for (let u = 0; u <= 1.001; u += 0.25) {
      const w = i2f[6] * u * W + i2f[7] * v * H + i2f[8]
      if (Math.sign(w) !== ref || Math.abs(w) < 1e-9) continue
      const p = applyH(i2f, { x: u * W, y: v * H })
      if (!Number.isFinite(p.y)) continue
      const y = Math.max(base.y - 130, Math.min(base.y + 130, p.y))
      lo = Math.min(lo, y)
      hi = Math.max(hi, y)
    }
  if (!Number.isFinite(lo)) return [0, 0]
  return [Math.floor(lo / 5) * 5 - 5, Math.ceil(hi / 5) * 5 + 5]
}

/** Model samples for the visible part of the field. */
function modelSamples(f2i: H3, W: number, H: number, spec: HashSpec, dense: boolean | 'quick'): Sample[] {
  const [y0, y1] = visibleYardRange(f2i, W, H)
  const out: Sample[] = []
  const h = HASH_FROM_CENTER[spec]
  const stepX = dense === 'quick' ? 3 : dense ? 0.5 : 1.5
  const stepY = dense === 'quick' ? 2.5 : dense ? 0.5 : 1
  const hashStep = dense === 'quick' ? 2 : 1
  let id = 0
  for (let y = y0; y <= y1; y += 5) {
    for (let x = -HALF_WIDTH + 0.25; x <= HALF_WIDTH - 0.25; x += stepX) {
      // skip the hash ticks' own row so the yard line isn't credited for them twice
      out.push({ fx: x, fy: y, dx: 1, dy: 0, line: id, kind: 'yard' })
    }
    id++
  }
  for (const x of [-HALF_WIDTH, HALF_WIDTH]) {
    for (let y = y0; y <= y1; y += stepY) out.push({ fx: x, fy: y, dx: 0, dy: 1, line: id, kind: 'side' })
    id++
  }
  for (const x of [-h, h]) {
    for (let y = Math.ceil(y0) + 1; y <= y1; y += hashStep) if (y % 5 !== 0) out.push({ fx: x, fy: y, dx: 0, dy: 1, line: id, kind: 'side' })
    id++
  }
  return out
}

interface Scored {
  f2i: H3
  spec: HashSpec
  score: number
  hits: number
  visible: number
  yardLines: number
  sideLines: number
  /** share of the frame's paint the model explains */
  explained?: number
}

/**
 * Share of the frame's paint pixels that lie on the projected field model (any
 * yard line, sideline or hash tick). Catches fits that put model lines on real
 * paint but leave whole painted lines unexplained (wrong scale, wrong hash).
 */
function explained(m: LineMap, f2i: H3, spec: HashSpec, tol = 2.5): number {
  if (!m.subset.length) return 0
  let i2f: H3
  try {
    i2f = invertH(f2i)
  } catch {
    return 0
  }
  const hh = HASH_FROM_CENTER[spec]
  let ok = 0
  for (let k = 0; k < m.subset.length; k++) {
    const idx = m.subset[k]
    const p = { x: idx % m.width, y: (idx / m.width) | 0 }
    const f = applyH(i2f, p)
    if (!Number.isFinite(f.x) || Math.abs(f.x) > HALF_WIDTH + 1) continue
    const a = applyH(f2i, { x: f.x, y: f.y + 0.2 })
    const b = applyH(f2i, { x: f.x + 0.2, y: f.y })
    const sy = Math.hypot(a.x - p.x, a.y - p.y) / 0.2
    const sx = Math.hypot(b.x - p.x, b.y - p.y) / 0.2
    let d = Math.abs(f.y - 5 * Math.round(f.y / 5)) * sy
    d = Math.min(d, Math.abs(Math.abs(f.x) - HALF_WIDTH) * sx)
    if (Math.abs(Math.abs(f.x) - hh) <= 0.4) d = Math.min(d, Math.abs(f.y - Math.round(f.y)) * sy)
    if (d <= tol) ok++
  }
  return ok / m.subset.length
}

function project(h: H3, x: number, y: number): { x: number; y: number; w: number } {
  const w = h[6] * x + h[7] * y + h[8]
  return { x: (h[0] * x + h[1] * y + h[2]) / w, y: (h[3] * x + h[4] * y + h[5]) / w, w }
}

/** Score a candidate: hits on paint minus misses on plain field. */
function score(m: LineMap, f2i: H3, spec: HashSpec, radius: number, dense: boolean | 'quick' = false): Scored | null {
  const samples = modelSamples(f2i, m.width, m.height, spec, dense)
  if (!samples.length) return null
  // Field points in front of the camera share the sign of w with the one under the image's bottom centre.
  const under = applyH(invertH(f2i), { x: m.width / 2, y: m.height })
  const sign = Math.sign(project(f2i, under.x, under.y).w)
  let hits = 0, visible = 0
  const nLines = samples.length ? samples[samples.length - 1].line + 1 : 0
  const pv = new Int32Array(nLines), ph = new Int32Array(nLines), pk = new Uint8Array(nLines)
  for (const s of samples) {
    const p = project(f2i, s.fx, s.fy)
    if (Math.sign(p.w) !== sign) continue
    const x = Math.round(p.x), y = Math.round(p.y)
    if (!inField(m, x, y)) continue
    visible++
    pv[s.line]++
    pk[s.line] = s.kind === 'yard' ? 1 : 0
    if (m.dist[y * m.width + x] <= radius) { hits++; ph[s.line]++ }
  }
  let yardLines = 0, sideLines = 0
  for (let k = 0; k < nLines; k++) if (pv[k] >= 4 && ph[k] >= Math.max(3, pv[k] * 0.35)) pk[k] ? yardLines++ : sideLines++
  const misses = visible - hits
  return { f2i, spec, hits, visible, yardLines, sideLines, score: hits - 0.6 * misses }
}

/** Final ranking value: model precision x paint recall (an F-measure-like product). */
function rank(m: LineMap, s: Scored): number {
  s.explained ??= explained(m, s.f2i, s.spec)
  const precision = s.visible ? s.hits / s.visible : 0
  return precision * s.explained * Math.min(1, s.visible / 80)
}

/** Jacobian determinant sign of field -> image at a field point: a real camera above the field gives < 0. */
function handedness(f2i: H3, p: FieldPoint): number {
  const e = 0.5
  const a = applyH(f2i, p), bx = applyH(f2i, { x: p.x + e, y: p.y }), by = applyH(f2i, { x: p.x, y: p.y + e })
  return (bx.x - a.x) * (by.y - a.y) - (bx.y - a.y) * (by.x - a.x)
}

/**
 * Pinhole plausibility: with the principal point at the image centre and square pixels,
 * a ground-plane homography must give a positive, consistent 1/f^2 from its two
 * orthogonality constraints. Returns a 0..1 factor (1 = consistent).
 */
export function cameraPlausibility(f2i: H3, W: number, H: number): number {
  const cx = W / 2, cy = H / 2
  const h = f2i
  // shift principal point to origin
  const a11 = h[0] - cx * h[6], a12 = h[1] - cx * h[7]
  const a21 = h[3] - cy * h[6], a22 = h[4] - cy * h[7]
  const a31 = h[6], a32 = h[7]
  // scale so both equations are comparable
  const s = Math.hypot(a11, a12, a21, a22) || 1
  const b11 = a11 / s, b12 = a12 / s, b21 = a21 / s, b22 = a22 / s
  const b31 = (a31 / s) * W, b32 = (a32 / s) * W // in units of W for conditioning (a' = a*W^2)
  const A1 = b11 * b12 + b21 * b22, B1 = b31 * b32
  const A2 = b11 * b11 + b21 * b21 - b12 * b12 - b22 * b22, B2 = b31 * b31 - b32 * b32
  const den = A1 * A1 + A2 * A2
  if (den < 1e-12) return 0.5
  const a = -(A1 * B1 + A2 * B2) / den // = W^2 / f^2
  if (a <= 0) return 0.25
  const f = W / Math.sqrt(a)
  if (f < 0.25 * W || f > 30 * W) return 0.35
  const res = Math.hypot(A1 * a + B1, A2 * a + B2) / (Math.hypot(B1, B2) + 1e-9)
  return Math.max(0.35, Math.min(1, 1.15 - res))
}

// ------------------------------------------------------------------ hypotheses

function hypotheses(m: LineMap, lines: Line[], specs: HashSpec[]): Scored[] {
  const W = m.width, H = m.height
  const [F1, F2] = splitFamilies(lines)
  const out: Scored[] = []
  const seen = new Set<string>()
  const probes = [{ x: 0.3 * W, y: 0.5 * H }, { x: 0.7 * W, y: 0.5 * H }, { x: 0.5 * W, y: 0.85 * H }]
  /** Same fit up to the 5-yard numbering: one key. */
  const keyOf = (f2i: H3): string | null => {
    let i2f: H3
    try {
      i2f = invertH(f2i)
    } catch {
      return null
    }
    const f = probes.map((p) => applyH(i2f, p))
    if (!f.every((q) => Number.isFinite(q.x) && Number.isFinite(q.y))) return null
    const r = (v: number) => Math.round(v * 2)
    const y0 = ((f[0].y % 5) + 5) % 5
    return [r(f[0].x), r(f[1].x), r(f[2].x), r(y0) % 10, r(f[1].y - f[0].y), r(f[2].y - f[0].y)].join(',')
  }
  const inBounds = (p: { x: number; y: number } | null) => !!p && p.x > -0.6 * W && p.x < 1.6 * W && p.y > -0.6 * H && p.y < 1.6 * H
  // Landmark pairs across the field. Sideline/sideline pairs don't depend on the hash spec.
  const pairs: { spec: HashSpec; a: number; b: number }[] = []
  for (const spec of specs) {
    const hh = HASH_FROM_CENTER[spec]
    const L = [-HALF_WIDTH, -hh, hh, HALF_WIDTH]
    for (let a = 0; a < 4; a++)
      for (let b = 0; b < 4; b++) {
        if (a === b) continue
        if (spec !== specs[0] && Math.abs(L[a]) === HALF_WIDTH && Math.abs(L[b]) === HALF_WIDTH) continue
        pairs.push({ spec, a: L[a], b: L[b] })
      }
  }
  for (const [yardFam, sideFam] of [[F1, F2], [F2, F1]] as const) {
    // Yard lines run the width of the field: drop short pieces (number edges, a jersey stripe).
    const longest = Math.max(0, ...yardFam.map((l) => l.t1 - l.t0))
    const Y = ordered(yardFam.filter((l) => l.t1 - l.t0 >= 0.3 * longest), W, H, 7)
    const S = ordered(sideFam, W, H, 7)
    if (Y.length < 2 || S.length < 2) continue
    for (let i = 0; i < Y.length; i++)
      for (let j = i + 1; j < Y.length && j <= i + 3; j++)
        for (let mult = Math.max(1, j - i - 1); mult <= Math.min(4, j - i + 1); mult++) {
          for (let p = 0; p < S.length; p++)
            for (let q = p + 1; q < S.length; q++) {
              const P = [intersect(Y[i], S[p]), intersect(Y[i], S[q]), intersect(Y[j], S[p]), intersect(Y[j], S[q])]
              if (!P.every(inBounds)) continue
              for (const { spec, a, b } of pairs) {
                const field = [{ x: a, y: 50 }, { x: b, y: 50 }, { x: a, y: 50 + 5 * mult }, { x: b, y: 50 + 5 * mult }]
                let f2i: H3
                try {
                  f2i = fitHomography(field, P as { x: number; y: number }[])
                } catch {
                  continue
                }
                if (!f2i.every(Number.isFinite)) continue
                if (handedness(f2i, { x: (a + b) / 2, y: 50 + 2.5 * mult }) >= 0) continue
                if (!checkpoints(m, f2i, spec, a, b, mult)) continue
                const key = keyOf(f2i)
                if (!key || seen.has(spec + key)) continue
                seen.add(spec + key)
                const s = score(m, f2i, spec, 2, 'quick')
                if (!s || s.visible < 15) continue
                out.push(s)
              }
            }
        }
  }
  return out
}

/**
 * Cheap pre-check before full scoring: the landmarks a hypothesis did NOT use
 * (other hash/sideline crossings, yard lines in between and just outside) must
 * mostly land on paint where they are in view.
 */
function checkpoints(m: LineMap, f2i: H3, spec: HashSpec, a: number, b: number, mult: number): boolean {
  const hh = HASH_FROM_CENTER[spec]
  const xs = [-HALF_WIDTH, -hh, hh, HALF_WIDTH]
  const mid = (a + b) / 2
  let seen = 0, hit = 0
  const test = (x: number, y: number) => {
    const p = applyH(f2i, { x, y })
    const u = Math.round(p.x), v = Math.round(p.y)
    if (!inField(m, u, v)) return
    seen++
    if (m.dist[v * m.width + u] <= 2) hit++
  }
  for (const y of [50, 50 + 5 * mult]) for (const x of xs) if (x !== a && x !== b) test(x, y)
  for (let k = -1; k <= mult + 1; k++) {
    if (k === 0 || k === mult) continue
    test(mid, 50 + 5 * k)
    test(a + (b - a) * 0.25, 50 + 5 * k)
    test(a + (b - a) * 0.75, 50 + 5 * k)
  }
  return seen < 3 || hit >= seen * 0.6
}

// ------------------------------------------------------------------ 5. refinement (ICP + Gauss-Newton on 4 control points)

function controlsFor(f2i: H3, W: number, H: number): { field: FieldPoint[]; img: { x: number; y: number }[] } {
  const i2f = invertH(f2i)
  const img = [{ x: 0.25 * W, y: 0.35 * H }, { x: 0.75 * W, y: 0.35 * H }, { x: 0.25 * W, y: 0.85 * H }, { x: 0.75 * W, y: 0.85 * H }]
  return { field: img.map((p) => applyH(i2f, p)), img }
}

function refine(m: LineMap, start: H3, spec: HashSpec, radii = [8, 4, 2.5, 1.5]): H3 {
  const W = m.width, H = m.height
  let f2i = start
  for (const r of radii) {
    for (let it = 0; it < 3; it++) {
      let ctl: ReturnType<typeof controlsFor>
      try {
        ctl = controlsFor(f2i, W, H)
      } catch {
        return f2i
      }
      // correspondences: search along the model line's image normal for paint
      const samples = modelSamples(f2i, W, H, spec, true)
      const corr: { s: Sample; q: { x: number; y: number }; n: { x: number; y: number } }[] = []
      for (const s of samples) {
        const p = applyH(f2i, { x: s.fx, y: s.fy })
        if (!inField(m, Math.round(p.x), Math.round(p.y))) continue
        const p2 = applyH(f2i, { x: s.fx + s.dx * 0.5, y: s.fy + s.dy * 0.5 })
        let tx = p2.x - p.x, ty = p2.y - p.y
        const tl = Math.hypot(tx, ty)
        if (!(tl > 1e-6)) continue
        tx /= tl
        ty /= tl
        const nx = -ty, ny = tx
        let sum = 0, cnt = 0, nearest = Infinity
        for (let k = -r; k <= r; k += 0.5) {
          const x = Math.round(p.x + nx * k), y = Math.round(p.y + ny * k)
          if (x < 0 || y < 0 || x >= W || y >= H) continue
          if (m.line[y * W + x]) {
            sum += k
            cnt++
            if (Math.abs(k) < Math.abs(nearest)) nearest = k
          }
        }
        if (!cnt) continue
        // centre of the paint run nearest to the prediction
        const mean = sum / cnt
        const off = Math.abs(mean - nearest) > 2 ? nearest : mean
        corr.push({ s, q: { x: p.x + nx * off, y: p.y + ny * off }, n: { x: nx, y: ny } })
      }
      if (corr.length < 12) return f2i
      const params = ctl.img.flatMap((p) => [p.x, p.y])
      const build = (pr: number[]) => fitHomography(ctl.field, [0, 1, 2, 3].map((k) => ({ x: pr[2 * k], y: pr[2 * k + 1] })))
      const resid = (h: H3) => corr.map(({ s, q, n }) => {
        const p = applyH(h, { x: s.fx, y: s.fy })
        return (p.x - q.x) * n.x + (p.y - q.y) * n.y
      })
      let h0: H3
      try {
        h0 = build(params)
      } catch {
        return f2i
      }
      const r0 = resid(h0)
      const c = Math.max(1, r * 0.6)
      const wts = r0.map((v) => 1 / (1 + (v / c) ** 2))
      const J: number[][] = []
      for (let k = 0; k < 8; k++) {
        const pr = params.slice()
        pr[k] += 0.5
        let hk: H3
        try {
          hk = build(pr)
        } catch {
          return f2i
        }
        const rk = resid(hk)
        J.push(rk.map((v, i) => (v - r0[i]) / 0.5))
      }
      // (J^T W J + lambda I) d = -J^T W r
      const A = Array.from({ length: 8 }, (_, a) => Array.from({ length: 8 }, (_, b) => {
        let s = 0
        for (let i = 0; i < r0.length; i++) s += wts[i] * J[a][i] * J[b][i]
        return s
      }))
      const g = Array.from({ length: 8 }, (_, a) => {
        let s = 0
        for (let i = 0; i < r0.length; i++) s += wts[i] * J[a][i] * r0[i]
        return -s
      })
      for (let a = 0; a < 8; a++) A[a][a] = A[a][a] * 1.05 + 1e-3
      let d: number[]
      try {
        d = solve8(A, g)
      } catch {
        return f2i
      }
      const stepMax = Math.max(...d.map(Math.abs))
      const scale = stepMax > 4 * r ? (4 * r) / stepMax : 1
      try {
        const next = build(params.map((v, k) => v + d[k] * scale))
        if (!next.every(Number.isFinite)) return f2i
        f2i = next
      } catch {
        return f2i
      }
      if (stepMax * scale < 0.05) break
    }
  }
  return f2i
}

function solve8(A: number[][], b: number[]): number[] {
  const n = b.length
  const M = A.map((r, i) => [...r, b[i]])
  for (let c = 0; c < n; c++) {
    let p = c
    for (let r = c + 1; r < n; r++) if (Math.abs(M[r][c]) > Math.abs(M[p][c])) p = r
    if (Math.abs(M[p][c]) < 1e-12) throw new Error('singular')
    ;[M[c], M[p]] = [M[p], M[c]]
    for (let r = c + 1; r < n; r++) {
      const f = M[r][c] / M[c][c]
      for (let j = c; j <= n; j++) M[r][j] -= f * M[c][j]
    }
  }
  const x = new Array(n).fill(0)
  for (let r = n - 1; r >= 0; r--) {
    let s = M[r][n]
    for (let j = r + 1; j < n; j++) s -= M[r][j] * x[j]
    x[r] = s / M[r][r]
  }
  return x
}

/** Robust RMS (px) of model-to-paint distance over visible samples. */
function residualPx(m: LineMap, f2i: H3, spec: HashSpec): number {
  const s = modelSamples(f2i, m.width, m.height, spec, false)
  let acc = 0, n = 0
  for (const q of s) {
    const p = applyH(f2i, { x: q.fx, y: q.fy })
    const x = Math.round(p.x), y = Math.round(p.y)
    if (!inField(m, x, y)) continue
    const d = m.dist[y * m.width + x]
    if (d > 3) continue
    acc += d * d
    n++
  }
  return n ? Math.sqrt(acc / n) : 99
}

// ------------------------------------------------------------------ conventions

/** Rotate the field 180 degrees: (x, y) -> (-x, 100 - y). Both are valid fits of the same lines. */
function rotate180(f2i: H3): H3 {
  const R: H3 = [-1, 0, 0, 0, -1, 100, 0, 0, 1]
  return mul(f2i, R)
}
/** Shift the field along y by dy yards: field' = field + (0, dy). */
export function shiftY(f2i: H3, dy: number): H3 {
  const T: H3 = [1, 0, 0, 0, 1, -dy, 0, 0, 1]
  return mul(f2i, T)
}
function mul(A: H3, B: H3): H3 {
  const o = new Array(9).fill(0)
  for (let i = 0; i < 3; i++) for (let j = 0; j < 3; j++) for (let k = 0; k < 3; k++) o[i * 3 + j] += A[i * 3 + k] * B[k * 3 + j]
  return o.map((v) => v / o[8]) as H3
}

/** Which way is the camera looking, and the canonical orientation for it. */
function viewOf(f2i: H3, W: number, H: number): { view: View; flip: boolean } {
  const i2f = invertH(f2i)
  const c = applyH(i2f, { x: W / 2, y: H / 2 })
  const a = applyH(f2i, c)
  const b = applyH(f2i, { x: c.x, y: c.y + 1 })
  const du = b.x - a.x, dv = b.y - a.y
  if (Math.abs(du) >= Math.abs(dv)) return { view: 'sideline', flip: du < 0 }
  return { view: 'endzone', flip: dv > 0 }
}

/** Shift by a multiple of 5 so the image centre sits nearest `target` yards. */
function anchor(f2i: H3, W: number, H: number, target: number): H3 {
  const c = applyH(invertH(f2i), { x: W / 2, y: H / 2 })
  const k = Math.round((target - c.y) / 5)
  return k ? shiftY(f2i, 5 * k) : f2i
}

function confidenceOf(s: Scored, rms: number, plaus: number, expl: number): number {
  const support = s.visible ? s.hits / s.visible : 0
  const sup = Math.max(0, Math.min(1, (support - 0.12) / 0.38)) * Math.max(0, Math.min(1, (expl - 0.15) / 0.35))
  const lines = Math.min(1, Math.max(0, s.yardLines - 1) / 2) * Math.min(1, s.sideLines / 2)
  const tight = Math.max(0, Math.min(1, (2.6 - rms) / 1.6))
  const c = sup * (0.35 + 0.65 * lines) * (0.5 + 0.5 * tight) * plaus
  return Math.round(Math.max(0, Math.min(1, c)) * 1000) / 1000
}

function finish(m: LineMap, f2i: H3, spec: HashSpec, prior: FieldFit | null | undefined, preferred: HashSpec): FieldFit | null {
  const W = m.width, H = m.height
  let h = f2i
  const v = viewOf(h, W, H)
  if (prior) {
    // keep the prior's orientation and yard numbering
    const pc = applyH(prior.imageToField, { x: W / 2, y: H / 2 })
    const cands = [h, rotate180(h)].map((g) => {
      const c = applyH(invertH(g), { x: W / 2, y: H / 2 })
      const k = Math.round((pc.y - c.y) / 5)
      const gg = k ? shiftY(g, 5 * k) : g
      const cc = applyH(invertH(gg), { x: W / 2, y: H / 2 })
      return { g: gg, d: Math.hypot(cc.x - pc.x, cc.y - pc.y) }
    })
    h = cands[0].d <= cands[1].d ? cands[0].g : cands[1].g
  } else {
    if (v.flip) h = rotate180(h)
    h = anchor(h, W, H, 50)
  }
  const s = score(m, h, spec, 1.5, true)
  if (!s) return null
  const rms = residualPx(m, h, spec)
  const plaus = cameraPlausibility(h, W, H)
  const expl = explained(m, h, spec)
  const conf = confidenceOf(s, rms, plaus, expl) * (spec === preferred ? 1 : 0.97)
  return {
    fieldToImage: h,
    imageToField: invertH(h),
    confidence: Math.round(conf * 1000) / 1000,
    view: viewOf(h, W, H).view,
    hashSpec: spec,
    support: s.visible ? Math.round((1000 * s.hits) / s.visible) / 1000 : 0,
    rms: Math.round(rms * 100) / 100,
    yardLines: s.yardLines,
    sideLines: s.sideLines,
    explained: Math.round(expl * 1000) / 1000,
  }
}

// ------------------------------------------------------------------ public API

/** Register one frame (no tracking). Returns null when no field/lines are found. */
export function registerFrame(px: Pixels, o: RegisterOptions = {}): FieldFit | null {
  const m = lineMap(px, o.boxes)
  return registerLineMap(m, o)
}

export function registerLineMap(m: LineMap, o: RegisterOptions = {}): FieldFit | null {
  const preferred = o.hashSpec ?? 'hs'
  const specs: HashSpec[] = o.strictSpec ? [preferred] : [preferred, ...(['hs', 'college', 'nfl'] as HashSpec[]).filter((s) => s !== preferred)]
  if (m.count < 40 || m.fieldFrac < 0.08) return null

  // Track from the prior first: cheap, and keeps the yard numbering.
  if (o.prior && o.prior.confidence >= 0.3) {
    const tracked = trackFrom(m, o.prior)
    if (tracked && tracked.confidence >= Math.max(0.3, o.prior.confidence * 0.7)) return tracked
  }

  const lines = houghLines(m)
  const first = search(m, lines, [specs[0]], preferred, o)
  if (first && (first.confidence >= 0.6 || specs.length === 1)) return first
  const second = search(m, lines, specs.slice(1), preferred, o)
  return !first ? second : !second ? first : second.confidence > first.confidence + 0.05 ? second : first
}

function search(m: LineMap, lines: Line[], specs: HashSpec[], preferred: HashSpec, o: RegisterOptions): FieldFit | null {
  const hyp = hypotheses(m, lines, specs)
  if (!hyp.length) return null
  hyp.sort((a, b) => b.score - a.score)
  // Re-rank the leaders by how much of the paint they also explain, then refine a few distinct ones.
  const top = hyp.slice(0, 150).map((h) => score(m, h.f2i, h.spec, 2)).filter((h): h is Scored => !!h && h.visible >= 25).sort((a, b) => rank(m, b) - rank(m, a))
  const leaders: Scored[] = []
  for (const h of top) {
    if (leaders.length >= 4) break
    if (leaders.some((l) => sameFit(l.f2i, h.f2i, m.width, m.height))) continue
    leaders.push(h)
  }
  let best: FieldFit | null = null
  let bestScore = -Infinity
  for (const l of leaders) {
    const r = refine(m, l.f2i, l.spec)
    const s = score(m, r, l.spec, 1.5, true)
    if (!s) continue
    const val = rank(m, s) * cameraPlausibility(r, m.width, m.height) * (l.spec === preferred ? 1 : 0.94)
    if (val > bestScore) {
      const fit = finish(m, r, l.spec, o.prior, preferred)
      if (fit) { best = fit; bestScore = val }
    }
  }
  return best
}

function sameFit(a: H3, b: H3, W: number, H: number): boolean {
  const ia = invertH(a), ib = invertH(b)
  for (const p of [{ x: W * 0.3, y: H * 0.5 }, { x: W * 0.7, y: H * 0.5 }, { x: W * 0.5, y: H * 0.8 }]) {
    const fa = applyH(ia, p), fb = applyH(ib, p)
    if (Math.hypot(fa.x - fb.x, fa.y - fb.y) > 1) return false
  }
  return true
}

/** Follow a previous fit: search a small image translation, then refine. */
function trackFrom(m: LineMap, prior: FieldFit): FieldFit | null {
  const W = m.width
  let best = prior.fieldToImage
  let bestS = -Infinity
  const span = Math.round(W * 0.03)
  const step = Math.max(2, Math.round(span / 6))
  for (let dy = -span; dy <= span; dy += step)
    for (let dx = -span; dx <= span; dx += step) {
      const T: H3 = [1, 0, dx, 0, 1, dy, 0, 0, 1]
      const h = mulRaw(T, prior.fieldToImage)
      const s = score(m, h, prior.hashSpec, 2)
      // prefer the smallest move: yard lines repeat every 5 yards
      const v = s ? s.score * (1 - (0.15 * Math.hypot(dx, dy)) / span) : -Infinity
      if (s && v > bestS) { bestS = v; best = h }
    }
  const r = refine(m, best, prior.hashSpec)
  return finish(m, r, prior.hashSpec, prior, prior.hashSpec)
}

function mulRaw(A: H3, B: H3): H3 {
  const o = new Array(9).fill(0)
  for (let i = 0; i < 3; i++) for (let j = 0; j < 3; j++) for (let k = 0; k < 3; k++) o[i * 3 + j] += A[i * 3 + k] * B[k * 3 + j]
  return o.map((v) => v / o[8]) as H3
}

/**
 * Per-clip registration with temporal consistency: tracks from the last good
 * fit, re-searches when tracking is lost, and keeps the yard numbering stable
 * across pans.
 */
export class FieldTracker {
  private last: FieldFit | null = null
  private lastT = -Infinity
  private prev: { g: Float32Array; w: number; h: number } | null = null
  private o: Omit<RegisterOptions, 'prior' | 'boxes'>
  constructor(o: Omit<RegisterOptions, 'prior' | 'boxes'> = {}) {
    this.o = o
  }
  update(px: Pixels, t: number, boxes?: RegisterOptions['boxes']): FieldFit | null {
    const small = thumb(px)
    let prior = this.last && t - this.lastT < 3 ? this.last : null
    // Camera pan since the last good frame, from the whole picture (stands, grass texture),
    // so the tracker follows the right yard line rather than the next one over.
    if (prior && this.prev && this.prev.w === small.w) {
      const mv = imageShift(this.prev, small)
      if (mv) {
        const k = px.width / small.w
        const T: H3 = [1, 0, mv.dx * k, 0, 1, mv.dy * k, 0, 0, 1]
        const f2i = mulRaw(T, prior.fieldToImage)
        prior = { ...prior, fieldToImage: f2i, imageToField: invertH(f2i) }
      }
    }
    const fit = registerFrame(px, { ...this.o, boxes, prior })
    if (fit && fit.confidence >= 0.3) {
      this.last = fit
      this.lastT = t
      this.prev = small
    } else if (!prior) this.prev = small
    return fit
  }
  reset() {
    this.last = null
    this.lastT = -Infinity
    this.prev = null
  }
}

/** Grey thumbnail, 160 px wide. */
function thumb(px: Pixels): { g: Float32Array; w: number; h: number } {
  const w = 160
  const k = px.width / w
  const h = Math.max(1, Math.round(px.height / k))
  const g = new Float32Array(w * h)
  for (let y = 0; y < h; y++)
    for (let x = 0; x < w; x++) {
      let s = 0, n = 0
      const x0 = Math.floor(x * k), y0 = Math.floor(y * k)
      for (let yy = y0; yy < Math.min(px.height, y0 + k); yy += 2)
        for (let xx = x0; xx < Math.min(px.width, x0 + k); xx += 2) {
          const i = (yy * px.width + xx) * 4
          s += px.data[i] * 0.3 + px.data[i + 1] * 0.59 + px.data[i + 2] * 0.11
          n++
        }
      g[y * w + x] = n ? s / n : 0
    }
  return { g, w, h }
}

/** Global translation between two thumbnails (block matching on the central region), or null if flat. */
export function imageShift(a: { g: Float32Array; w: number; h: number }, b: { g: Float32Array; w: number; h: number }): { dx: number; dy: number } | null {
  const R = 28, Ry = 14
  const x0 = R, x1 = a.w - R, y0 = Ry, y1 = a.h - Ry
  let best = Infinity, bx = 0, by = 0, second = Infinity
  // texture check
  let varSum = 0
  for (let y = y0; y < y1; y += 2) for (let x = x0; x < x1 - 1; x += 2) varSum += Math.abs(a.g[y * a.w + x] - a.g[y * a.w + x + 1])
  if (varSum / (((y1 - y0) / 2) * ((x1 - x0) / 2)) < 0.6) return null
  for (let dy = -Ry; dy <= Ry; dy++)
    for (let dx = -R; dx <= R; dx++) {
      let sad = 0
      for (let y = y0; y < y1; y += 2) {
        const ra = y * a.w, rb = (y + dy) * a.w + dx
        for (let x = x0; x < x1; x += 2) sad += Math.abs(a.g[ra + x] - b.g[rb + x])
        if (sad >= best) break
      }
      if (sad < best) { second = best; best = sad; bx = dx; by = dy } else if (sad < second) second = sad
    }
  if (!Number.isFinite(best)) return null
  return { dx: bx, dy: by }
}

// ------------------------------------------------------------------ per-play track of fits

/** One registered frame: time, image(px) -> field homography, confidence. */
export interface FieldKey {
  t: number
  h: number[]
  c: number
}

/** Compact, rounded keys for storage. */
export function toKey(t: number, fit: FieldFit): FieldKey {
  const h = fit.imageToField.map((v) => Number(v.toPrecision(7)))
  return { t: Math.round(t * 1000) / 1000, h, c: fit.confidence }
}

/**
 * Smooth a clip's per-frame fits: low-confidence frames take the nearest
 * confident neighbour, confident frames are averaged with their confident
 * neighbours (weights by confidence) to remove jitter.
 */
export function smoothKeys(keys: FieldKey[], minConf = 0.35): FieldKey[] {
  const good = keys.map((k) => k.c >= minConf)
  if (!good.some(Boolean)) return keys
  const norm = (h: number[]) => h.map((v) => v / h[8])
  return keys.map((k, i) => {
    if (!good[i]) {
      let j = -1
      for (let d = 1; d < keys.length && j < 0; d++) {
        if (i - d >= 0 && good[i - d]) j = i - d
        else if (i + d < keys.length && good[i + d]) j = i + d
      }
      return { t: k.t, h: keys[j].h, c: Math.min(keys[j].c, 0.99) * 0.9 }
    }
    const acc = new Array(9).fill(0)
    let w = 0
    for (const j of [i - 1, i, i + 1]) {
      if (j < 0 || j >= keys.length || !good[j]) continue
      const wt = keys[j].c * (j === i ? 2 : 1)
      norm(keys[j].h).forEach((v, n) => (acc[n] += wt * v))
      w += wt
    }
    return { t: k.t, h: acc.map((v) => Number((v / w).toPrecision(7))), c: k.c }
  })
}

/** Image -> field homography at time t (nearest confident key), or null. */
export function keyAt(keys: FieldKey[], t: number, minConf = 0.3): FieldKey | null {
  let best: FieldKey | null = null
  for (const k of keys) if (k.c >= minConf && (!best || Math.abs(k.t - t) < Math.abs(best.t - t))) best = k
  return best
}

// ------------------------------------------------------------------ one play's field

/** A play's registration: keys over time, stored with the play. */
export interface PlayField {
  /** per registered frame (analysed-frame pixels -> field yards), smoothed */
  keys: FieldKey[]
  /** 0..1, around the snap: what the formation read depends on */
  confidence: number
  view: View | null
  hashSpec: HashSpec
  /** a coach lined it up by hand */
  manual?: boolean
  /**
   * Yards to add to field y so it reads as the real yard line (0..100 from the left
   * goal line as filmed). Lines alone can't tell which yard line is which; unset means
   * field position is unknown. Everything relative (formation, hash, depth) still works.
   */
  anchor?: number
}

/** Summarise a clip's keys: smoothing, and the confidence that matters (around the snap). */
export function playField(keys: FieldKey[], snapTime: number, hashSpec: HashSpec, view: View | null): PlayField {
  const sm = smoothKeys(keys)
  const near = keys.filter((k) => Math.abs(k.t - snapTime) <= 1.5).map((k) => k.c).sort((a, b) => a - b)
  const all = keys.map((k) => k.c).sort((a, b) => a - b)
  const med = (a: number[]) => (a.length ? a[a.length >> 1] : 0)
  const confidence = near.length ? Math.min(1, 0.7 * med(near) + 0.3 * med(all)) : med(all) * 0.8
  return { keys: sm, confidence: Math.round(confidence * 1000) / 1000, view, hashSpec }
}

/** Image -> field mapping at time t for a play, or null when no usable key exists. */
export function fieldAt(f: PlayField, t: number, minConf = 0.3): H3 | null {
  const k = keyAt(f.keys, t, f.manual ? 0 : minConf)
  return k ? (k.h as H3) : null
}

/**
 * Pull a rough fit (a coach's drag) onto the painted lines in a frame. Keeps the
 * guess's yard numbering. Returns null when the paint doesn't support it.
 */
export function snapToLines(px: Pixels, f2iGuess: H3, hashSpec: HashSpec = 'hs'): FieldFit | null {
  const m = lineMap(px)
  if (m.count < 40) return null
  const prior: FieldFit = {
    fieldToImage: f2iGuess, imageToField: invertH(f2iGuess), confidence: 1, view: viewOf(f2iGuess, m.width, m.height).view,
    hashSpec, support: 0, rms: 0, yardLines: 0, sideLines: 0, explained: 0,
  }
  const near = trackFrom(m, prior)
  if (near && near.confidence >= 0.6) return near
  // A rough guess (one handle off, a skewed grid) can sit outside the local search:
  // search the whole frame, then keep the coach's orientation and yard numbering.
  const full = registerLineMap(m, { hashSpec, strictSpec: true })
  const aligned = full ? finish(m, full.fieldToImage, hashSpec, prior, hashSpec) : null
  return aligned && aligned.confidence > (near?.confidence ?? 0) ? aligned : near
}

/** Internals, exported for tests and the film lab. */
export const _internals = { score, rank, explained, refine, hypotheses }
