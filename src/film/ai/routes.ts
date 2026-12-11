import type { Vec } from '../../playbook/model'
import { polylineLength, samplePath } from '../../playbook/geometry'
import { BACK_PRESETS, ROUTES } from '../../playbook/quick'

/**
 * Route reading: turn one receiver's tracked path (play coords, noisy, ~5 fps) into a route of the
 * route tree, with a depth and a confidence.
 *
 * Method: nearest template (Kinney 2020 style) over the app's own one-tap route presets, each tried at
 * every depth it allows, compared by arc length so speed differences don't matter. Tracks are first
 * de-jittered (moving average + a dead band, so standing still doesn't add length) and compared only
 * over the length both have, with a penalty for the part one of them lacks (a track cut short by the
 * end of the clip is cheap, a player who kept running past a short route's end is not).
 *
 * The output id is a preset id from src/playbook/quick.ts (or 'cross'), so a rebuilt play can be
 * regenerated cleanly by the play builder, and "deeper / shorter" still works on it.
 */

export type RouteFamily =
  | 'flat' | 'slant' | 'hitch' | 'curl' | 'out' | 'in' | 'drag' | 'corner' | 'post' | 'vertical' | 'wheel' | 'screen' | 'swing' | 'cross'

export const FAMILY: Record<string, RouteFamily> = {
  flat: 'flat', slant: 'slant', hitch: 'hitch', stick: 'hitch', curl: 'curl', comeback: 'curl', out: 'out', in: 'in', dig: 'in',
  drag: 'drag', corner: 'corner', post: 'post', go: 'vertical', fade: 'vertical', seam: 'vertical', wheel: 'wheel', bubble: 'screen',
  'swing-r': 'swing', 'swing-l': 'swing', 'check-r': 'swing', 'check-l': 'swing', 'wheel-r': 'wheel', 'wheel-l': 'wheel', cross: 'cross',
}

export const FAMILY_LABEL: Record<RouteFamily, string> = {
  flat: 'Flat', slant: 'Slant', hitch: 'Hitch', curl: 'Curl', out: 'Out', in: 'In / dig', drag: 'Drag', corner: 'Corner', post: 'Post',
  vertical: 'Vertical', wheel: 'Wheel', screen: 'Screen', swing: 'Swing', cross: 'Deep cross',
}

export interface RouteRead {
  /** preset id from src/playbook/quick.ts, or 'cross' */
  id: string
  label: string
  family: RouteFamily
  depth?: number
  /** 0..1, share of the evidence among all routes (softmax over template costs) */
  confidence: number
  /** mean distance (yd) between the track and the chosen template */
  fit: number
  /** next best routes of a different family */
  alternatives: { id: string; family: RouteFamily; confidence: number }[]
  /** how much of the route we actually saw, yards */
  seen: number
}

export interface Sample { dt: number; p: Vec }

interface Template { id: string; label: string; depth?: number; poly: Vec[]; length: number; ends: boolean }

const K = 24

/** Points at equal arc-length spacing over the first `len` yards of `pts`. */
function resample(pts: Vec[], len: number, k = K): Vec[] {
  const out: Vec[] = []
  let seg = 1
  let acc = 0
  for (let i = 0; i < k; i++) {
    const s = (len * i) / (k - 1)
    while (seg < pts.length - 1) {
      const L = Math.hypot(pts[seg].x - pts[seg - 1].x, pts[seg].y - pts[seg - 1].y)
      if (acc + L >= s) break
      acc += L
      seg++
    }
    const a = pts[seg - 1] ?? pts[0]
    const b = pts[seg] ?? a
    const L = Math.hypot(b.x - a.x, b.y - a.y)
    const u = L < 1e-9 ? 0 : Math.min(1, Math.max(0, (s - acc) / L))
    out.push({ x: a.x + u * (b.x - a.x), y: a.y + u * (b.y - a.y) })
  }
  return out
}

