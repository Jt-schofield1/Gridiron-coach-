import { hungarian } from './hungarian'
import type { FieldTrack } from './reconstruct'
import type { FieldPoint, TeamLabel } from './types'

/**
 * Post-hoc tracklet stitching (ID-switch / fragment repair) for field-mapped tracks.
 *
 * Appearance-free: ByteTrack fragments of one player (detector misses, re-IDs) are
 * re-linked purely from motion, in the spirit of AFLink / GSI style offline linkers.
 * For each candidate pair (A ends, B starts later) both ends are extrapolated with a
 * robust least-squares velocity to the middle of the gap; the Mahalanobis-like
 * distance between the two predictions plus a velocity-consistency term is mapped to
 * a 0..1 score. Pairs are assigned with the Hungarian method and only merged when they
 * are also each other's best candidate. Repeat until stable (chains of 3+ fragments).
 */

export interface StitchOptions {
  /** Largest gap between fragments to bridge, seconds. Default 2. */
  maxGap?: number
  /** Largest plausible player speed, yd/s. Default 10.5. */
  maxSpeed?: number
  /**
   * Minimum link score (0..1) for a pair to be considered at all. Default 0.05.
   * The real safeguard is the ambiguity margin: a link is only made when every
   * alternative explanation (other pairings, or no link) is clearly less likely.
   */
  minScore?: number
  /** Players per side on the field (informational cap; stitching never forces it). Default 11. */
  perSide?: number
  /** Per-sample position noise (1 sigma), yards. Default: estimated from the tracks themselves. */
  noise?: number
}

export interface StitchResult {
  tracks: FieldTrack[]
  merges: { into: number; from: number; gap: number; score: number }[]
}

type Pt = { t: number; p: FieldPoint }

interface EndFit {
  t: number
  p: FieldPoint
  /** Velocity, or null with a single sample. */
  v: FieldPoint | null
  /** Std-dev of fitted position / velocity per axis. */
  sp: number
  sv: number
}

/** Typical player acceleration used to widen uncertainty over a gap, yd/s^2. */
const ACCEL = 3
/** Velocity sigma assumed for a side whose velocity is unknown (single sample). */
const SV_UNKNOWN = 4
/** Floor on velocity mismatch tolerance, yd/s. */
const SV_FLOOR = 1.2
/** Window used to fit end/start velocity, seconds. */
const FIT_WINDOW = 1.0
/** Allowance on top of maxSpeed*gap for the hard displacement gate, yards. */
const GATE_SLACK = 1.5
/** score = exp(-D^2 / SCORE_SCALE), D^2 = position Mahalanobis + 0.5 * velocity Mahalanobis. */
const SCORE_SCALE = 6
/** Required log-likelihood margin of the chosen link over the best alternative explanation. */
const MARGIN = 1
/** Safety factor on the estimated noise (model mismatch: accelerations, homography error). */
const NOISE_INFLATE = 1.25

/**
 * Per-axis position noise (1 sigma) from robust second differences of evenly spaced
 * samples: x[k+1] - 2x[k] + x[k-1] has variance ~6 sigma^2 for white noise (player
 * acceleration contributes little at 5-10 fps). Falls back to 0.8 yd.
 */
function estimateNoise(tracks: FieldTrack[], dt: number): number {
  const d: number[] = []
  for (const tr of tracks) {
    if (tr.team === 'REF') continue
    const p = [...tr.pts].sort((a, b) => a.t - b.t)
    for (let k = 1; k + 1 < p.length; k++) {
      const h1 = p[k].t - p[k - 1].t, h2 = p[k + 1].t - p[k].t
      if (Math.abs(h1 - dt) > dt * 0.25 || Math.abs(h2 - dt) > dt * 0.25) continue
      d.push(Math.abs(p[k + 1].p.x - 2 * p[k].p.x + p[k - 1].p.x), Math.abs(p[k + 1].p.y - 2 * p[k].p.y + p[k - 1].p.y))
    }
  }
  if (d.length < 20) return 0.8
  d.sort((a, b) => a - b)
  const sigma = d[d.length >> 1] / 0.6745 / Math.sqrt(6)
  return Math.min(2.5, Math.max(0.3, sigma))
}

function medianDt(tracks: FieldTrack[]): number {
  const d: number[] = []
  for (const tr of tracks) for (let i = 1; i < tr.pts.length; i++) {
    const x = tr.pts[i].t - tr.pts[i - 1].t
    if (x > 1e-6) d.push(x)
  }
  if (!d.length) return 0.2
  d.sort((a, b) => a - b)
  return d[d.length >> 1]
}

