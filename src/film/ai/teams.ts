import type { Box, Pixels, TeamLabel } from './types'

/**
 * Team split by jersey colour.
 *  - For each detection, sample the torso (upper-middle of the box), drop
 *    field-green and very dark/bright-saturated outliers, and take the median
 *    colour in CIELAB (perceptually uniform, so k-means distances mean something).
 *  - Aggregate per track (median over frames) -> one colour per player.
 *  - k-means (k=2, k-means++ with a fixed seed) over tracks -> team A / B.
 *  - Referee heuristic: striped shirt = many very dark AND very bright
 *    low-chroma pixels in the torso, and chroma of the median colour is low.
 * Fails when both teams wear similar colours, under heavy shadow, or for
 * white-vs-grey uniforms; the UI should let the coach swap/fix labels.
 */
export type Lab = [number, number, number]

export function rgbToLab(r: number, g: number, b: number): Lab {
  const lin = (c: number) => {
    c /= 255
    return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4
  }
  const R = lin(r)
  const G = lin(g)
  const B = lin(b)
  const X = (0.4124 * R + 0.3576 * G + 0.1805 * B) / 0.95047
  const Y = 0.2126 * R + 0.7152 * G + 0.0722 * B
  const Z = (0.0193 * R + 0.1192 * G + 0.9505 * B) / 1.08883
  const f = (t: number) => (t > 0.008856 ? Math.cbrt(t) : 7.787 * t + 16 / 116)
  return [116 * f(Y) - 16, 500 * (f(X) - f(Y)), 200 * (f(Y) - f(Z))]
}

const chroma = (l: Lab) => Math.hypot(l[1], l[2])
const dist2 = (a: Lab, b: Lab) => (a[0] - b[0]) ** 2 + (a[1] - b[1]) ** 2 + (a[2] - b[2]) ** 2

/** Field grass: green hue (a* clearly negative, b* positive-ish) with some chroma. */
export function isGrass(l: Lab): boolean {
  return l[1] < -12 && l[2] > -5 && chroma(l) > 15
}

export interface JerseySample {
  lab: Lab
  /** fraction of torso pixels that are near-black low-chroma */
  dark: number
  /** fraction that are near-white low-chroma */
  bright: number
  /** number of usable pixels */
  n: number
}

/** Sample the jersey colour of one detection. */
export function jerseySample(px: Pixels, box: Pick<Box, 'x' | 'y' | 'w' | 'h'>, step = 1): JerseySample | null {
  const x0 = Math.max(0, Math.floor(box.x + box.w * 0.25))
  const x1 = Math.min(px.width, Math.ceil(box.x + box.w * 0.75))
  const y0 = Math.max(0, Math.floor(box.y + box.h * 0.18))
  const y1 = Math.min(px.height, Math.ceil(box.y + box.h * 0.5))
  const L: number[] = []
  const A: number[] = []
  const Bs: number[] = []
  let dark = 0
  let bright = 0
  let total = 0
  for (let y = y0; y < y1; y += step)
    for (let x = x0; x < x1; x += step) {
      const i = (y * px.width + x) * 4
      const lab = rgbToLab(px.data[i], px.data[i + 1], px.data[i + 2])
      total++
      if (isGrass(lab)) continue
      if (chroma(lab) < 12) {
        if (lab[0] < 25) dark++
        else if (lab[0] > 80) bright++
      }
      L.push(lab[0])
      A.push(lab[1])
      Bs.push(lab[2])
    }
  if (L.length < 4) return null
  return { lab: [median(L), median(A), median(Bs)], dark: dark / total, bright: bright / total, n: L.length }
}

export function median(xs: number[]): number {
  const a = [...xs].sort((p, q) => p - q)
  const m = a.length >> 1
  return a.length % 2 ? a[m] : (a[m - 1] + a[m]) / 2
}

export function isStriped(samples: JerseySample[]): boolean {
  if (!samples.length) return false
  const d = median(samples.map((s) => s.dark))
  const b = median(samples.map((s) => s.bright))
  const c = median(samples.map((s) => chroma(s.lab)))
  return d > 0.2 && b > 0.2 && c < 15
}

/** Deterministic k-means++ (seeded LCG) in Lab space. */
export function kmeans(points: Lab[], k: number, iters = 20, seed = 42): { centers: Lab[]; labels: number[] } {
  if (points.length === 0) return { centers: [], labels: [] }
  let s = seed >>> 0
  const rnd = () => ((s = (s * 1664525 + 1013904223) >>> 0) / 2 ** 32)
  const centers: Lab[] = [points[Math.floor(rnd() * points.length)]]
  while (centers.length < Math.min(k, points.length)) {
    const d = points.map((p) => Math.min(...centers.map((c) => dist2(p, c))))
    const sum = d.reduce((a, b) => a + b, 0)
    if (sum === 0) break
    let r = rnd() * sum
    let idx = 0
    while (idx < d.length - 1 && (r -= d[idx]) > 0) idx++
    centers.push(points[idx])
  }
  let labels = points.map(() => 0)
  for (let it = 0; it < iters; it++) {
    labels = points.map((p) => {
      let best = 0
      for (let c = 1; c < centers.length; c++) if (dist2(p, centers[c]) < dist2(p, centers[best])) best = c
      return best
    })
    let moved = false
    for (let c = 0; c < centers.length; c++) {
      const mem = points.filter((_, i) => labels[i] === c)
      if (!mem.length) continue
      const m: Lab = [0, 1, 2].map((j) => mem.reduce((a, p) => a + p[j], 0) / mem.length) as Lab
      if (dist2(m, centers[c]) > 1e-9) moved = true
      centers[c] = m
    }
    if (!moved) break
  }
  return { centers, labels }
}

export interface TeamAssignment {
  /** track id -> label */
  labels: Map<number, TeamLabel>
  /** Lab centres of teams A and B */
  centers: Lab[]
  /** median track colour (Lab) per track */
  colors: Map<number, Lab>
  /** separation between centres in Delta-E; < ~15 means unreliable */
  separation: number
}

/**
 * Split tracks into two teams + referees.
 * `perTrack` = jersey samples collected for each track over several frames.
 * Team A is the cluster with more members at the line... callers decide which is
 * offense; here A is simply the larger cluster (ties: darker).
 */
export function splitTeams(perTrack: Map<number, JerseySample[]>): TeamAssignment {
  const labels = new Map<number, TeamLabel>()
  const colors = new Map<number, Lab>()
  const ids: number[] = []
  const pts: Lab[] = []
  for (const [id, samples] of perTrack) {
    if (!samples.length) {
      labels.set(id, 'UNK')
      continue
    }
    const lab: Lab = [0, 1, 2].map((j) => median(samples.map((s) => s.lab[j]))) as Lab
    colors.set(id, lab)
    if (isStriped(samples)) {
      labels.set(id, 'REF')
      continue
    }
    ids.push(id)
    pts.push(lab)
  }
  const { centers, labels: km } = kmeans(pts, 2)
  // Order clusters: larger first, so 'A' is stable across runs.
  const count = [0, 1].map((c) => km.filter((l) => l === c).length)
  const order = count[0] > count[1] || (count[0] === count[1] && (centers[0]?.[0] ?? 0) <= (centers[1]?.[0] ?? 0)) ? [0, 1] : [1, 0]
  ids.forEach((id, i) => labels.set(id, km[i] === order[0] ? 'A' : 'B'))
  const ordered = order.map((o) => centers[o]).filter(Boolean)
  const separation = ordered.length === 2 ? Math.sqrt(dist2(ordered[0], ordered[1])) : 0
  return { labels, centers: ordered, colors, separation }
}
