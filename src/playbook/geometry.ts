/**
 * Pure geometry for the play designer: snapping, mirroring, path math and the
 * standard football diagram symbols. Everything is in field YARDS (see model.ts):
 * +y is downfield for the offense. Conversion to SVG screen space (y down)
 * happens only in the `*D` string builders via `sy`.
 */
import { FIELD, type Action, type Play, type PlayPlayer, type Vec } from './model'

export const GRID = 0.5
export const HALF_W = FIELD.width / 2
/** Distance from the sideline to the top of the field numbers (yards). */
export const NUMBERS_FROM_SIDELINE = 9
/** Center-to-center spacing of adjacent linemen (body width + standard split). */
export const LINE_SPACING = 2.2
/** Depth a player sits at when "on the line" for each team. */
export const ON_LINE = { O: -0.6, D: 1 } as const
/** Offense must stay behind the ball, defense outside the neutral zone. */
export const LIMIT = { O: -0.5, D: 0.5 } as const
export const FIELD_Y = { min: -20, max: 40 } as const

const EPS = 1e-9
export const round = (v: number, step = GRID) => Math.round(v / step) * step
const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v))
export const add = (a: Vec, b: Vec): Vec => ({ x: a.x + b.x, y: a.y + b.y })
export const sub = (a: Vec, b: Vec): Vec => ({ x: a.x - b.x, y: a.y - b.y })
export const dist = (a: Vec, b: Vec) => Math.hypot(a.x - b.x, a.y - b.y)
export const lerp = (a: Vec, b: Vec, t: number): Vec => ({ x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t })
/** Avoid "-0" and float fuzz in stored coordinates. */
export const tidy = (v: number) => (Math.abs(v) < EPS ? 0 : Math.round(v * 1000) / 1000)
export const tidyVec = (p: Vec): Vec => ({ x: tidy(p.x), y: tidy(p.y) })

export function clampToField(p: Vec, margin = 0.5): Vec {
  return { x: clamp(p.x, -HALF_W + margin, HALF_W - margin), y: clamp(p.y, FIELD_Y.min, FIELD_Y.max) }
}

/** Snap a free path point (route/block corner) to the half-yard grid inside the field. */
export function snapPoint(p: Vec): Vec {
  const c = clampToField(p)
  return tidyVec({ x: round(c.x), y: round(c.y) })
}

// ---------------------------------------------------------------- player snapping

export type GuideKind = 'grid' | 'los' | 'split' | 'hash' | 'numbers' | 'ball' | 'player'
export interface Guide { axis: 'x' | 'y'; value: number; kind: GuideKind }
export interface SnapResult { at: Vec; guides: Guide[] }

/** Smaller = wins ties. Football landmarks beat generic alignment beats grid. */
const PRIORITY: Record<GuideKind, number> = { los: 0, split: 1, ball: 2, hash: 3, numbers: 3, player: 4, grid: 9 }
export const SNAP_RADIUS = 0.35

interface Candidate { value: number; kind: GuideKind }

function pick(v: number, cands: Candidate[], radius: number): Candidate | null {
  let best: Candidate | null = null
  let bestD = Infinity
  for (const c of cands) {
    const d = Math.abs(c.value - v)
    if (d > radius + EPS) continue
    if (!best || PRIORITY[c.kind] < PRIORITY[best.kind] || (PRIORITY[c.kind] === PRIORITY[best.kind] && d < bestD)) {
      best = c
      bestD = d
    }
  }
  return best
}

/**
 * Snap a dragged player. `others` are the other players in the play (the
 * dragged player excluded). Rules, in priority order:
 *  y: on-the-line depth for the team, other teammates' depth, then 0.5 yd grid,
 *     then clamped behind (offense) / beyond (defense) the neutral zone.
 *  x: lineman splits next to a teammate on the line, ball, hashes, numbers,
 *     other players' x (stacks/alignments), then 0.5 yd grid.
 */
