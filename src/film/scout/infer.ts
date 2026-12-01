/**
 * Pre-snap reads from tracking: personnel, strength, backfield set and motion.
 * Input is the reconstructed offense in play coordinates (model.ts: ball at
 * 0,0, offense backfield is negative y, x from the offense's view).
 *
 * These are geometric heuristics, not a trained model. Confidence numbers
 * express how clear-cut the geometry was (how far each player sat from a
 * classification boundary, how many players were seen); they are NOT measured
 * accuracy. Everything here is shown as a suggestion the coach confirms.
 */
import type { Vec } from '../../playbook/model'
import { isPersonnel, type Backfield, type MotionKind, type Personnel, type Side } from './vocab'

export type Role = 'OL' | 'QB' | 'B' | 'TE' | 'WR'

export interface Alignment {
  roles: Role[]
  personnel?: { code: Personnel; confidence: number; detail: string }
  strength?: { side: Side; confidence: number }
  backfield?: { set: Backfield; confidence: number }
}

const r2 = (v: number) => Math.round(v * 100) / 100

// Boundaries, in yards (play coords). A player within AMBIG of one is "on the fence".
const LINE_Y = -1.5 // on the line of scrimmage if y > LINE_Y (OL)
const BACK_Y = -2.5 // in the backfield if y <= BACK_Y
const BOX_X = 5.5 // inside the tackle box laterally
const TE_X_MIN = 5
const TE_X_MAX = 9.5
const TE_Y = -2.2
const AMBIG = 0.6

/** Label each offensive player by role from where he stands at the snap. */
export function classifyOffense(off: Vec[]): { roles: Role[]; ambiguous: number; wings: number; qb: number } {
  const roles: Role[] = off.map(() => 'WR')
  let ambiguous = 0
  let wings = 0
  // QB: the shallowest player directly behind the ball.
  let qb = -1
  off.forEach((p, i) => {
    if (Math.abs(p.x) < 1.5 && p.y < -0.9 && (qb < 0 || p.y > off[qb].y)) qb = i
  })
  if (qb >= 0) roles[qb] = 'QB'
  // OL: the five on-the-line players nearest the ball.
  const line = off.map((p, i) => ({ p, i })).filter(({ p, i }) => i !== qb && p.y > LINE_Y).sort((a, b) => Math.abs(a.p.x) - Math.abs(b.p.x))
  for (const { i } of line.slice(0, 5)) roles[i] = 'OL'
  off.forEach((p, i) => {
    if (roles[i] !== 'WR') return
    const ax = Math.abs(p.x)
    if (p.y <= BACK_Y && ax <= BOX_X) {
      roles[i] = 'B'
      if (BACK_Y - p.y < AMBIG || BOX_X - ax < AMBIG) ambiguous++
    } else if (ax >= TE_X_MIN && ax <= TE_X_MAX && p.y >= TE_Y) {
      roles[i] = 'TE'
      if (p.y < -1.3) wings++ // a wing, not a true in-line end
      if (ax - TE_X_MIN < AMBIG || TE_X_MAX - ax < AMBIG || p.y - TE_Y < AMBIG) ambiguous++
    } else {
      // Receivers sitting just outside a boundary are ambiguous too.
      if ((Math.abs(ax - TE_X_MAX) < AMBIG && p.y >= TE_Y) || (Math.abs(p.y - BACK_Y) < AMBIG && ax <= BOX_X)) ambiguous++
    }
  })
  return { roles, ambiguous, wings, qb }
}

/**
 * `center`: where the center stands, if known. The reconstruction's ball spot
 * can be a lineman off when the tight end is on the line; re-centring on the
 * center keeps sides and boxes honest.
 */
