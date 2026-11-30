/**
 * Turns a static play into motion over time for the 2D "Animate" preview (and
 * any other consumer that wants positions at time t). t = 0 is the snap;
 * pre-snap motion runs at negative times and ends at the snap by default.
 */
import { defaultSpeed, type Play, type PlayPlayer, type Vec } from './model'
import { actionChains, dist, lerp, pointAtLength, polylineLength, samplePath } from './geometry'

export interface Segment {
  start: number
  end: number
  poly: Vec[]
  length: number
  speed: number
  kind: string
  /** man coverage follows this player id instead of a fixed path */
  follow?: string
}

/** Linemen block slower than they run; drops and zones use full speed. */
function speedFor(pl: PlayPlayer, kind: string, explicit?: number) {
  if (explicit && explicit > 0) return explicit
  const s = defaultSpeed(pl.pos)
  return kind === 'block' ? s * 0.6 : kind === 'pass' ? s * 0.7 : s
}

export function playerSegments(pl: PlayPlayer): Segment[] {
  const segs: Segment[] = []
  let clock = 0
  for (const { action, points } of actionChains(pl)) {
    const speed = speedFor(pl, action.kind, action.speed)
    if (action.kind === 'man') {
      const start = action.t0 ?? clock
      segs.push({ start, end: start + 4, poly: points.slice(0, 1), length: 0, speed, kind: 'man', follow: action.target })
      continue
    }
    const poly = samplePath(points, action.style ?? 'sharp')
    const length = polylineLength(poly)
    const dur = length / speed
    let start: number
    if (action.kind === 'motion') start = action.t0 ?? -dur
    else start = action.t0 ?? Math.max(clock, 0)
    segs.push({ start, end: start + dur, poly, length, speed, kind: action.kind })
    clock = Math.max(clock, start + dur)
  }
  return segs
}

export interface PlayTimeline {
  start: number
  end: number
  segments: Record<string, Segment[]>
}

export function buildTimeline(play: Pick<Play, 'players'>): PlayTimeline {
  const segments: Record<string, Segment[]> = {}
  let start = 0, end = 0
  for (const pl of play.players) {
    const segs = playerSegments(pl)
    segments[pl.id] = segs
    for (const s of segs) {
      if (s.kind !== 'man') end = Math.max(end, s.end)
      start = Math.min(start, s.start)
    }
  }
  return { start: Math.min(start, 0) - 0.4, end: Math.max(end, 2.5) + 0.6, segments }
}

/** Static path position of a player at time t (man coverage resolved separately). */
function staticPos(pl: PlayPlayer, segs: Segment[], t: number): Vec {
  let cur = pl.at
  for (const s of segs) {
    if (s.kind === 'man') continue
    if (t < s.start) return cur
    if (t <= s.end) return pointAtLength(s.poly, (t - s.start) * s.speed).p
    cur = s.poly[s.poly.length - 1]
  }
  return cur
}

export function positionsAt(play: Pick<Play, 'players'>, tl: PlayTimeline, t: number): Record<string, Vec> {
  const out: Record<string, Vec> = {}
  for (const pl of play.players) out[pl.id] = staticPos(pl, tl.segments[pl.id] ?? [], t)
  // Man coverage: close on the receiver, then trail 1 yd on the upfield shoulder.
  for (const pl of play.players) {
    const man = (tl.segments[pl.id] ?? []).find((s) => s.kind === 'man' && s.follow)
    if (!man || t < man.start) continue
    const target = out[man.follow!]
    if (!target) continue
    const home = staticPos(pl, tl.segments[pl.id], man.start)
    const trail = { x: target.x, y: target.y + 1 }
    const k = Math.min(1, (t - man.start) / 1.2)
    out[pl.id] = lerp(home, trail, k * k * (3 - 2 * k))
  }
  return out
}

const TRAVEL: Record<string, number> = { snap: 0.25, handoff: 0.2, pitch: 0.45 }

/**
 * Where the football is at time t. Before the first event it rests at the
 * snapper (or the spot). Transfers fly linearly; passes take dist/22 seconds
 * and arc (returned `h` = height 0..1 for drawing a shadow/scale).
 */
export function ballAt(play: Pick<Play, 'players' | 'ballPath'>, pos: Record<string, Vec>, t: number): { p: Vec; h: number } {
  const events = [...(play.ballPath ?? [])].sort((a, b) => a.t - b.t)
  if (!events.length) return { p: pos.C ?? { x: 0, y: 0 }, h: 0 }
  let holder = events[0].from
  for (const e of events) {
    const from = pos[e.from] ?? pos[holder]
    const to = pos[e.to]
    if (!from || !to) continue
    const travel = e.kind === 'pass' ? Math.max(0.35, dist(from, to) / 22) : TRAVEL[e.kind] ?? 0.2
    if (t < e.t) return { p: pos[holder] ?? from, h: 0 }
    if (t < e.t + travel) {
      const k = (t - e.t) / travel
      return { p: lerp(from, to, k), h: e.kind === 'pass' ? Math.sin(Math.PI * k) : 0 }
    }
    holder = e.to
  }
  return { p: pos[holder] ?? { x: 0, y: 0 }, h: 0 }
}
