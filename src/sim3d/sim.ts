/**
 * Pure, deterministic, fixed-step football play simulation.
 *
 * Input: an offensive Play and a defensive Play (from src/playbook/model.ts).
 * Output: a baked timeline (positions, headings, stride phase and state flags for every
 * player, plus the ball) sampled at a fixed 60 Hz, and a list of events (snap, handoff,
 * pass, catch, tackle ...). The 3D view only plays back / scrubs this timeline, so the same
 * input always gives the same replay. No Math.random, no wall-clock time.
 *
 * Coordinates are the play model's: yards relative to the ball at the snap,
 * x lateral (+ = offense's right), y downfield for the offense.
 */
import type { Action, Play, PlayPlayer, Vec } from '../playbook/model'
import { FIELD, defaultSpeed } from '../playbook/model'
import { starterPlays } from '../playbook/formations'
import { buildPoly, cornerSpeedCap, sampleAt, tangentAt, wrapAngle, type Poly } from './path'

export const DT = 1 / 60
export const HALF_W = FIELD.width / 2
export const TACKLE_RADIUS = 1.25
/** yd/s^2 (9.81 m/s^2) */
export const GRAVITY = 10.73
/** floats per player per frame */
export const STRIDE = 6
/** floats per ball frame: x, y, z, holder index (-1 none), spin */
export const BALL_STRIDE = 5
export const FLAG = { engaged: 1, down: 2, carrier: 4, backpedal: 8, stance: 16, inMotion: 32, passSet: 64, pull: 128 } as const
export const OL_IDS = ['LT', 'LG', 'C', 'RG', 'RT']

export type SimEventKind = 'motion' | 'snap' | 'handoff' | 'pitch' | 'pass' | 'catch' | 'incomplete' | 'engage' | 'shed' | 'tackle' | 'touchdown' | 'out' | 'end'

export interface SimEvent {
  t: number
  kind: SimEventKind
  /** player index (into SimResult.players) */
  a?: number
  b?: number
  at?: Vec
  dir?: Vec
}

export interface SimPlayer {
  /** unique key 'O:QB' / 'D:MLB' (ids may repeat across the two plays) */
  key: string
  id: string
  pos: string
  team: 'O' | 'D'
  number: number
  start: Vec
  actions: Action[]
  note?: string
}

export interface SimResult {
  players: SimPlayer[]
  offense: Play
  defense: Play
  dt: number
  /** time of frame 0 (negative: pre-snap) */
  tStart: number
  tEnd: number
  frameCount: number
  /** frameCount * players.length * STRIDE: x, y, heading, speed, phase, flags */
  frames: Float32Array
  /** frameCount * BALL_STRIDE */
  ball: Float32Array
  events: SimEvent[]
  tackle?: { t: number; carrier: number; tackler: number; at: Vec; dir: Vec; speed: number }
  /** where the ball ended up (y relative to LOS) */
  result: { kind: 'tackle' | 'touchdown' | 'out' | 'incomplete' | 'time'; yards: number }
  los: number
}

export interface SimOptions {
  /** offense's yard line, measured from its own goal line (default 30) */
  los?: number
  /** hard stop, seconds after the snap (default 9) */
  maxTime?: number
}

// ---------------------------------------------------------------- helpers

/** Deterministic hash of a string into [0, 1). */
export function hash01(s: string): number {
  let h = 2166136261
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i)
    h = Math.imul(h, 16777619)
  }
  h ^= h >>> 13
  h = Math.imul(h, 0x5bd1e995)
  h ^= h >>> 15
  return (h >>> 0) / 4294967296
}

const len = (v: Vec) => Math.hypot(v.x, v.y)
const sub = (a: Vec, b: Vec): Vec => ({ x: a.x - b.x, y: a.y - b.y })
const add = (a: Vec, b: Vec): Vec => ({ x: a.x + b.x, y: a.y + b.y })
const mul = (a: Vec, k: number): Vec => ({ x: a.x * k, y: a.y * k })
const norm = (a: Vec): Vec => {
  const l = len(a)
  return l < 1e-9 ? { x: 0, y: 0 } : { x: a.x / l, y: a.y / l }
}
const dist = (a: Vec, b: Vec) => Math.hypot(a.x - b.x, a.y - b.y)
const clamp = (v: number, lo: number, hi: number) => Math.max(lo, Math.min(hi, v))

/** Heading convention: 0 = facing +y (downfield for offense), +PI/2 = facing +x. */
export const headingOf = (v: Vec) => Math.atan2(v.x, v.y)