/** Least-squares line through the samples nearest one end, evaluated at that end. */
function fitEnd(pts: Pt[], atEnd: boolean, noise: number): EndFit {
  const n = pts.length
  const ref = atEnd ? pts[n - 1] : pts[0]
  const sel: Pt[] = []
  for (let k = 0; k < n; k++) {
    const q = atEnd ? pts[n - 1 - k] : pts[k]
    if (sel.length >= 2 && Math.abs(q.t - ref.t) > FIT_WINDOW + 1e-9) break
    sel.push(q)
  }
  if (sel.length < 2) return { t: ref.t, p: { ...ref.p }, v: null, sp: noise, sv: SV_UNKNOWN }
  const m = sel.length
  let tb = 0, xb = 0, yb = 0
  for (const q of sel) { tb += q.t - ref.t; xb += q.p.x; yb += q.p.y }
  tb /= m; xb /= m; yb /= m
  let sxx = 0, sxy = 0, syy = 0
  for (const q of sel) {
    const dt = q.t - ref.t - tb
    sxx += dt * dt
    sxy += dt * (q.p.x - xb)
    syy += dt * (q.p.y - yb)
  }
  if (sxx < 1e-9) return { t: ref.t, p: { x: xb, y: yb }, v: null, sp: noise / Math.sqrt(m), sv: SV_UNKNOWN }
  const vx = sxy / sxx, vy = syy / sxx
  // Evaluate the line at the end time (offset 0 relative to ref).
  const p = { x: xb - vx * tb, y: yb - vy * tb }
  const sp = noise * Math.sqrt(1 / m + (tb * tb) / sxx)
  const sv = noise / Math.sqrt(sxx)
  return { t: ref.t, p, v: { x: vx, y: vy }, sp, sv }
}

interface Frag {
  tr: FieldTrack
  t0: number
  t1: number
  head: EndFit
  tail: EndFit
}

function mkFrag(tr: FieldTrack, noise: number): Frag {
  return {
    tr,
    t0: tr.pts[0].t,
    t1: tr.pts[tr.pts.length - 1].t,
    head: fitEnd(tr.pts, false, noise),
    tail: fitEnd(tr.pts, true, noise),
  }
}

function teamsCompatible(a: TeamLabel, b: TeamLabel): boolean {
  if (a === 'REF' || b === 'REF') return false
  return a === b || a === 'UNK' || b === 'UNK'
}

/** Link score in 0..1 for "A continues as B", or -1 if the pair is not feasible. */
function linkScore(a: Frag, b: Frag, dt: number, maxGap: number, maxSpeed: number): number {
  if (!teamsCompatible(a.tr.team, b.tr.team)) return -1
  const gap = b.t0 - a.t1
  if (gap > maxGap + 1e-9) return -1
  if (gap < -(dt * 1.01)) return -1 // overlap of at most one sample
  if (b.t1 <= a.t1 || b.t0 <= a.t0) return -1
  const g = Math.max(gap, 0)
  const ae = a.tail, bs = b.head
  const disp = Math.hypot(bs.p.x - ae.p.x, bs.p.y - ae.p.y)
  if (disp > maxSpeed * Math.max(g, dt) + GATE_SLACK) return -1

  // Velocities; a side with no velocity borrows the other's (if any).
  const va = ae.v ?? bs.v ?? { x: 0, y: 0 }
  const vb = bs.v ?? ae.v ?? { x: 0, y: 0 }
  const sva = ae.v ? ae.sv : SV_UNKNOWN
  const svb = bs.v ? bs.sv : SV_UNKNOWN

  // Extrapolate both ends to the middle of the gap.
  const h = g / 2
  const pa = { x: ae.p.x + va.x * h, y: ae.p.y + va.y * h }
  const pb = { x: bs.p.x - vb.x * h, y: bs.p.y - vb.y * h }
  const acc = 0.5 * ACCEL * h * h
  const varA = ae.sp ** 2 + (sva * h) ** 2 + acc * acc
  const varB = bs.sp ** 2 + (svb * h) ** 2 + acc * acc
  const dp2 = ((pa.x - pb.x) ** 2 + (pa.y - pb.y) ** 2) / (varA + varB)

  let dv2 = 0
  if (ae.v && bs.v) {
    const varV = ae.sv ** 2 + bs.sv ** 2 + (ACCEL * g) ** 2 + SV_FLOOR ** 2
    dv2 = ((ae.v.x - bs.v.x) ** 2 + (ae.v.y - bs.v.y) ** 2) / varV
  }
  const d2 = dp2 + 0.5 * dv2
  const gapTerm = 1 - 0.3 * (g / Math.max(maxGap, 1e-6))
  return Math.exp(-d2 / SCORE_SCALE) * gapTerm
}

function joinTracks(a: FieldTrack, b: FieldTrack, dt: number): FieldTrack {
  const last = a.pts[a.pts.length - 1]
  const rest = b.pts.filter((q) => q.t > last.t + 1e-9)
  const fill: Pt[] = []
  if (rest.length) {
    const first = rest[0]
    const span = first.t - last.t
    for (let t = last.t + dt; t < first.t - dt / 2; t += dt) {
      const u = (t - last.t) / span
      fill.push({ t, p: { x: last.p.x + (first.p.x - last.p.x) * u, y: last.p.y + (first.p.y - last.p.y) * u } })
    }
  }
  return {
    id: a.id,
    team: a.team === 'UNK' ? b.team : a.team,
    pts: [...a.pts.map((q) => ({ t: q.t, p: { ...q.p } })), ...fill, ...rest.map((q) => ({ t: q.t, p: { ...q.p } }))],
  }
}