export function snapPosition(raw: Vec, team: 'O' | 'D', others: Pick<PlayPlayer, 'at' | 'team'>[], radius = SNAP_RADIUS): SnapResult {
  const p = clampToField(raw)
  const guides: Guide[] = []

  // ---- y
  const yC: Candidate[] = [{ value: ON_LINE[team], kind: 'los' }]
  for (const o of others) if (o.team === team) yC.push({ value: o.at.y, kind: 'player' })
  const yHit = pick(p.y, yC, radius)
  let y = yHit ? yHit.value : round(p.y)
  if (yHit) guides.push({ axis: 'y', value: yHit.value, kind: yHit.kind })
  y = team === 'O' ? Math.min(y, LIMIT.O) : Math.max(y, LIMIT.D)

  // ---- x
  const xC: Candidate[] = [
    { value: 0, kind: 'ball' },
    { value: FIELD.hash, kind: 'hash' }, { value: -FIELD.hash, kind: 'hash' },
    { value: HALF_W - NUMBERS_FROM_SIDELINE, kind: 'numbers' }, { value: -(HALF_W - NUMBERS_FROM_SIDELINE), kind: 'numbers' },
  ]
  const onLine = Math.abs(y - ON_LINE[team]) < 1.2
  for (const o of others) {
    if (o.team !== team) continue
    xC.push({ value: o.at.x, kind: 'player' })
    if (onLine && Math.abs(o.at.y - ON_LINE[team]) < 1.2) {
      xC.push({ value: o.at.x + LINE_SPACING, kind: 'split' }, { value: o.at.x - LINE_SPACING, kind: 'split' })
    }
  }
  const xHit = pick(p.x, xC, radius)
  const x = xHit ? xHit.value : round(p.x)
  if (xHit) guides.push({ axis: 'x', value: xHit.value, kind: xHit.kind })

  return { at: tidyVec({ x, y }), guides }
}

// ---------------------------------------------------------------- mirroring

const SWAPS: Record<string, string> = {
  Rt: 'Lt', Lt: 'Rt', Right: 'Left', Left: 'Right', Rght: 'Lft', Lft: 'Rght',
  RT: 'LT', LT: 'RT', RG: 'LG', LG: 'RG', Rip: 'Liz', Liz: 'Rip', Ram: 'Lou', Lou: 'Ram',
}
const SWAP_RE = new RegExp(`\\b(${Object.keys(SWAPS).join('|')})\\b`, 'g')
/** "Gun Trips Rt" -> "Gun Trips Lt" (and back). One pass so swaps never cancel out. */
export function mirrorName(s: string): string {
  return s.replace(SWAP_RE, (m) => SWAPS[m] ?? m)
}

const mirrorVec = (v: Vec): Vec => ({ x: tidy(-v.x), y: v.y })

/** 'pull-r' <-> 'pull-l': one-tap presets that name a side swap with the flip. */
export const mirrorPresetId = (id: string) => id.replace(/-(r|l)$/, (_, s: string) => (s === 'r' ? '-l' : '-r'))

/** Flip a play left/right. Pure: returns a new play, ids and ball path kept. */
export function mirrorPlay(play: Play): Play {
  return {
    ...play,
    name: mirrorName(play.name),
    formation: mirrorName(play.formation),
    players: play.players.map((pl) => ({
      ...pl,
      at: mirrorVec(pl.at),
      actions: pl.actions.map((a) => ({ ...a, path: a.path.map(mirrorVec), ...(a.dir ? { dir: a.dir === 'R' ? 'L' as const : 'R' as const } : {}), ...(a.preset ? { preset: { ...a.preset, id: mirrorPresetId(a.preset.id) } } : {}) })),
    })),
  }
}

/** Move a player and drag its drawn actions along with it (routes stay attached). */
export function movePlayer(pl: PlayPlayer, to: Vec): PlayPlayer {
  const d = sub(to, pl.at)
  if (Math.abs(d.x) < EPS && Math.abs(d.y) < EPS) return pl
  return {
    ...pl,
    at: to,
    actions: pl.actions.map((a) => (a.kind === 'man' ? a : { ...a, path: a.path.map((q) => tidyVec(add(q, d))) })),
  }
}

// ---------------------------------------------------------------- path math

export type PathStyle = 'sharp' | 'curve'
export interface Cubic { p0: Vec; c1: Vec; c2: Vec; p1: Vec }

/** Uniform Catmull-Rom through all points, expressed as cubic Beziers. */
export function catmullRom(points: Vec[]): Cubic[] {
  const out: Cubic[] = []
  for (let i = 0; i < points.length - 1; i++) {
    const p0 = points[i - 1] ?? points[i]
    const p1 = points[i]
    const p2 = points[i + 1]
    const p3 = points[i + 2] ?? p2
    out.push({
      p0: p1,
      c1: { x: p1.x + (p2.x - p0.x) / 6, y: p1.y + (p2.y - p0.y) / 6 },
      c2: { x: p2.x - (p3.x - p1.x) / 6, y: p2.y - (p3.y - p1.y) / 6 },
      p1: p2,
    })
  }
  return out
}