const NUMBERS: Record<string, number[]> = {
  QB: [7, 12, 3], RB: [22, 28, 32], HB: [24, 21], FB: [44, 36], X: [1, 13], Z: [11, 81], H: [5, 83], S: [15, 84], SE: [19, 80], WB: [25, 26],
  Y: [87, 88], TE: [85, 89], LT: [72], LG: [65], C: [55], RG: [64], RT: [76],
  DE: [91, 97, 94], DT: [99, 93, 95], NT: [98], MLB: [54, 52], LB: [50, 51, 53], WLB: [56], SLB: [58], ILB: [45, 47], OLB: [57, 59],
  CB: [24, 2, 21, 23], FS: [29, 31], SS: [33, 20, 27], NB: [6, 8],
}

function assignNumbers(players: { pos: string; team: 'O' | 'D' }[]): number[] {
  const used = { O: new Set<number>(), D: new Set<number>() }
  return players.map((p) => {
    const opts = NUMBERS[p.pos.toUpperCase()] ?? []
    let n = opts.find((x) => !used[p.team].has(x))
    if (n === undefined) { n = 40; while (used[p.team].has(n)) n++ }
    used[p.team].add(n)
    return n
  })
}

/** Decide which play is offense and which is defense, filling in a sensible default opponent. */
export function pairPlays(play: Play, opposing?: Play | null): { offense: Play; defense: Play } {
  const stamp = { id: 'default', createdAt: 0, updatedAt: 0 }
  const defaults = starterPlays('spread', '43')
  if (play.side === 'D') {
    const off = opposing && opposing.side !== 'D' ? opposing : ({ ...defaults[1], ...stamp, id: 'default-o' } as Play)
    return { offense: off, defense: play }
  }
  const def = opposing && opposing.side === 'D' ? opposing : ({ ...defaults[2], ...stamp, id: 'default-d' } as Play)
  return { offense: play, defense: def }
}

// ---------------------------------------------------------------- agents

type Mode = 'stance' | 'path' | 'free' | 'engaged' | 'done'

interface Agent {
  i: number
  key: string
  pl: PlayPlayer
  team: 'O' | 'D'
  top: number
  accel: number
  p: Vec
  v: Vec
  heading: number
  phase: number
  mode: Mode
  queue: Action[]
  act: Action | null
  poly: Poly | null
  s: number
  sp: number
  pathSpeed: number
  backpedal: boolean
  engaged: number
  shedAt: number
  blockCooldown: number
  react: number
  down: boolean
  manTarget: number
  zoneSpot: Vec | null
  isOL: boolean
  motionPre: boolean
  carryOut: Vec | null
  burst: boolean
}

interface BallState {
  mode: 'spot' | 'held' | 'flight' | 'dead'
  holder: number
  target: number
  kind: 'snap' | 'handoff' | 'pitch' | 'pass'
  from: Vec
  fromZ: number
  aim: Vec
  homing: boolean
  t0: number
  t1: number
  pos: Vec
  z: number
  spin: number
}

const HAND_Z = 1.15

function actionStart(a: Action, agentTop: number, from: Vec): number {
  if (a.t0 !== undefined) return a.t0
  if (a.kind === 'motion') {
    const poly = buildPoly(from, a.path, a.style)
    const sp = (a.speed ?? agentTop) * 0.75
    return -clamp(poly.length / Math.max(sp, 0.1) + 0.15, 0.6, 4.5)
  }
  return 0
}

/** Index of the defender (if any) currently close enough to tackle the carrier. Pure; exported for tests. */
export function findTackler(
  carrier: { p: Vec },
  defenders: { p: Vec; engaged: boolean; down?: boolean }[],
  radius = TACKLE_RADIUS,
): number {
  let best = -1
  let bestD = radius
  defenders.forEach((d, i) => {
    if (d.engaged || d.down) return
    const dd = dist(d.p, carrier.p)
    if (dd < bestD) { bestD = dd; best = i }
  })
  return best
}

/**
 * Time for a pursuer with speed `s` to intercept a target at relative position r moving at v:
 * smallest T > 0 with |r + vT| = sT. Falls back to a short lead when no intercept exists.
 */
export function interceptTime(r: Vec, v: Vec, s: number, maxT = 1.5): number {
  const a = v.x * v.x + v.y * v.y - s * s
  const b = 2 * (r.x * v.x + r.y * v.y)
  const c = r.x * r.x + r.y * r.y
  let T: number
  if (Math.abs(a) < 1e-6) T = b < 0 ? -c / b : maxT
  else {
    const disc = b * b - 4 * a * c
    if (disc < 0) T = maxT
    else {
      const sq = Math.sqrt(disc)
      const t1 = (-b - sq) / (2 * a), t2 = (-b + sq) / (2 * a)
      const cands = [t1, t2].filter((x) => x > 0)
      T = cands.length ? Math.min(...cands) : maxT
    }
  }
  return clamp(T, 0, maxT)
}

/** Predict where an agent following a path will be after `dt` seconds (ignores acceleration). */
function predict(a: Agent, dt: number): Vec {
  if (a.mode === 'path' && a.poly) {
    const s = a.s + Math.max(a.sp, a.pathSpeed * 0.8) * dt
    if (s <= a.poly.length) return sampleAt(a.poly, s)
    const end = sampleAt(a.poly, a.poly.length)
    // after the path ends, receivers settle / work back a little
    return end
  }
  return add(a.p, mul(a.v, Math.min(dt, 1.2)))
}