/** Moving average over 3 samples, then drop points that moved less than `band` yards from the last kept one. */
export function dejitter(path: Vec[], band = 0.6): Vec[] {
  if (path.length < 3) return path.slice()
  const sm = path.map((p, i) => {
    if (i === 0 || i === path.length - 1) return p
    const a = path[i - 1], b = path[i + 1]
    return { x: 0.25 * a.x + 0.5 * p.x + 0.25 * b.x, y: 0.25 * a.y + 0.5 * p.y + 0.25 * b.y }
  })
  const out = [sm[0]]
  for (let i = 1; i < sm.length; i++) {
    const last = out[out.length - 1]
    if (Math.hypot(sm[i].x - last.x, sm[i].y - last.y) >= band) out.push(sm[i])
  }
  if (out.length === 1 && sm.length > 1) out.push(sm[sm.length - 1])
  return out
}

/** Routes that stop (the receiver settles) vs routes that keep running when the clip ends. */
export const OPEN_ENDED = new Set(['go', 'fade', 'seam', 'post', 'corner', 'wheel', 'drag', 'dig', 'in', 'out', 'slant', 'cross', 'flat', 'wheel-r', 'wheel-l', 'swing-r', 'swing-l', 'check-r', 'check-l'])

/** Extra cost (yd) for routes that are rare in high school playbooks or easy to fake with noise. */
const PRIOR: Record<string, number> = { cross: 0.35, wheel: 0.1, fade: 0.05, bubble: 0.1 }

const insideOf = (x: number) => (x > 0.25 ? -1 : 1)

function templatesFor(at: Vec, back: boolean): Template[] {
  const pl = { id: 't', pos: back ? 'RB' : 'WR', team: 'O' as const, at, actions: [] }
  const out: Template[] = []
  const presets = back ? [...ROUTES.filter((r) => ['flat', 'wheel', 'out', 'in', 'slant', 'hitch', 'go', 'drag', 'bubble'].includes(r.id)), ...BACK_PRESETS.filter((b) => /^(swing|check|wheel)-/.test(b.id))] : ROUTES
  for (const p of presets) {
    const depths: (number | undefined)[] = []
    if (p.depth === undefined) depths.push(undefined)
    else if (['go', 'fade', 'seam'].includes(p.id)) depths.push(p.max ?? p.depth)
    else for (let d = p.min ?? p.depth; d <= (p.max ?? p.depth) + 1e-9; d += 1) depths.push(d)
    for (const d of depths) {
      const a = p.build(pl, d ?? 0, { players: [pl] })
      if (!a) continue
      const poly = [at, ...samplePath(a.path, a.style ?? 'sharp')]
      // open-ended routes: extend the last leg so a long track can still be compared against them
      if (OPEN_ENDED.has(p.id) && poly.length >= 2) {
        const b = poly[poly.length - 1], c = poly[poly.length - 2]
        const L = Math.hypot(b.x - c.x, b.y - c.y) || 1
        poly.push({ x: b.x + ((b.x - c.x) / L) * 15, y: b.y + ((b.y - c.y) / L) * 15 })
      }
      out.push({ id: p.id, label: p.label, depth: d, poly, length: polylineLength(poly), ends: !OPEN_ENDED.has(p.id) })
    }
  }
  // Deep crossing route (Y-cross): not a one-tap preset, drawn as a plain route.
  const i = insideOf(at.x)
  for (const d of [6, 8, 10]) {
    const poly = [at, { x: at.x, y: d }, { x: at.x + i * 20, y: d + 10 }, { x: at.x + i * 32, y: d + 16 }]
    out.push({ id: 'cross', label: 'Deep cross', depth: d, poly, length: polylineLength(poly), ends: false })
  }
  return out
}

