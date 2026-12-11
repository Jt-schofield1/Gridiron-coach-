/**
 * Test helpers: film-like synthetic tracks (used by the route / rebuild tests and the accuracy report).
 * Not imported by the app.
 */
import type { Vec } from '../../playbook/model'
import { pointAtLength, polylineLength, samplePath } from '../../playbook/geometry'
import type { Sample } from './routes'
import { DEFENSE_FRONTS } from '../../playbook/formations'
import type { Play } from '../../playbook/model'
import { buildTimeline, positionsAt } from '../../playbook/timeline'
import { fromPlayCoords } from './homography'
import type { FieldTrack } from './reconstruct'
import type { FieldPoint } from './types'

/** Seeded uniform (-0.5, 0.5). */
export function rng(seed: number) {
  let s = seed >>> 0
  return () => ((s = (s * 1664525 + 1013904223) >>> 0) / 2 ** 32 - 0.5)
}
export function gauss(r: () => number) {
  return () => {
    const u = r() + 0.5 || 1e-9
    const v = r() + 0.5
    return Math.sqrt(-2 * Math.log(u)) * Math.cos(2 * Math.PI * v)
  }
}

/**
 * Track a route the way the film pipeline sees it: a real receiver rounds his cuts, runs at his own
 * speed (with a slower first step), and the tracker samples him at `fps` with Gaussian jitter.
 */
export function trackRoute(at: Vec, path: Vec[], o: { r: () => number; fps?: number; sigma?: number; speed?: number; round?: boolean; secs?: number; open?: boolean }): Sample[] {
  const g = gauss(o.r)
  const fps = o.fps ?? 5
  const sigma = o.sigma ?? 0.7
  const poly0 = [at, ...path]
  const poly = o.round && poly0.length >= 3 ? samplePath(poly0, 'curve') : poly0.slice()
  // Open-ended routes (go, slant, drag...) keep going in the direction of the last leg.
  if (o.open && poly.length >= 2) {
    const b = poly[poly.length - 1], c = poly[poly.length - 2]
    const l = Math.hypot(b.x - c.x, b.y - c.y) || 1
    poly.push({ x: b.x + ((b.x - c.x) / l) * 20, y: b.y + ((b.y - c.y) / l) * 20 })
  }
  const L = polylineLength(poly)
  const v = o.speed ?? 7
  const out: Sample[] = []
  const secs = o.secs ?? 3.4
  for (let k = 1; k <= secs * fps; k++) {
    const t = k / fps
    // accelerate over the first 0.6 s
    const s = t < 0.6 ? (v * t * t) / 1.2 : v * (t - 0.3)
    const q = s >= L ? (() => { // a route that stops: the receiver settles where it ends
      const e = poly[poly.length - 1]
      return e
    })() : pointAtLength(poly, s).p
    out.push({ dt: t, p: { x: q.x + g() * sigma, y: q.y + g() * sigma } })
  }
  return out
}


// ---------------------------------------------------------------- whole plays


export interface FilmNoise {
  /** per-sample jitter, yd (Gaussian sigma) */
  sigma: number
  fps: number
  /** field-map error: rigid offset (yd) and scale error (fraction) applied to the whole play */
  bias: number
  scale: number
  /** expected track breaks per player per second (ID switches / misses) */
  breaks: number
  /** chance that a player is never detected at all */
  missing: number
  /** player speed varies +- this fraction */
  speedVar: number
}

export const FILM_NOISE: FilmNoise = { sigma: 0.7, fps: 5, bias: 0.8, scale: 0.03, breaks: 0.25, missing: 0.04, speedVar: 0.12 }

/**
 * Field-coordinate tracks of a play as the film pipeline would see it: a playbook play (truth),
 * a defensive front that reacts simply (rush / drop), sampled with noise, a field-map error, broken
 * tracks and the odd missed player. Routes keep going after their last drawn point, like real ones.
 */