// ---------------------------------------------------------------- main

export function simulate(play: Play, opposing?: Play | null, opts: SimOptions = {}): SimResult {
  const { offense, defense } = pairPlays(play, opposing)
  const los = opts.los ?? 30
  const maxTime = opts.maxTime ?? 9
  const goalY = 100 - los

  const raw: PlayPlayer[] = [
    ...offense.players.map((p) => ({ ...p, team: 'O' as const })),
    ...defense.players.map((p) => ({ ...p, team: 'D' as const })),
  ]
  const numbers = assignNumbers(raw)
  const players: SimPlayer[] = raw.map((p, i) => ({
    key: `${p.team}:${p.id}`, id: p.id, pos: p.pos, team: p.team, number: numbers[i], start: { ...p.at }, actions: p.actions, note: p.note,
  }))
  const n = players.length
  const findIdx = (team: 'O' | 'D', id?: string) => (id ? raw.findIndex((p) => p.team === team && p.id === id) : -1)

  const isRunPlay = offense.type === 'run' || (offense.ballPath ?? []).some((b) => b.kind === 'handoff' || b.kind === 'pitch')

  const agents: Agent[] = raw.map((pl, i) => {
    const top = pl.actions.find((a) => a.speed)?.speed ?? defaultSpeed(pl.pos)
    const big = ['LT', 'LG', 'C', 'RG', 'RT', 'T', 'G', 'DT', 'NT', 'DE'].includes(pl.pos.toUpperCase())
    const queue = [...pl.actions]
      .map((a, k) => ({ a, k, t: actionStart(a, top, pl.at) }))
      .sort((x, y) => x.t - y.t || x.k - y.k)
      .map((x) => ({ ...x.a, t0: x.t }))
    const man = queue.find((a) => a.kind === 'man')
    const zone = queue.find((a) => a.kind === 'zone')
    return {
      i, key: players[i].key, pl, team: pl.team, top, accel: big ? 7 : 10,
      p: { ...pl.at }, v: { x: 0, y: 0 }, heading: pl.team === 'O' ? 0 : Math.PI, phase: hash01(pl.id + 'ph'),
      mode: 'stance', queue, act: null, poly: null, s: 0, sp: 0, pathSpeed: top, backpedal: false,
      engaged: -1, shedAt: 0, blockCooldown: 0, react: 0.18 + 0.3 * hash01(players[i].key + 'react'), down: false,
      manTarget: man ? findIdx('O', man.target) : -1,
      zoneSpot: zone && zone.path.length ? { ...zone.path[zone.path.length - 1] } : null,
      isOL: OL_IDS.includes(pl.id.toUpperCase()) || OL_IDS.includes(pl.pos.toUpperCase()),
      motionPre: false, carryOut: null, burst: false,
    }
  })

  // ---- ball schedule
  type BallEv = NonNullable<Play['ballPath']>[number]
  let ballPath: BallEv[] = [...(offense.ballPath ?? [])].sort((a, b) => a.t - b.t)
  const center = findIdx('O', 'C')
  const qb = findIdx('O', 'QB')
  if (!ballPath.length && center >= 0 && qb >= 0) ballPath = [{ from: 'C', to: 'QB', t: 0, kind: 'snap' }]
  if (ballPath.length && ballPath[0].kind !== 'snap' && center >= 0 && qb >= 0) ballPath.unshift({ from: 'C', to: 'QB', t: 0, kind: 'snap' })
  let bpi = 0

  const ball: BallState = {
    mode: 'spot', holder: center, target: -1, kind: 'snap', from: { x: 0, y: 0 }, fromZ: 0.15, aim: { x: 0, y: 0 },
    homing: false, t0: 0, t1: 0, pos: { x: 0, y: 0 }, z: 0.15, spin: 0,
  }

  const firstT = Math.min(0, ...agents.map((a) => a.queue[0]?.t0 ?? 0))
  const tStart = Math.round((Math.min(-1.2, firstT - 0.8)) / DT) * DT
  const maxFrames = Math.ceil((maxTime - tStart + 2.5) / DT) + 1
  const framesBuf = new Float32Array(maxFrames * n * STRIDE)
  const ballBuf = new Float32Array(maxFrames * BALL_STRIDE)
  const events: SimEvent[] = []
  let revealT = Infinity // when the defense knows who has the ball (handoff / catch)
  let whistle = Infinity // play is dead from this time on
  let tail = 1.5
  let tackle: SimResult['tackle']
  let result: SimResult['result'] = { kind: 'time', yards: 0 }

  const holderAgent = () => (ball.mode === 'held' && ball.holder >= 0 ? agents[ball.holder] : null)
  const carrierIdx = (t: number) => {
    const h = holderAgent()
    if (!h || h.team !== 'O' || t <= 0) return -1
    if (h.i === center && ball.mode !== 'held') return -1
    return h.i
  }

  const startAction = (a: Agent, act: Action) => {
    a.act = act
    a.poly = act.path.length ? buildPoly(a.p, act.path, act.style) : null
    a.s = 0
    a.sp = len(a.v)
    let speed = act.speed ?? a.top
    if (act.kind === 'motion') speed *= 0.75
    if (act.kind === 'zone') speed *= 0.88
    if (act.kind === 'block') speed *= 0.8
    if (act.kind === 'pass' || act.kind === 'handoff') speed = Math.min(speed, 6)
    a.pathSpeed = speed
    a.mode = a.poly && a.poly.length > 0.05 ? 'path' : 'free'
    // backpedal: zone drops and pass sets move backwards while facing the line
    const dir = a.poly ? tangentAt(a.poly, 0) : { x: 0, y: 0 }
    a.backpedal = (act.kind === 'zone' && dir.y > 0.3 && a.team === 'D') || (act.kind === 'block' && a.team === 'O' && dir.y < -0.3) ||
      (act.kind === 'pass' && a.team === 'O' && dir.y < -0.5)
    a.motionPre = act.kind === 'motion'
    if (act.kind === 'motion') events.push({ t: act.t0 ?? 0, kind: 'motion', a: a.i })
  }

  /** Steer velocity toward desired with an acceleration limit; returns new velocity. */
  const steer = (a: Agent, desired: Vec, dt: number) => {
    const dv = sub(desired, a.v)
    const l = len(dv)
    const maxDv = a.accel * dt
    a.v = l > maxDv ? add(a.v, mul(dv, maxDv / l)) : desired
    const sp = len(a.v)
    const cap = a.top * (a.burst ? 1.15 : 1)
    if (sp > cap) a.v = mul(a.v, cap / sp)
  }
  const seek = (a: Agent, target: Vec, speed = a.top) => mul(norm(sub(target, a.p)), speed)
  const arrive = (a: Agent, target: Vec, speed = a.top, slow = 2.5) => {
    const d = dist(a.p, target)
    if (d < 0.15) return { x: 0, y: 0 }
    return mul(norm(sub(target, a.p)), Math.min(speed, (speed * d) / slow))
  }
  const pursue = (a: Agent, target: Agent) => {
    const T = interceptTime(sub(target.p, a.p), target.v, a.top)
    const aim = add(target.p, mul(target.v, T))
    // separation from teammates so pursuers fan out into pursuit angles instead of stacking
    let sep = { x: 0, y: 0 }
    for (const o of agents) {
      if (o === a || o.team !== a.team || o.mode === 'engaged') continue
      const dd = dist(o.p, a.p)
      if (dd < 1.6 && dd > 1e-6) sep = add(sep, mul(norm(sub(a.p, o.p)), (1.6 - dd) * 2))
    }
    // closing burst: a pursuer near the ball carrier gets an extra gear for the last few yards
    const close = dist(a.p, target.p) < 4
    a.burst = close
    return mul(norm(add(norm(sub(aim, a.p)), mul(sep, close ? 0 : 0.35))), a.top * (close ? 1.15 : 1))
  }

  const freeDefenderDesire = (a: Agent, t: number): Vec => {
    const car = carrierIdx(t)
    const holder = holderAgent()
    if (ball.mode === 'flight' && ball.kind === 'pass' && t > ball.t0 + a.react) return dist(a.p, ball.aim) > 1.5 ? seek(a, ball.aim) : arrive(a, ball.aim, a.top, 1.5)
    if (car >= 0 && t > revealT + a.react) return pursue(a, agents[car])
    const kind = a.act?.kind
    if (kind === 'blitz' && holder && holder.team === 'O' && t > 0) return pursue(a, holder)
    if (a.manTarget >= 0) {
      const m = agents[a.manTarget]
      // trail technique: stay on the hip, a little deeper (cushion) than the receiver
      return seek(a, add(predict(m, 0.3), { x: 0, y: 0.8 }), Math.min(a.top, len(m.v) + 1.2))
    }
    if (a.zoneSpot) {
      // hold the zone, shading toward the most dangerous receiver in it
      let shade = { x: 0, y: 0 }
      let best = 8
      for (const o of agents) {
        if (o.team !== 'O' || o.isOL || o.i === qb) continue
        const d = dist(o.p, a.zoneSpot)
        if (d < best) { best = d; shade = sub(o.p, a.zoneSpot) }
      }
      const l = len(shade)
      const target = add(a.zoneSpot, l > 4 ? mul(shade, 4 / l) : mul(shade, 0.7))
      return arrive(a, target, a.top * 0.7)
    }
    if (holder && t > 0) {
      // read & flow: shuffle to keep leverage on the ball
      const target = { x: a.pl.at.x * 0.5 + holder.p.x * 0.5, y: Math.max(a.p.y - 0.4, Math.min(a.p.y, a.pl.at.y)) }
      return arrive(a, target, a.top * 0.45)
    }
    return arrive(a, a.p, 0)
  }

  const findBlockTarget = (a: Agent, radius: number): number => {
    let best = -1
    let bestScore = Infinity
    for (const d of agents) {
      if (d.team !== 'D' || d.engaged >= 0 || d.down) continue
      const off = sub(d.p, a.p)
      if (off.y < -1.5) continue
      const dd = len(off)
      if (dd > radius) continue
      const score = dd + Math.abs(off.x) * 0.5
      if (score < bestScore) { bestScore = score; best = d.i }
    }
    return best
  }

  const offenseFree = (a: Agent, t: number): Vec => {
    const car = carrierIdx(t)
    const willThrow = bpi < ballPath.length && ballPath[bpi].from === a.pl.id
    if (car === a.i && willThrow) {
      // passer in the pocket: hold the launch point (small hitch step upfield)
      return arrive(a, { x: a.p.x, y: a.p.y + 0.02 }, 1)
    }
    if (car === a.i) {
      // ball carrier: get upfield, bend away from nearby tacklers, stay in bounds
      let des = { x: 0, y: 1.4 }
      for (const d of agents) {
        if (d.team !== 'D' || d.engaged >= 0) continue
        const off = sub(a.p, d.p)
        const dd = len(off)
        if (dd < 5 && dd > 1e-6 && d.p.y > a.p.y + 0.5) des = add(des, mul(norm({ x: off.x, y: 0 }), ((5 - dd) / 5) * 0.6))
      }
      if (a.p.x > HALF_W - 4) des.x -= (a.p.x - (HALF_W - 4)) * 0.5
      if (a.p.x < -HALF_W + 4) des.x += (-HALF_W + 4 - a.p.x) * 0.5
      return mul(norm(des), a.top)
    }
    if (ball.mode === 'flight' && ball.kind === 'pass' && ball.target === a.i) {
      // catch in stride: run at the spot, then keep running through it
      return dist(a.p, ball.aim) > 1 ? seek(a, ball.aim) : a.v
    }
    if (a.carryOut && a.mode === 'free') return arrive(a, a.carryOut, 5.5, 1.5)
    const kind = a.act?.kind
    if ((kind === 'block' || (a.isOL && !a.act)) && t > 0 && t >= a.blockCooldown) {
      const tgt = findBlockTarget(a, a.isOL ? 4 : 7)
      if (tgt >= 0) return seek(a, agents[tgt].p, a.top * 0.85)
      return arrive(a, a.p, 0)
    }
    if (car >= 0 && kind !== 'pass' && a.i !== qb) {
      // everyone else: escort the ball carrier at a distance
      const c = agents[car]
      return arrive(a, add(c.p, mul(norm(sub(a.p, c.p)), 4)), a.top * 0.6)
    }
    return arrive(a, a.p, 0)
  }

  // ---------------------------------------------------------------- main loop
  let f = 0
  for (; f < maxFrames; f++) {
    const t = tStart + f * DT
    const preSnap = t < 0
    const ended = t >= whistle

    // ---- action scheduling
    if (!ended) for (const a of agents) {
      if (a.down || a.mode === 'engaged') continue
      const next = a.queue[0]
      if (next) {
        const t0 = next.t0 ?? 0
        const ready = next.kind === 'motion' ? t >= t0 : t >= Math.max(0, t0)
        // motion is cut off by the snap; any other path must finish before the next action
        const busy = a.mode === 'path' && !(a.act?.kind === 'motion' && t >= 0)
        if (ready && !busy) { a.queue.shift(); startAction(a, next) }
      }
      if (!preSnap && a.mode === 'stance') a.mode = 'free'
    }

    // ---- ball events
    if (!ended && bpi < ballPath.length && t >= ballPath[bpi].t && ball.mode !== 'flight') {
      const ev = ballPath[bpi++]
      const to = findIdx('O', ev.to)
      const from = ball.holder
      if (to >= 0) {
        ball.mode = 'flight'
        ball.kind = ev.kind
        ball.target = to
        ball.t0 = t
        ball.from = { ...ball.pos }
        ball.fromZ = ball.z
        const tg = agents[to]
        if (ev.kind === 'pass') {
          let aim = predict(tg, 0.5)
          let T = 0.5
          for (let k = 0; k < 4; k++) { T = 0.15 + dist(ball.pos, aim) / 26; aim = predict(tg, T) }
          ball.aim = aim
          ball.t1 = t + T
          ball.homing = false
        } else {
          const d = dist(ball.pos, tg.p)
          const T = ev.kind === 'snap' ? 0.08 + d / 18 : ev.kind === 'handoff' ? 0.22 : 0.12 + d / 12
          ball.aim = predict(tg, T)
          ball.t1 = t + T
          ball.homing = true
        }
        events.push({ t, kind: ev.kind, a: from >= 0 ? from : undefined, b: to, at: { ...ball.pos } })
        if ((ev.kind === 'handoff' || ev.kind === 'pitch') && from >= 0) {
          const fa = agents[from]
          const side = Math.sign(fa.p.x - tg.p.x) || 1
          fa.carryOut = { x: fa.p.x + side * 4, y: fa.p.y - 0.5 } // fake: carry out away from the mesh
        }
      }
    }

    // ---- ball flight
    if (ball.mode === 'flight') {
      if (ball.homing) ball.aim = { ...agents[ball.target].p }
      else if (ball.kind === 'pass') {
        // late hands adjustment: the ball finds a receiver who is close to the spot
        const tg = agents[ball.target]
        const u0 = (t - ball.t0) / (ball.t1 - ball.t0)
        if (u0 > 0.6 && dist(tg.p, ball.aim) < 3) {
          const w = Math.min(1, (u0 - 0.6) / 0.4) * 0.25
          ball.aim = { x: ball.aim.x + (tg.p.x - ball.aim.x) * w, y: ball.aim.y + (tg.p.y - ball.aim.y) * w }
        }
      }
      const T = ball.t1 - ball.t0
      const u = clamp((t - ball.t0) / T, 0, 1)
      const toZ = HAND_Z
      const peak = ball.kind === 'pass' ? (GRAVITY * T * T) / 8 : ball.kind === 'pitch' ? 0.5 : 0.08
      ball.pos = { x: ball.from.x + (ball.aim.x - ball.from.x) * u, y: ball.from.y + (ball.aim.y - ball.from.y) * u }
      ball.z = ball.fromZ + (toZ - ball.fromZ) * u + 4 * peak * u * (1 - u)
      if (ball.kind === 'pass') ball.spin += DT * 60
      if (u >= 1) {
        const tg = agents[ball.target]
        if (ball.kind === 'pass' && dist(tg.p, ball.aim) > 2.5) {
          ball.mode = 'dead'
          ball.z = 0.12
          events.push({ t, kind: 'incomplete', b: tg.i, at: { ...ball.pos } })
          result = { kind: 'incomplete', yards: 0 }
          whistle = Math.min(whistle, t); tail = 1.5
        } else {
          ball.mode = 'held'
          ball.holder = ball.target
          if (ball.kind === 'pass') events.push({ t, kind: 'catch', a: tg.i, at: { ...tg.p } })
          if (ball.kind !== 'snap') revealT = Math.min(revealT, t)
        }
      }
    } else if (ball.mode === 'dead') {
      ball.z = Math.max(0.12, ball.z)
    }

    // ---- movement
    for (const a of agents) {
      if (a.mode === 'engaged') continue // handled with the pair below
      if (ended || a.down) {
        steer(a, { x: 0, y: 0 }, DT)
        a.p = add(a.p, mul(a.v, DT))
        continue
      }
      if (a.mode === 'stance') { a.v = { x: 0, y: 0 }; continue }
      if (a.mode === 'path' && a.poly) {
        // kinematic path following with acceleration and braking into sharp cuts
        const cap = cornerSpeedCap(a.poly, a.s, a.pathSpeed, a.accel * 1.4)
        const target = Math.min(a.pathSpeed, cap)
        a.sp = a.sp < target ? Math.min(target, a.sp + a.accel * DT) : Math.max(target, a.sp - a.accel * 1.6 * DT)
        a.s += a.sp * DT
        const np = sampleAt(a.poly, a.s)
        a.v = mul(sub(np, a.p), 1 / DT)
        a.p = np
        // a receiver who's thrown to, a blitzer or a blocker can come off the path early
        const thrownTo = ball.mode === 'flight' && ball.kind === 'pass' && ball.target === a.i && dist(a.p, ball.aim) < 1.2
        if (a.s >= a.poly.length || thrownTo) {
          a.mode = 'free'
          if (a.act?.kind === 'motion') a.motionPre = false
        }
        continue
      }
      // free steering
      const desired = a.team === 'D' ? freeDefenderDesire(a, t) : offenseFree(a, t)
      // keep facing the line while braking out of a backpedal; turn and run once moving another way
      if (a.backpedal && len(desired) > 2.5) a.backpedal = false
      steer(a, desired, DT)
      a.p = add(a.p, mul(a.v, DT))
    }

    // ---- engagements (blocks)
    if (!ended && t > 0) {
      for (const b of agents) {
        if (b.team !== 'O' || b.engaged >= 0 || b.down || t < b.blockCooldown) continue
        const kind = b.act?.kind
        const blocking = kind === 'block' || (b.isOL && !b.act)
        if (!blocking) continue
        const tgt = findBlockTarget(b, 1.15)
        if (tgt < 0) continue
        const d = agents[tgt]
        if (carrierIdx(t) === b.i) continue
        b.engaged = d.i
        d.engaged = b.i
        b.mode = 'engaged'
        d.mode = 'engaged'
        const hold = 1.4 + 2.2 * hash01(b.key + d.key)
        b.shedAt = d.shedAt = t + hold
        events.push({ t, kind: 'engage', a: b.i, b: d.i })
      }
      for (const d of agents) {
        if (d.team !== 'D' || d.mode !== 'engaged' || d.engaged < 0) continue
        const b = agents[d.engaged]
        if (t >= d.shedAt) {
          d.engaged = -1; b.engaged = -1
          d.mode = 'free'; b.mode = 'free'
          b.blockCooldown = t + 0.9
          events.push({ t, kind: 'shed', a: b.i, b: d.i })
          continue
        }
        // the pair moves together: the defender still tries to get to the ball, the blocker drives him
        const wish = freeDefenderDesire(d, t)
        const u = norm(sub(d.p, b.p))
        const drive = isRunPlay ? 1.3 : -0.5 // run: move the defender off the ball; pass pro: give ground slowly
        const pv = add(mul(wish, 0.22), mul(u, drive))
        d.v = pv
        d.p = add(d.p, mul(pv, DT))
        const contact = sub(d.p, mul(u.x || u.y ? u : { x: 0, y: 1 }, 0.95))
        b.v = mul(sub(contact, b.p), 1 / DT)
        b.p = contact
      }
    }

    // ---- separation (no overlapping bodies); path runners are treated as immovable
    for (let i = 0; i < n; i++) {
      for (let j = i + 1; j < n; j++) {
        const A = agents[i], B = agents[j]
        if (A.engaged === j || preSnap) continue
        const dd = dist(A.p, B.p)
        const minD = 0.75
        if (dd >= minD || dd < 1e-6) continue
        const carrier = carrierIdx(t)
        if (A.i === carrier || B.i === carrier) continue // defenders: that is a tackle; teammates: the runner slips past
        const movA = A.mode === 'free' ? 1 : 0, movB = B.mode === 'free' ? 1 : 0
        if (movA + movB === 0) continue
        const push = mul(norm(sub(A.p, B.p)), (minD - dd) / (movA + movB))
        if (movA) A.p = add(A.p, push)
        if (movB) B.p = sub(B.p, push)
      }
    }
    for (const a of agents) a.p.x = clamp(a.p.x, -HALF_W - 3, HALF_W + 3)

    // ---- ball follows its holder
    if (ball.mode === 'held' || ball.mode === 'spot') {
      const h = ball.mode === 'held' ? agents[ball.holder] : null
      if (h) {
        const fw = { x: Math.sin(h.heading), y: Math.cos(h.heading) }
        ball.pos = add(h.p, mul(fw, 0.3))
        ball.z = h.down ? 0.35 : HAND_Z
      }
    }

    // ---- tackle / end conditions
    if (!ended) {
      const car = carrierIdx(t)
      if (car >= 0) {
        const c = agents[car]
        const defs = agents.filter((a) => a.team === 'D')
        const ti = findTackler(c, defs.map((d) => ({ p: d.p, engaged: d.mode === 'engaged', down: d.down })))
        if (c.p.y >= goalY) {
          events.push({ t, kind: 'touchdown', a: car, at: { ...c.p } })
          result = { kind: 'touchdown', yards: goalY }
          whistle = t; tail = 1.5
        } else if (Math.abs(c.p.x) > HALF_W) {
          events.push({ t, kind: 'out', a: car, at: { ...c.p } })
          result = { kind: 'out', yards: c.p.y }
          whistle = t; tail = 1.5
        } else if (ti >= 0 && t > 0.2) {
          const d = defs[ti]
          const rel = sub(d.v, c.v)
          const dir = norm(len(rel) > 0.5 ? add(mul(norm(d.v), 0.7), mul(norm(sub(c.p, d.p)), 0.3)) : sub(c.p, d.p))
          tackle = { t, carrier: car, tackler: d.i, at: { ...c.p }, dir, speed: len(rel) }
          events.push({ t, kind: 'tackle', a: d.i, b: car, at: { ...c.p }, dir })
          result = { kind: 'tackle', yards: c.p.y }
          c.down = true
          d.down = true
          // carrier and tackler slide together a little in the hit direction
          const slide = mul(dir, Math.min(4, 1.5 + len(c.v) * 0.3))
          c.v = slide
          d.v = slide
          whistle = t; tail = 2.2
        }
      }
      if (t >= maxTime && whistle === Infinity) { whistle = t; tail = 0.5; events.push({ t, kind: 'end' }) }
      if (t >= whistle) {
        for (const a of agents) { a.mode = 'done'; if (a.engaged >= 0) a.engaged = -1 }
      }
    }

    // ---- heading & stride, then record
    const holderNow = holderAgent()
    for (const a of agents) {
      const sp = len(a.v)
      let face: number
      if (a.mode === 'engaged' && a.engaged >= 0) face = headingOf(sub(agents[a.engaged].p, a.p))
      else if (sp > 0.6 && a.backpedal) face = headingOf(mul(a.v, -1))
      else if (sp > 0.6) face = headingOf(a.v)
      else if (a.team === 'D') face = headingOf(sub(ball.pos, a.p))
      else face = a.heading
      if (a.mode === 'stance') face = a.team === 'O' ? 0 : Math.PI
      if (a.down && tackle) face = a.i === tackle.carrier ? headingOf(mul(tackle.dir, -1)) : headingOf(tackle.dir)
      const dh = wrapAngle(face - a.heading)
      const maxTurn = 9 * DT
      a.heading = wrapAngle(a.heading + clamp(dh, -maxTurn, maxTurn))
      a.phase = (a.phase + (sp * DT) / (1.6 + 0.35 * sp)) % 1

      const o = (f * n + a.i) * STRIDE
      framesBuf[o] = a.p.x
      framesBuf[o + 1] = a.p.y
      framesBuf[o + 2] = a.heading
      framesBuf[o + 3] = a.backpedal ? -sp : sp
      framesBuf[o + 4] = a.phase
      framesBuf[o + 5] =
        (a.mode === 'engaged' ? FLAG.engaged : 0) | (a.down ? FLAG.down : 0) | (holderNow === a && ball.mode === 'held' && t > 0 ? FLAG.carrier : 0) |
        (a.backpedal ? FLAG.backpedal : 0) | (a.mode === 'stance' || (preSnap && a.mode !== 'path') ? FLAG.stance : 0) | (a.motionPre ? FLAG.inMotion : 0)
    }
    const bo = f * BALL_STRIDE
    ballBuf[bo] = ball.pos.x
    ballBuf[bo + 1] = ball.pos.y
    ballBuf[bo + 2] = ball.z
    ballBuf[bo + 3] = ball.mode === 'held' ? ball.holder : -1
    ballBuf[bo + 4] = ball.spin

    if (t >= whistle + tail) { f++; break }
  }

  const frameCount = f
  return {
    players, offense, defense, dt: DT, tStart, tEnd: tStart + (frameCount - 1) * DT, frameCount,
    frames: framesBuf.slice(0, frameCount * n * STRIDE), ball: ballBuf.slice(0, frameCount * BALL_STRIDE),
    events, tackle, result, los,
  }
}