export function cubicAt(c: Cubic, t: number): Vec {
  const u = 1 - t
  const a = u * u * u, b = 3 * u * u * t, d = 3 * u * t * t, e = t * t * t
  return { x: a * c.p0.x + b * c.c1.x + d * c.c2.x + e * c.p1.x, y: a * c.p0.y + b * c.c1.y + d * c.c2.y + e * c.p1.y }
}

/** Turn a start point + action path into a polyline (curves sampled). */
export function samplePath(points: Vec[], style: PathStyle = 'sharp', steps = 16): Vec[] {
  if (style !== 'curve' || points.length < 3) return points.slice()
  const out: Vec[] = [points[0]]
  for (const c of catmullRom(points)) for (let i = 1; i <= steps; i++) out.push(cubicAt(c, i / steps))
  return out
}

export function polylineLength(pts: Vec[]): number {
  let L = 0
  for (let i = 1; i < pts.length; i++) L += dist(pts[i - 1], pts[i])
  return L
}

/** Point and heading (radians, field space) at arc-length `s` along a polyline. */
export function pointAtLength(pts: Vec[], s: number): { p: Vec; angle: number } {
  if (pts.length === 0) return { p: { x: 0, y: 0 }, angle: Math.PI / 2 }
  if (pts.length === 1) return { p: pts[0], angle: Math.PI / 2 }
  let rem = Math.max(0, s)
  for (let i = 1; i < pts.length; i++) {
    const a = pts[i - 1], b = pts[i]
    const L = dist(a, b)
    if (rem <= L || i === pts.length - 1) {
      const t = L < EPS ? 1 : Math.min(1, rem / L)
      return { p: lerp(a, b, t), angle: Math.atan2(b.y - a.y, b.x - a.x) }
    }
    rem -= L
  }
  return { p: pts[pts.length - 1], angle: 0 }
}

/** Heading of the final non-degenerate segment, for arrowheads and T-bars. */
export function endAngle(pts: Vec[]): number {
  for (let i = pts.length - 1; i > 0; i--) {
    const a = pts[i - 1], b = pts[i]
    if (dist(a, b) > 1e-6) return Math.atan2(b.y - a.y, b.x - a.x)
  }
  return Math.PI / 2
}

/** Ramer–Douglas–Peucker: turn a freehand stroke into a few clean cut points. */
export function simplify(pts: Vec[], tol: number): Vec[] {
  if (pts.length <= 2) return pts.slice()
  const a = pts[0], b = pts[pts.length - 1]
  let idx = -1, maxD = -1
  for (let i = 1; i < pts.length - 1; i++) {
    const d = segDistance(pts[i], a, b)
    if (d > maxD) { maxD = d; idx = i }
  }
  if (maxD <= tol) return [a, b]
  const left = simplify(pts.slice(0, idx + 1), tol)
  const right = simplify(pts.slice(idx), tol)
  return [...left.slice(0, -1), ...right]
}

/** Distance from p to segment ab. */
export function segDistance(p: Vec, a: Vec, b: Vec): number {
  const dx = b.x - a.x, dy = b.y - a.y
  const L2 = dx * dx + dy * dy
  if (L2 < EPS) return dist(p, a)
  const t = clamp(((p.x - a.x) * dx + (p.y - a.y) * dy) / L2, 0, 1)
  return dist(p, { x: a.x + t * dx, y: a.y + t * dy })
}

export function polylineDistance(p: Vec, pts: Vec[]): number {
  if (pts.length === 1) return dist(p, pts[0])
  let d = Infinity
  for (let i = 1; i < pts.length; i++) d = Math.min(d, segDistance(p, pts[i - 1], pts[i]))
  return d
}

/** Zig-zag for pre-snap motion: alternating offsets along the path, straight tail. */
export function zigzag(pts: Vec[], amp = 0.4, wave = 1.1, tail = 0.9): Vec[] {
  const L = polylineLength(pts)
  if (L < wave + tail) return pts.slice()
  const out: Vec[] = [pts[0]]
  const half = wave / 2
  let k = 1
  for (let s = half / 2; s < L - tail; s += half, k++) {
    const { p, angle } = pointAtLength(pts, s)
    const side = k % 2 ? 1 : -1
    out.push({ x: p.x - Math.sin(angle) * amp * side, y: p.y + Math.cos(angle) * amp * side })
  }
  out.push(pointAtLength(pts, L - tail * 0.4).p)
  out.push(pts[pts.length - 1])
  return out
}