export function inferAlignment(spots: Vec[], center?: Vec): Alignment {
  const off = center ? spots.map((p) => ({ x: p.x - center.x, y: p.y })) : spots
  const { roles, ambiguous, wings, qb } = classifyOffense(off)
  const out: Alignment = { roles }
  const n = off.length
  const backs = off.filter((_, i) => roles[i] === 'B')
  const tes = roles.filter((r) => r === 'TE').length
  const wrs = roles.filter((r) => r === 'WR').length

  // Personnel: needs most of the offense in view.
  if (n >= 9) {
    const code = `${Math.min(backs.length, 9)}${Math.min(tes, 9)}`
    if (isPersonnel(code)) {
      let c = n === 11 ? 0.8 : n === 10 ? 0.5 : 0.3
      c *= Math.pow(0.65, ambiguous) * Math.pow(0.7, wings)
      if (qb < 0) c *= 0.6
      const bits = [`${backs.length} ${backs.length === 1 ? 'back' : 'backs'}`, `${tes} ${tes === 1 ? 'tight end' : 'tight ends'}`, `${wrs} ${wrs === 1 ? 'receiver' : 'receivers'}`]
      let detail = `counted ${bits.join(', ')}`
      if (n !== 11) detail += ` from ${n} players seen`
      if (wings) detail += `; ${wings === 1 ? 'a wing was' : 'wings were'} counted as tight end`
      out.personnel = { code, confidence: r2(c), detail }
    }
  }

  // Strength: the side with more eligible receivers; ties go to the tight-end side.
  const elig = off.filter((_, i) => roles[i] === 'TE' || roles[i] === 'WR')
  const left = elig.filter((p) => p.x < -0.5).length
  const right = elig.filter((p) => p.x > 0.5).length
  if (elig.length >= 2) {
    if (left !== right) {
      out.strength = { side: right > left ? 'R' : 'L', confidence: r2(Math.min(0.85, 0.55 + 0.15 * Math.min(2, Math.abs(right - left))) * (n === 11 ? 1 : 0.7)) }
    } else {
      const teL = off.filter((p, i) => roles[i] === 'TE' && p.x < 0).length
      const teR = off.filter((p, i) => roles[i] === 'TE' && p.x > 0).length
      if (teL !== teR) out.strength = { side: teR > teL ? 'R' : 'L', confidence: r2(0.5 * (n === 11 ? 1 : 0.7)) }
    }
  }

  // Backfield set.
  const base = (qb >= 0 ? 0.7 : 0.35) * (n >= 10 ? 1 : 0.7) * Math.pow(0.8, ambiguous)
  const q = qb >= 0 ? off[qb] : { x: 0, y: -3 }
  const side = (x: number): Side => (x < 0 ? 'L' : 'R')
  let set: Backfield | undefined
  let conf = base
  if (backs.length === 0) set = 'empty'
  else if (-q.y < 2.5) {
    // under center
    if (backs.length === 1) set = 'under'
    else if (backs.length === 2) {
      const centred = backs.filter((b) => Math.abs(b.x) < 1.2)
      if (centred.length === 2) set = 'i'
      else if (centred.length === 1) set = side(backs.find((b) => Math.abs(b.x) >= 1.2)!.x) === 'L' ? 'offset-l' : 'offset-r'
      else if (Math.sign(backs[0].x) !== Math.sign(backs[1].x)) set = 'split'
      else conf *= 0.5
    }
  } else if (backs.length === 1) {
    const b = backs[0]
    if (Math.abs(b.x) < 1.2 && b.y < q.y - 0.8) set = 'pistol'
    else set = side(b.x) === 'L' ? 'gun-l' : 'gun-r'
    if (Math.abs(Math.abs(b.x) - 1.2) < AMBIG / 2) conf *= 0.6
  } else if (backs.length === 2) {
    set = 'split'
    conf *= 0.7
  }
  if (set) out.backfield = { set, confidence: r2(conf) }
  return out
}

// ---------------------------------------------------------------- motion

export interface PathSample { t: number; p: Vec }

export interface MotionRead {
  kind: MotionKind
  to?: Side
  confidence: number
  detail: string
}