// ---------------------------------------------------------------- sampling helpers for playback

export interface PlayerSample { x: number; y: number; heading: number; speed: number; phase: number; flags: number }

/** Frame index (fractional) for a time. */
export function frameAt(sim: SimResult, t: number): number {
  return clamp((t - sim.tStart) / sim.dt, 0, sim.frameCount - 1)
}

/** Interpolated player state at time t. */
export function samplePlayer(sim: SimResult, i: number, t: number, out: PlayerSample = { x: 0, y: 0, heading: 0, speed: 0, phase: 0, flags: 0 }): PlayerSample {
  const fi = frameAt(sim, t)
  const f0 = Math.floor(fi)
  const f1 = Math.min(sim.frameCount - 1, f0 + 1)
  const w = fi - f0
  const n = sim.players.length
  const a = (f0 * n + i) * STRIDE
  const b = (f1 * n + i) * STRIDE
  const F = sim.frames
  out.x = F[a] + (F[b] - F[a]) * w
  out.y = F[a + 1] + (F[b + 1] - F[a + 1]) * w
  out.heading = F[a + 2] + wrapAngle(F[b + 2] - F[a + 2]) * w
  out.speed = F[a + 3] + (F[b + 3] - F[a + 3]) * w
  let dp = F[b + 4] - F[a + 4]
  if (dp < -0.5) dp += 1
  out.phase = (F[a + 4] + dp * w) % 1
  out.flags = F[w < 0.5 ? a + 5 : b + 5]
  return out
}

export function sampleBall(sim: SimResult, t: number, out = { x: 0, y: 0, z: 0, holder: -1, spin: 0 }) {
  const fi = frameAt(sim, t)
  const f0 = Math.floor(fi)
  const f1 = Math.min(sim.frameCount - 1, f0 + 1)
  const w = fi - f0
  const B = sim.ball
  const a = f0 * BALL_STRIDE, b = f1 * BALL_STRIDE
  out.x = B[a] + (B[b] - B[a]) * w
  out.y = B[a + 1] + (B[b + 1] - B[a + 1]) * w
  out.z = B[a + 2] + (B[b + 2] - B[a + 2]) * w
  out.holder = B[w < 0.5 ? a + 3 : b + 3]
  out.spin = B[a + 4] + (B[b + 4] - B[a + 4]) * w
  return out
}