function compare(obs: Vec[], obsLen: number, t: Template, stopped: boolean): number {
  const L = Math.min(obsLen, t.length)
  const a = resample(obs, L)
  const b = resample(t.poly, L)
  let sum = 0
  for (let k = 0; k < a.length; k++) sum += Math.hypot(a[k].x - b[k].x, a[k].y - b[k].y)
  const mean = sum / a.length
  const excess = Math.max(0, obsLen - t.length) // ran past the end of a route that stops
  const deficit = Math.max(0, t.length - obsLen) // track ended before the route did
  // A route that stops is cheap to see cut short; an open-ended one is only cheap if the player was still running.
  const deficitCost = t.ends ? 0.06 : stopped ? 0.18 : 0
  return mean + 0.12 * excess + deficitCost * Math.min(deficit, 12)
}

export interface ReadOptions {
  /** only use the first `window` seconds after the snap (routes are done by the throw) */
  window?: number
  /** softmax temperature in yards */
  tau?: number
}

/**
 * Read one route. `at` is the player's spot at the snap (play coords), `path` his post-snap samples.
 * Returns null when there is too little movement to call it a route.
 */
export function readRoute(at: Vec, path: Sample[], back = false, o: ReadOptions = {}): RouteRead | null {
  const win = o.window ?? 3.2
  const tau = o.tau ?? 0.45
  const inWin = path.filter((s) => s.dt > 0 && s.dt <= win)
  const pts = [at, ...inWin.map((s) => s.p)]
  // Settled: the player had time to keep running but barely moved over the last 0.8 s (sit, hitch, curl).
  const last = inWin[inWin.length - 1]
  const ref = last && [...inWin].reverse().find((s) => s.dt <= last.dt - 0.8)
  const stopped = !!last && !!ref && last.dt >= Math.min(win, 2.4) && Math.hypot(last.p.x - ref.p.x, last.p.y - ref.p.y) < 2
  const obs = dejitter(pts)
  const len = polylineLength(obs)
  if (len < 3) return null
  const best = new Map<string, { cost: number; t: Template }>()
  // A bubble screen starts by stepping BACK; without that first move it can't be one.
  const early = inWin.filter((s) => s.dt >= 0.2 && s.dt <= 0.8)
  const firstBack = early.length > 0 && early.reduce((m, s) => m + s.p.y, 0) / early.length - at.y < -0.45
  for (const t of templatesFor(at, back)) {
    if (t.id === 'bubble' && !firstBack) continue
    // rare routes need clearly better evidence than common ones
    const c = compare(obs, len, t, stopped) + (PRIOR[t.id] ?? 0)
    const cur = best.get(t.id)
    if (!cur || c < cur.cost) best.set(t.id, { cost: c, t })
  }
  const list = [...best.values()].sort((a, b) => a.cost - b.cost)
  // evidence is pooled per family: hitch vs stick or go vs fade are the same read for a coach
  const fam = new Map<RouteFamily, number>()
  let z = 0
  for (const e of list) {
    const w = Math.exp(-(e.cost - list[0].cost) / tau)
    z += w
    const f = FAMILY[e.t.id] ?? 'vertical'
    fam.set(f, (fam.get(f) ?? 0) + w)
  }
  const top = list[0]
  const family = FAMILY[top.t.id] ?? 'vertical'
  const alternatives = [...fam.entries()].filter(([f]) => f !== family).sort((a, b) => b[1] - a[1]).slice(0, 2)
    .map(([f, w]) => ({ id: list.find((e) => FAMILY[e.t.id] === f)!.t.id, family: f, confidence: round2(w / z) }))
  // A bad absolute fit caps the confidence, however clearly it beats the other templates.
  const absFit = Math.exp(-((Math.max(0, top.cost - 1.2) / 1.5) ** 2))
  return {
    id: top.t.id,
    label: top.t.label,
    family,
    depth: top.t.depth,
    confidence: round2(((fam.get(family) ?? 0) / z) * absFit),
    fit: round2(top.cost),
    alternatives,
    seen: round2(len),
  }
}

const round2 = (v: number) => Math.round(v * 100) / 100