const at = (path: PathSample[], t: number): Vec | null => {
  if (!path.length || t < path[0].t - 0.3 || t > path[path.length - 1].t + 0.3) return null
  let best = path[0]
  for (const s of path) if (Math.abs(s.t - t) < Math.abs(best.t - t)) best = s
  return best.p
}

/**
 * Pre-snap motion from offensive player paths (play coords, any time range).
 * Needs at least `minWindow` seconds of tracking before the snap; otherwise it
 * declines to guess rather than calling "no motion".
 */
export function inferMotion(paths: PathSample[][], snapTime: number, o: { window?: number; minWindow?: number } = {}): MotionRead | null {
  const win = o.window ?? 4
  const minWindow = o.minWindow ?? 1.5
  const t0 = snapTime - win
  let seen = 0
  let earliest = Infinity
  const movers: { travel: number; net: number; vx: number; start: Vec; end: Vec; extX: number; minY: number; crossed: boolean }[] = []
  for (const path of paths) {
    const pre = path.filter((s) => s.t >= t0 - 1e-6 && s.t <= snapTime + 0.05)
    if (pre.length < 3) continue
    seen++
    earliest = Math.min(earliest, pre[0].t)
    const start = pre[0].p
    const end = at(pre, snapTime) ?? pre[pre.length - 1].p
    let travel = 0
    let extX = start.x
    let minY = start.y
    for (const s of pre) {
      if (Math.abs(s.p.x - start.x) > travel) {
        travel = Math.abs(s.p.x - start.x)
        extX = s.p.x
      }
      minY = Math.min(minY, s.p.y)
    }
    if (travel < 2.5) continue
    const before = at(pre, snapTime - 0.5)
    const vx = before ? (end.x - before.x) / 0.5 : 0
    movers.push({ travel, net: end.x - start.x, vx, start, end, extX, minY, crossed: Math.sign(start.x) !== Math.sign(end.x) && Math.abs(start.x) > 1 && Math.abs(end.x) > 1 })
  }
  if (seen < Math.max(3, paths.length * 0.6) || snapTime - earliest < minWindow) return null
  const coverage = Math.min(1, seen / Math.max(paths.length, 1))
  const side = (v: number): Side => (v < 0 ? 'L' : 'R')
  if (!movers.length) {
    return { kind: 'none', confidence: r2(0.35 + 0.35 * coverage), detail: `no player moved more than 2.5 yd in the ${Math.round(snapTime - earliest)} s before the snap` }
  }
  movers.sort((a, b) => b.travel - a.travel)
  const m = movers[0]
  const moving = Math.abs(m.vx) > 3
  const settled = movers.filter((x) => Math.abs(x.vx) <= 1.5)
  const yd = `${Math.round(m.travel)} yd`
  if (movers.length >= 2 && settled.length === movers.length) {
    return { kind: 'shift', confidence: r2(0.5 * coverage), detail: `${movers.length} players reset before the snap` }
  }
  if (moving) {
    const to = side(m.vx)
    if (m.end.y < BACK_Y && m.minY < m.start.y - 1.5) {
      return { kind: 'orbit', to, confidence: r2(0.5 * coverage), detail: `a player looped ${yd} behind the quarterback, still moving at the snap` }
    }
    return { kind: 'jet', to, confidence: r2((Math.abs(m.vx) > 5 ? 0.65 : 0.5) * coverage), detail: `a player ran ${yd} across, still moving at ${Math.round(Math.abs(m.vx))} yd/s at the snap` }
  }
  if (Math.abs(m.net) < 1.5) {
    return { kind: 'return', to: side(m.end.x - m.extX), confidence: r2(0.45 * coverage), detail: `a player went ${yd} and came back before the snap` }
  }
  if (m.crossed) {
    return { kind: 'across', to: side(m.net), confidence: r2(0.55 * coverage), detail: `a player moved ${yd} across the formation and set` }
  }
  return { kind: 'shift', to: side(m.net), confidence: r2(0.35 * coverage), detail: `a player moved ${yd} and reset without crossing the ball` }
}