/** Triangle (tip, left, right) for an arrowhead ending at `tip`. */
export function arrowHead(tip: Vec, angle: number, size = 0.85, spread = 0.42): [Vec, Vec, Vec] {
  const back = (a: number) => ({ x: tip.x - Math.cos(a) * size, y: tip.y - Math.sin(a) * size })
  return [tip, back(angle + spread), back(angle - spread)]
}

/** Endpoints of a perpendicular T-bar (block symbol) centered at `end`. */
export function tBar(end: Vec, angle: number, half = 0.75): [Vec, Vec] {
  const nx = -Math.sin(angle) * half, ny = Math.cos(angle) * half
  return [{ x: end.x + nx, y: end.y + ny }, { x: end.x - nx, y: end.y - ny }]
}

// ---------------------------------------------------------------- SVG strings (screen space)

const f = (v: number) => {
  const r = Math.round(v * 100) / 100
  return Object.is(r, -0) ? '0' : String(r)
}
/** Field -> SVG: y flips so downfield is up on screen. */
export const sx = (p: Vec) => `${f(p.x)} ${f(-p.y)}`

export function polylineD(pts: Vec[]): string {
  if (!pts.length) return ''
  return `M${sx(pts[0])}` + pts.slice(1).map((p) => `L${sx(p)}`).join('')
}

export function pathD(points: Vec[], style: PathStyle = 'sharp'): string {
  if (style !== 'curve' || points.length < 3) return polylineD(points)
  const cs = catmullRom(points)
  return `M${sx(points[0])}` + cs.map((c) => `C${sx(c.c1)} ${sx(c.c2)} ${sx(c.p1)}`).join('')
}

export function polygonPoints(pts: Vec[]): string {
  return pts.map((p) => `${f(p.x)},${f(-p.y)}`).join(' ')
}

// ---------------------------------------------------------------- action chains

/** Full point list for each action, starting where the previous action ended. */
export function actionChains(pl: PlayPlayer): { action: Action; index: number; points: Vec[] }[] {
  let cur = pl.at
  return pl.actions.map((action, index) => {
    const points = [cur, ...action.path]
    if (action.kind !== 'man' && action.path.length) cur = action.path[action.path.length - 1]
    return { action, index, points }
  })
}

export interface Box { x0: number; x1: number; y0: number; y1: number }

/** Bounding box (field yards) of every player and path, padded. */
export function playBounds(play: Pick<Play, 'players'>, pad = 2.5): Box {
  let x0 = Infinity, x1 = -Infinity, y0 = Infinity, y1 = -Infinity
  const eat = (p: Vec) => { x0 = Math.min(x0, p.x); x1 = Math.max(x1, p.x); y0 = Math.min(y0, p.y); y1 = Math.max(y1, p.y) }
  eat({ x: 0, y: 0 })
  for (const pl of play.players) {
    eat(pl.at)
    for (const a of pl.actions) for (const q of a.path) eat(q)
    for (const a of pl.actions) if (a.kind === 'zone' && a.path.length) {
      const c = a.path[a.path.length - 1]
      eat({ x: c.x - ZONE_R.x, y: c.y - ZONE_R.y }); eat({ x: c.x + ZONE_R.x, y: c.y + ZONE_R.y })
    }
  }
  return { x0: x0 - pad, x1: x1 + pad, y0: y0 - pad, y1: y1 + pad }
}

/** Expand a box to an aspect ratio (w/h), keeping its center; clamp to min size. */
export function fitAspect(b: Box, aspect: number, minW = 20): Box {
  let w = Math.max(b.x1 - b.x0, minW), h = b.y1 - b.y0
  if (w / h < aspect) w = h * aspect
  else h = w / aspect
  const cx = (b.x0 + b.x1) / 2, cy = (b.y0 + b.y1) / 2
  return { x0: cx - w / 2, x1: cx + w / 2, y0: cy - h / 2, y1: cy + h / 2 }
}

/** SVG viewBox for a field-space box (y flipped). */
export function viewBoxOf(b: Box): string {
  return `${f(b.x0)} ${f(-b.y1)} ${f(b.x1 - b.x0)} ${f(b.y1 - b.y0)}`
}

export const ZONE_R = { x: 3.2, y: 2 }

export function defaultZoneLabel(c: Vec): string {
  if (c.y >= 14) return Math.abs(c.x) < 5 ? 'deep middle' : 'deep 1/3'
  if (c.y >= 9) return Math.abs(c.x) < 6 ? 'hook' : 'curl'
  return Math.abs(c.x) > 10 ? 'flat' : Math.abs(c.x) > 5 ? 'curl/flat' : 'hook'
}