export function simulatePlay(play: Pick<Play, 'players'>, o: { seed: number; noise?: Partial<FilmNoise>; front?: string; ball?: FieldPoint; attack?: 1 | -1; offenseTeam?: 'A' | 'B'; snap?: number; secs?: number }): FieldTrack[] {
  const n = { ...FILM_NOISE, ...o.noise }
  const r = rng(o.seed)
  const g = gauss(r)
  const ball = o.ball ?? { x: 0, y: 35 }
  const attack = o.attack ?? 1
  const snap = o.snap ?? 10
  const secs = o.secs ?? 4
  const offTeam = o.offenseTeam ?? 'A'
  const front = DEFENSE_FRONTS[o.front ?? Object.keys(DEFENSE_FRONTS)[0]]()
  const players = play.players.filter((p) => p.team === 'O')
  // per-player speed factor: replay the timeline at a stretched clock
  const tl = buildTimeline({ players })
  const bias = { x: r() * 2 * n.bias, y: r() * 2 * n.bias }
  const scale = 1 + r() * 2 * n.scale
  const tracks: FieldTrack[] = []
  let nextId = 1
  const emit = (team: 'A' | 'B', at: (t: number) => Vec) => {
    if (r() + 0.5 < n.missing) return
    let id = nextId++
    let pts: FieldTrack['pts'] = []
    let gapUntil = -Infinity
    for (let k = Math.round(-1.2 * n.fps); k <= secs * n.fps; k++) {
      const dt = k / n.fps
      if (dt < gapUntil) continue
      if (pts.length > 2 && r() + 0.5 < n.breaks / n.fps) {
        tracks.push({ id, team, pts })
        id = nextId++
        pts = []
        gapUntil = dt + 0.2 + (r() + 0.5) * 0.8
        continue
      }
      const v = at(dt)
      const w = { x: v.x * scale + bias.x + g() * n.sigma, y: v.y * scale + bias.y + g() * n.sigma }
      pts.push({ t: snap + dt, p: fromPlayCoords(w, ball, attack) })
    }
    if (pts.length) tracks.push({ id, team, pts })
  }
  for (const pl of players) {
    const f = 1 + r() * 2 * n.speedVar
    const segs = tl.segments[pl.id] ?? []
    const lastRoute = segs.filter((s) => s.kind === 'route').at(-1)
    emit(offTeam, (dt) => {
      if (dt <= 0) return positionsAt({ players: [pl] }, tl, dt)[pl.id] ?? pl.at
      const t = dt * f
      const p = positionsAt({ players: [pl] }, tl, t)[pl.id] ?? pl.at
      // keep running the last leg of an open route after its drawn end
      if (lastRoute && t > lastRoute.end && lastRoute.poly.length >= 2 && !/hitch|curl|stick|sit|comeback/.test(JSON.stringify(pl.actions.at(-1)?.preset ?? ''))) {
        const b = lastRoute.poly[lastRoute.poly.length - 1], c = lastRoute.poly[lastRoute.poly.length - 2]
        const l = Math.hypot(b.x - c.x, b.y - c.y) || 1
        const back = (b.y - c.y) / l < -0.3 // a route that came back toward the line stops there
        if (!back && l > 0.9) return { x: b.x + ((b.x - c.x) / l) * lastRoute.speed * 0.8 * (t - lastRoute.end), y: b.y + ((b.y - c.y) / l) * lastRoute.speed * 0.8 * (t - lastRoute.end) }
      }
      return p
    })
  }
  const defTeam = offTeam === 'A' ? 'B' : 'A'
  for (const d of front) {
    const dl = /^(D|N|E)/.test(d.pos) || d.pos === 'NT' || d.pos === 'DT' || d.pos === 'DE'
    emit(defTeam, (dt) => (dt <= 0 ? d.at : dl ? { x: d.at.x * (1 - 0.1 * Math.min(dt, 2)), y: d.at.y - Math.min(dt, 2) * 1.2 } : { x: d.at.x, y: d.at.y + Math.min(dt, 3) * 2 }))
  }
  tracks.push({ id: 999, team: 'REF', pts: [{ t: snap, p: fromPlayCoords({ x: 2, y: 7 }, ball, attack) }] })
  return tracks
}