export function stitchTracks(tracks: FieldTrack[], o: StitchOptions = {}): StitchResult {
  const maxGap = o.maxGap ?? 2
  const maxSpeed = o.maxSpeed ?? 10.5
  const minScore = o.minScore ?? 0.05
  const dt = medianDt(tracks)
  const noise = o.noise ?? estimateNoise(tracks, dt) * NOISE_INFLATE

  // Work on sorted copies; empty tracks pass through untouched.
  let cur: FieldTrack[] = tracks.map((tr) => ({
    id: tr.id,
    team: tr.team,
    pts: [...tr.pts].sort((a, b) => a.t - b.t).map((q) => ({ t: q.t, p: { ...q.p } })),
  }))
  const merges: StitchResult['merges'] = []

  for (let round = 0; round < 50; round++) {
    const idx = cur.map((_, i) => i).filter((i) => cur[i].pts.length > 0 && cur[i].team !== 'REF')
    const frags = idx.map((i) => mkFrag(cur[i], noise))
    const n = frags.length
    if (n < 2) break
    const S: number[][] = frags.map((a) => frags.map((b) => (a === b ? -1 : linkScore(a, b, dt, maxGap, maxSpeed))))
    const next = selectLinks(S, minScore, MARGIN)
    const hasPrev = new Set<number>()
    for (const { j } of next.values()) hasPrev.add(j)
    if (!next.size) break

    const consumed = new Set<number>()
    const replaced = new Map<number, FieldTrack>()
    for (let i = 0; i < n; i++) {
      if (hasPrev.has(i) || !next.has(i)) continue
      let acc = frags[i].tr
      let k = i
      while (next.has(k)) {
        const { j, s } = next.get(k)!
        const b = frags[j].tr
        merges.push({ into: acc.id, from: b.id, gap: round3(b.pts[0].t - acc.pts[acc.pts.length - 1].t), score: round3(s) })
        acc = joinTracks(acc, b, dt)
        consumed.add(idx[j])
        k = j
      }
      replaced.set(idx[i], acc)
    }
    cur = cur.flatMap((tr, i) => (consumed.has(i) ? [] : [replaced.get(i) ?? tr]))
  }
  return { tracks: cur, merges }
}

/**
 * Choose links from a score matrix (rows = track ends, cols = track starts).
 * Per connected component of the feasible graph, solve the assignment with explicit
 * "no link" options (Hungarian on -log score), then keep a link only if forbidding it
 * makes the best alternative explanation clearly worse (by `margin` in log-likelihood).
 */
function selectLinks(S: number[][], minScore: number, margin: number): Map<number, { j: number; s: number }> {
  const n = S.length
  const parent = Array.from({ length: 2 * n }, (_, i) => i)
  const find = (x: number): number => (parent[x] === x ? x : (parent[x] = find(parent[x])))
  let any = false
  for (let i = 0; i < n; i++) for (let j = 0; j < n; j++) if (S[i][j] >= minScore) {
    parent[find(i)] = find(n + j)
    any = true
  }
  const out = new Map<number, { j: number; s: number }>()
  if (!any) return out
  const comps = new Map<number, { rows: number[]; cols: number[] }>()
  for (let x = 0; x < 2 * n; x++) {
    const r = find(x)
    if (!comps.has(r)) comps.set(r, { rows: [], cols: [] })
    if (x < n) comps.get(r)!.rows.push(x)
    else comps.get(r)!.cols.push(x - n)
  }
  const c0 = -Math.log(minScore)
  for (const { rows, cols } of comps.values()) {
    if (!rows.length || !cols.length) continue
    const R = rows.length, K = cols.length, N = R + K
    const M: number[][] = Array.from({ length: N }, (_, a) =>
      Array.from({ length: N }, (_, b) => {
        if (a < R && b < K) {
          const sc = S[rows[a]][cols[b]]
          return sc >= minScore ? -Math.log(sc) : Infinity
        }
        if (a < R) return b - K === a ? c0 : Infinity // end without a link
        if (b < K) return a - R === b ? c0 : Infinity // start without a link
        return 0
      }),
    )
    const solve = () => {
      const as = hungarian(M)
      let cost = 0
      for (let a = 0; a < N; a++) cost += as[a] >= 0 && Number.isFinite(M[a][as[a]]) ? M[a][as[a]] : 1e6
      return { as, cost }
    }
    const base = solve()
    for (let a = 0; a < R; a++) {
      const b = base.as[a]
      if (b < 0 || b >= K) continue
      const keep = M[a][b]
      M[a][b] = Infinity
      const alt = solve().cost
      M[a][b] = keep
      if (alt - base.cost >= margin) out.set(rows[a], { j: cols[b], s: S[rows[a]][cols[b]] })
    }
  }
  return out
}

const round3 = (x: number) => Math.round(x * 1000) / 1000
