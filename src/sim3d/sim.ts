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
import type { Action, DefRule, Play, PlayPlayer, Vec } from '../playbook/model'
import { FIELD, defaultSpeed } from '../playbook/model'
import { starterPlays } from '../playbook/formations'
import { analyzeFormation, emol, gapX, sideSign, type FormationInfo, type Hash } from '../playbook/library/analyze'
import { alignDefenders, ruleSpot } from '../playbook/library/defense'
import { buildPoly, cornerSpeedCap, sampleAt, tangentAt, wrapAngle, type Poly } from './path'
import { assignBlocks, type BlockAssign } from './blocking'
import { banjo, manGoal, zoneGoal, type CovCtx, type Rcv } from './coverage'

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

export type SimEventKind = 'motion' | 'snap' | 'handoff' | 'pitch' | 'pass' | 'catch' | 'incomplete' | 'breakup' | 'interception' | 'read' | 'engage' | 'shed' | 'tackle' | 'touchdown' | 'out' | 'end'

export interface SimEvent {
  t: number
  kind: SimEventKind
  /** player index (into SimResult.players) */
  a?: number
  b?: number
  at?: Vec
  dir?: Vec
  /** 'read' events: the receiver the QB is looking at was open (he throws) / covered (next read) */
  open?: boolean
  /** 'read' events: the QB's progression step (0 = primary) */
  step?: number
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
  /** defensive rule card (library defenses) */
  rule?: DefRule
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
  result: { kind: 'tackle' | 'touchdown' | 'out' | 'incomplete' | 'interception' | 'time'; yards: number }
  los: number
  /** blocking assignments resolved at the snap (player indices) */
  blocks: BlockAssign[]
  /** what the defense read: run or pass key, and when the key was confirmed */
  read: { run: boolean; passRevealT: number }
  /** option / read plays: what the QB did */
  option?: { kind: 'give' | 'keep' | 'pitch'; t: number; read: number }
  /** formation analysis the defensive rules were aligned against */
  formation?: FormationInfo
  /** man coverage matchups set at the snap: defender -> receiver (player indices) */
  man: { d: number; r: number }[]
  /** read-option / speed-option key defender (player index, -1 none), known from the snap */
  key: number
}

export interface SimOptions {
  /** offense's yard line, measured from its own goal line (default 30) */
  los?: number
  /** hard stop, seconds after the snap (default 9) */
  maxTime?: number
  /** ball on the left / middle / right hash (defensive alignment uses it) */
  hash?: Hash
  /** a defender at the catch point can break up / intercept a pass (default off: the sim shows a play as
   * drawn, it is not a game) */
  contested?: boolean
  /** the QB works his progression (drawn `reads`); false: he throws to the primary at the drawn time */
  progression?: boolean
}

/** Top speed (yd/s) the no-teleport limiter allows for a position. */
export const maxSpeedFor = (pos: string, top: number) => Math.max(top, defaultSpeed(pos)) * 1.2

/** Blocks whose path is footwork only: the rule engine moves the blocker. */
const RULE_MOVED = ['zone', 'reach', 'down', 'drive', 'cut', 'combo', 'double', 'pass']
const RUN_BLOCKS = ['zone', 'reach', 'down', 'drive', 'cut', 'combo', 'double', 'pull', 'trap', 'kick', 'lead', 'arc', 'wham']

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
  /** decelerate to a stop at the end of the current path (it ends where it is drawn to end) */
  brakeEnd: boolean
  carryOut: Vec | null
  burst: boolean
  // ---- rule engine
  rule?: DefRule
  blk?: BlockAssign
  /** combo / double: the defender this blocker helps on without being the engaged one */
  assist: number
  downUntil: number
  laneX: number | null
  laneDone: boolean
  prev: Vec
  engagedAt: number
  /** contact direction (defender -> blocker) for the engaged pair */
  contact: Vec | null
  start: Vec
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
/** A defender this close to where a pass arrives gets a hand on it (yd). Closer still and in front of the
 * receiver (on the passer's side of the spot) he catches it. */
export const CONTEST_R = 0.9
export const PICK_R = 0.6
/** QB progression: time on each read, and the window (yd a defender is still away from the catch point
 * when the ball arrives, if he breaks on the throw) that counts as open */
export const READ_STEP = 0.45
export const OPEN_SEP = 1.0
const GRAVITY_YD = 10.7 // 9.81 m/s² in yards

/** Motion runs at the drawn speed; without one it is a jog (3/4 of the player's top speed). */
const motionSpeed = (a: Action, agentTop: number) => a.speed ?? agentTop * 0.75

/** A pre-snap motion that leads into a post-snap action (jet, orbit, motion into a route) is run through at speed. */
const motionLeadsIn = (all: Action[]) => all.some((x) => x.kind !== 'motion')

function actionStart(a: Action, agentTop: number, from: Vec, accel: number, all: Action[]): number {
  if (a.kind === 'motion') {
    // The motion must be done at the snap, at its drawn end (the QB times the snap to it): start early enough
    // to cover the path from a standing start (accelerating at `accel`), and, if he sets at the end, to brake
    // to a stop there (path braking decel is accel * 1.4) and be set 0.15 s before the snap.
    // An explicit t0 is honoured when it is early enough; it is moved earlier when it cannot be run as drawn.
    const poly = buildPoly(from, a.path, a.style)
    const sp = Math.max(motionSpeed(a, agentTop), 0.1)
    const set = motionLeadsIn(all) ? 0 : sp / (2 * accel * 1.4) + 0.15
    const need = -clamp(poly.length / sp + sp / (2 * accel) + set, 0.6, 4.5)
    return a.t0 !== undefined ? Math.min(a.t0, need) : need
  }
  if (a.t0 !== undefined) return a.t0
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
  const pair = pairPlays(play, opposing)
  const offense = pair.offense
  const hash = opts.hash ?? 'M'
  const ruleDefense = pair.defense.players.some((p) => p.rule)
  const formation = ruleDefense ? analyzeFormation(offense.players, hash) : undefined
  // rule defenses re-align against the offense they actually face (the coach can turn that off)
  const defense: Play = ruleDefense && pair.defense.call?.autoAlign !== false ? { ...pair.defense, players: alignDefenders(formation!, pair.defense.players) } : pair.defense
  const los = opts.los ?? 30
  const maxTime = opts.maxTime ?? 9
  const goalY = 100 - los

  const raw: PlayPlayer[] = [
    ...offense.players.map((p) => ({ ...p, team: 'O' as const })),
    ...defense.players.map((p) => ({ ...p, team: 'D' as const })),
  ]
  const numbers = assignNumbers(raw)
  const players: SimPlayer[] = raw.map((p, i) => ({
    key: `${p.team}:${p.id}`, id: p.id, pos: p.pos, team: p.team, number: numbers[i], start: { ...p.at }, actions: p.actions, note: p.note, rule: p.rule,
  }))
  const n = players.length
  const findIdx = (team: 'O' | 'D', id?: string) => (id ? raw.findIndex((p) => p.team === team && p.id === id) : -1)

  const isRunPlay = offense.type === 'run' || (offense.ballPath ?? []).some((b) => b.kind === 'handoff' || b.kind === 'pitch')

  const agents: Agent[] = raw.map((pl, i) => {
    const top = pl.actions.find((a) => a.speed)?.speed ?? defaultSpeed(pl.pos)
    const big = ['LT', 'LG', 'C', 'RG', 'RT', 'T', 'G', 'DT', 'NT', 'DE'].includes(pl.pos.toUpperCase())
    // rule defenders: the drawn actions are the diagram; the rules move them
    const queue = (pl.team === 'D' && pl.rule ? [] : [...pl.actions])
      .map((a, k) => ({ a, k, t: actionStart(a, top, pl.at, big ? 7 : 10, pl.actions) }))
      .sort((x, y) => x.t - y.t || x.k - y.k)
      .map((x) => ({ ...x.a, t0: x.t }))
    const man = queue.find((a) => a.kind === 'man')
    const zone = queue.find((a) => a.kind === 'zone')
    return {
      i, key: players[i].key, pl, team: pl.team, top, accel: big ? 7 : 10,
      p: { ...pl.at }, v: { x: 0, y: 0 }, heading: pl.team === 'O' ? 0 : Math.PI, phase: hash01(pl.id + 'ph'),
      mode: 'stance', queue, act: null, poly: null, s: 0, sp: 0, pathSpeed: top, backpedal: false,
      engaged: -1, shedAt: 0, blockCooldown: 0, react: 0.18 + 0.3 * hash01(players[i].key + 'react'), down: false,
      manTarget: man && !pl.rule ? findIdx('O', man.target) : -1,
      zoneSpot: zone && zone.path.length && !pl.rule ? { ...zone.path[zone.path.length - 1] } : null,
      isOL: OL_IDS.includes(pl.id.toUpperCase()) || OL_IDS.includes(pl.pos.toUpperCase()),
      motionPre: false, brakeEnd: false, carryOut: null, burst: false,
      // downUntil = -Infinity: "not knocked down". (It was -1, which froze everybody and flagged them as down
      // for t < -1 s, so a pre-snap motion that starts earlier than 1 s before the snap never ran as drawn.)
      rule: pl.team === 'D' ? pl.rule : undefined, assist: -1, downUntil: -Infinity, laneX: null, laneDone: false, prev: { ...pl.at },
      engagedAt: 0, contact: null, start: { ...pl.at },
    }
  })

  // ---- ball schedule
  type BallEv = NonNullable<Play['ballPath']>[number]
  let ballPath: BallEv[] = [...(offense.ballPath ?? [])].sort((a, b) => a.t - b.t)
  const center = findIdx('O', 'C')
  const qb = findIdx('O', 'QB')
  // the QB does not move until the snap is in his hands: under center it comes up at once, in the gun / pistol
  // it travels (the same flight time as the snap below). Without this he backed out while the ball was in the air.
  const snapInHands = center >= 0 && qb >= 0 ? (() => {
    const c = raw[center].at, q = raw[qb].at
    const d = Math.hypot(q.x - c.x, q.y - c.y)
    return d > 2 ? 0.08 + d / 18 : 0.1
  })() : 0
  if (!ballPath.length && center >= 0 && qb >= 0) ballPath = [{ from: 'C', to: 'QB', t: 0, kind: 'snap' }]
  if (ballPath.length && ballPath[0].kind !== 'snap' && center >= 0 && qb >= 0) ballPath.unshift({ from: 'C', to: 'QB', t: 0, kind: 'snap' })
  // A drawn handoff time is the EXCHANGE: the ball is in the carrier's belly at the mesh at that moment. The
  // hand-to-hand ball move below takes HANDOFF_REACH seconds, so it starts that much earlier (if the QB has the
  // ball by then). Before this the exchange landed 0.22 s late, with the back already 1.5 yd past the mesh.
  // (Passes and pitches keep their drawn time: that is the release.) Must match the handoff `T` below.
  const HANDOFF_REACH = 0.22
  ballPath = ballPath.map((ev) => (ev.kind === 'handoff' ? { ...ev, t: Math.max(0, ev.t - HANDOFF_REACH) } : ev))
  let bpi = 0

  const ball: BallState = {
    mode: 'spot', holder: center, target: -1, kind: 'snap', from: { x: 0, y: 0 }, fromZ: 0.15, aim: { x: 0, y: 0 },
    homing: false, t0: 0, t1: 0, pos: { x: 0, y: 0 }, z: 0.15, spin: 0,
  }

  const firstT = Math.min(0, ...agents.map((a) => a.queue[0]?.t0 ?? 0))
  const tStart = Math.round((Math.min(-1.2, firstT - 0.8)) / DT) * DT
  // a carrier in the open keeps running past maxTime (to the end zone or the tackle), up to hardTime
  const hardTime = maxTime + 8
  const maxFrames = Math.ceil((hardTime - tStart + 2.5) / DT) + 1
  const framesBuf = new Float32Array(maxFrames * n * STRIDE)
  const ballBuf = new Float32Array(maxFrames * BALL_STRIDE)
  const events: SimEvent[] = []
  let revealT = Infinity // when the defense knows who has the ball (handoff / catch)
  let whistle = Infinity // play is dead from this time on
  let tail = 1.5
  let tackle: SimResult['tackle']
  let result: SimResult['result'] = { kind: 'time', yards: 0 }
  let readStep = -1, readAt = 0 // QB progression state
  /** How open a receiver is for a throw now: separation (yd) from the nearest defender at the catch point,
   * with defenders where they will be; a defender sitting in the throwing lane closes him. */
  const openness = (i: number) => {
    const tg = agents[i]
    let T = 0.5, aim = predict(tg, T)
    for (let k = 0; k < 3; k++) { T = 0.15 + dist(ball.pos, aim) / 26; aim = predict(tg, T) }
    const lane = sub(aim, ball.pos)
    const L = len(lane)
    let sep = Infinity
    for (const d of agents) {
      if (d.team !== 'D' || d.down) continue
      // the window: how far from the catch point he still is when the ball gets there (he breaks on the
      // throw after a short reaction)
      sep = Math.min(sep, dist(d.p, aim) - d.top * 0.85 * Math.max(0, T - 0.3))
      // underneath droppers in the lane of a line-drive throw (rushers at the line don't count; deep balls go over)
      if (L > 4 && L < 16 && d.p.y > 2 && d.mode !== 'engaged') {
        const u = ((d.p.x - ball.pos.x) * lane.x + (d.p.y - ball.pos.y) * lane.y) / (L * L)
        if (u * L > 3 && u * L < L - 1.5 && Math.abs(((d.p.x - ball.pos.x) * lane.y - (d.p.y - ball.pos.y) * lane.x) / L) < 0.9) sep = Math.min(sep, 0.5)
      }
    }
    return sep
  }
  let picker = -1 // interceptor (runs the ball back after the whistle tail starts)
  const loose = { vx: 0, vy: 0, vz: 0 } // a dead ball falling / bouncing (incompletions, breakups)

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
    let speed = act.kind === 'motion' ? motionSpeed(act, a.top) : act.speed ?? a.top
    if (act.kind === 'zone') speed *= 0.88
    // pullers, kick-out and lead blockers run full speed to their landmark; everybody else blocks under control
    if (act.kind === 'block' && !['pull', 'trap', 'kick', 'lead', 'arc', 'wham'].includes(act.block ?? '')) speed *= 0.8
    if (act.kind === 'pass' || act.kind === 'handoff') speed = Math.min(speed, 6)
    a.pathSpeed = speed
    // rule-driven blocks: the path is footwork for the diagram; the blocking rules move him
    if (act.kind === 'block' && act.block && RULE_MOVED.includes(act.block)) a.poly = null
    a.mode = a.poly && a.poly.length > 0.05 ? 'path' : 'free'
    // backpedal: zone drops and pass sets move backwards while facing the line
    const dir = a.poly ? tangentAt(a.poly, 0) : { x: 0, y: 0 }
    const moving = ['pull', 'trap', 'kick', 'lead', 'arc', 'wham'].includes(act.block ?? '')
    a.backpedal = (act.kind === 'zone' && dir.y > 0.3 && a.team === 'D') || (act.kind === 'block' && a.team === 'O' && !moving && (dir.y < -0.3 || act.block === 'pass')) ||
      (act.kind === 'pass' && a.team === 'O' && dir.y < -0.5)
    a.motionPre = act.kind === 'motion'
    // Paths that END where they are drawn to end: the runner throttles down and stops on the end point instead
    // of overshooting it (a QB sets at his drop depth / mesh spot, a receiver settles at the end of his route,
    // a motion man who sets). Ball-carrier runs, motion into a post-snap action and landmark blocks run through.
    a.brakeEnd = ['route', 'pass', 'handoff'].includes(act.kind) || (act.kind === 'motion' && !motionLeadsIn(a.pl.actions))
    if (act.kind === 'motion') events.push({ t: act.t0 ?? 0, kind: 'motion', a: a.i })
  }

  /** Has a drawn action still to start (t0 later than now) and has not started any yet. */
  const waitingForStart = (a: Agent, t: number) => !a.act && a.queue.length > 0 && t < (a.queue[0].t0 ?? 0)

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

  const ruleEngageTarget = (b: Agent, t: number): number => {
    if (t < b.downUntil) return -1
    const B = b.blk!
    const ti = B.second >= 0 && t >= (B.climbAt ?? 0.75) ? B.second : B.target
    if (ti >= 0) {
      const d = agents[ti]
      const reach = ['pull', 'trap', 'kick', 'lead', 'arc', 'wham'].includes(B.kind) ? 1.45 : 1.15
      if (d.engaged < 0 && !d.down && t >= d.downUntil && dist(d.p, b.p) < reach) return ti
    }
    // take whoever shows: a free defender running into you when your man is not there
    for (const d of agents) {
      if (d.team !== 'D' || d.engaged >= 0 || d.down || t < d.downUntil) continue
      // ... but never one a teammate's rule is coming for (the trapped / kicked-out / wrapped defender)
      if (agents.some((o) => o !== b && o.blk && (o.blk.target === d.i || o.blk.second === d.i))) continue
      if (dist(d.p, b.p) < 0.85 && (ti < 0 || dist(agents[ti].p, b.p) > 2.5)) return d.i
    }
    return -1
  }
  const ruleDefDesireSafe = (d: Agent, t: number) => (d.rule ? ruleDefDesire(d, t) : freeDefenderDesire(d, t))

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

  // ---------------------------------------------------------------- rule engine (library plays)
  let snapDone = false
  const blocks: BlockAssign[] = []
  let recs: Rcv[] = []
  let info: FormationInfo | undefined
  let runKey = isRunPlay
  let passRevealT = Infinity
  let fakeEnd = -1
  let readDef = -1
  let pitchKey = -1
  let option: SimResult['option']
  let banjoMap = new Map<number, number>()
  let banjoDone = false
  const manOf = new Map<number, number>()
  // pre-snap motion: where each off-ball rule defender re-aligns to (recomputed while anyone is in motion)
  const motionSpots = new Map<number, Vec>()
  let motionSeen = Infinity
  const realign = ruleDefense && pair.defense.call?.autoAlign !== false
  const ballStartX = { v: 0 }
  const qbA = () => (qb >= 0 ? agents[qb] : null)

  const onSnap = () => {
    snapDone = true
    const offAt = agents.filter((a) => a.team === 'O').map((a) => ({ id: a.pl.id, pos: a.pl.pos, at: { ...a.p } }))
    info = analyzeFormation(offAt, hash)
    // eligible receivers numbered from the outside in, per side (backs after the receivers)
    recs = []
    for (const s of [-1, 1]) info.rec[s].forEach((r, k) => { const i = findIdx('O', r.id); if (i >= 0) recs.push({ i, p: agents[i].p, v: agents[i].v, side: s, n: k + 1, start: { ...agents[i].p } }) })
    for (const b of info.backs) {
      const i = findIdx('O', b.id)
      const s = Math.sign(b.at.x - info.center.x) || 1
      if (i >= 0) recs.push({ i, p: agents[i].p, v: agents[i].v, side: s, n: 9, start: { ...agents[i].p } })
    }
    // blocking rules
    const blockers = agents.filter((a) => a.team === 'O' && a.act?.kind === 'block' && a.act.block)
    if (blockers.length) {
      const res = assignBlocks(
        blockers.map((a) => ({ i: a.i, id: a.pl.id, p: { ...a.p }, act: a.act!, isOL: a.isOL })),
        agents.filter((a) => a.team === 'D').map((a) => ({ i: a.i, id: a.pl.id, p: { ...a.p } })),
      )
      for (const b of res.values()) { agents[b.i].blk = b; blocks.push({ ...b }) }
      const runBlocks = blockers.filter((a) => a.isOL && RUN_BLOCKS.includes(a.act!.block!)).length
      const passBlocks = blockers.filter((a) => a.isOL && a.act!.block === 'pass').length
      runKey = runBlocks > passBlocks
    }
    // man coverage targets by rule (#1 / #2 / #3 / back to a side)
    for (const a of agents) {
      const j = a.rule?.job
      if (!j || j.kind !== 'man' || !info) continue
      const s = sideSign(info, j.side)
      const r = j.n === 'back' ? recs.find((x) => x.n === 9) : recs.find((x) => x.side === s && x.n === j.n)
      if (r) manOf.set(a.i, r.i)
    }
    // QB fakes and option keys
    const q = qbA()
    if (q) {
      const hf = q.act?.kind === 'handoff' ? q.act : q.queue.find((x) => x.kind === 'handoff')
      if (hf?.fake) {
        const poly = buildPoly(q.p, hf.path, hf.style)
        fakeEnd = poly.length / 5 + 0.35
      }
      const runAct = q.act?.kind === 'run' ? q.act : null
      const blocked = new Set(blocks.map((b) => b.target))
      if (hf?.fake === 'read') {
        // the read: the end man on the line on the back side, left unblocked
        const tgt = agents[findIdx('O', hf.target)]
        // the back's run (still queued at the snap when his drawn start is delayed)
        const ra = tgt?.act ?? tgt?.queue.find((x) => x.kind === 'run')
        const end = ra?.path[ra.path.length - 1] ?? { x: 1, y: 0 }
        const back = -(Math.sign(end.x - info.center.x) || 1)
        readDef = unblockedEnd(back, blocked)
      }
      if (runAct?.fake === 'pitch') {
        const end = runAct.path[runAct.path.length - 1]
        pitchKey = unblockedEnd(Math.sign(end.x - info.center.x) || 1, blocked)
      }
    }
    ballStartX.v = 0
  }

  /** The outermost unblocked defender on the line to a side. */
  const unblockedEnd = (s: number, blocked: Set<number>) => {
    let best = -1, bx = -Infinity
    for (const d of agents) {
      if (d.team !== 'D' || blocked.has(d.i) || d.p.y > 3) continue
      const x = (d.p.x - (info?.center.x ?? 0)) * s
      if (x > 1.5 && x < 12 && x > bx) { bx = x; best = d.i }
    }
    return best
  }

  /** Has the defense confirmed pass (ball thrown, or the QB kept it past the fake)? */
  const passShown = (t: number) => {
    if (t >= passRevealT) return true
    const q = qbA()
    const holder = holderAgent()
    if (ball.mode === 'flight' && ball.kind === 'pass') passRevealT = Math.min(passRevealT, t)
    else if (!runKey && t > 0.3) passRevealT = Math.min(passRevealT, t)
    else if (q && holder === q && t > Math.max(fakeEnd, 0.9) + 0.4 && !(q.act?.kind === 'run') && revealT === Infinity) passRevealT = Math.min(passRevealT, t)
    return t >= passRevealT
  }

  const covCtx = (t: number): CovCtx => ({
    t, fc: info?.fieldCenterX ?? 0, centerX: info?.center.x ?? 0,
    emol: (s) => (info ? emol(info, s).x : s * 4.4), recs,
  })

  /** Pursuit that keeps the leverage the rule gives (approach from the fit side, force stays outside). */
  const pursueLev = (a: Agent, c: Agent, fitX: number | null) => {
    const T = interceptTime(sub(c.p, a.p), c.v, a.top)
    const aim = add(c.p, mul(c.v, T))
    const d = dist(a.p, c.p)
    if (fitX !== null && d > 2.5) aim.x += clamp(fitX - c.p.x, -1, 1) * 0.8
    a.burst = d < 4
    return mul(norm(sub(aim, a.p)), a.top * (a.burst ? 1.15 : 1))
  }

  /** Where a run fit puts the defender now (the gap moves with the flow of the ball). */
  const fitPoint = (a: Agent, t: number): Vec | null => {
    const r = a.rule
    if (!r || !info) return null
    const s = sideSign(info, r.fit.side)
    const h = holderAgent()
    const flow = h && t > 0 ? clamp(h.p.x - ballStartX.v, -8, 8) : 0
    switch (r.fit.gap) {
      case 'A': case 'B': case 'C': case 'D':
        return { x: gapX(info, r.fit.gap, s) + flow * (a.pl.pos.match(/^(DE|DT|NT)$/) ? 0.4 : 0.7), y: a.pl.pos.match(/^(DE|DT|NT)$/) ? -0.4 : 1.2 }
      case 'force': return { x: emol(info, s).x + s * 3 + flow * 0.3, y: 2.0 }
      case 'alley': return { x: emol(info, s).x + s * 0.5 + flow * 0.6, y: 4.5 }
      case 'cutback': return { x: a.start.x * 0.6 + flow * 0.5, y: Math.max(6, a.start.y - 1) }
      case 'deep': return { x: info.fieldCenterX + flow * 0.6, y: 9 }
    }
  }

  const ruleDefDesire = (a: Agent, t: number): Vec => {
    const r = a.rule!
    const j = r.job
    const readT = j.kind === 'rush' || j.kind === 'blitz' ? 0.1 : j.kind === 'man' ? 0.12 + a.react * 0.3
      : (j.kind === 'zone' && ['deep3', 'deepMid', 'half', 'quarter', 'quarterSafety'].includes(j.zone) ? 0.55 : 0.35) + a.react * 0.5
    a.backpedal = false
    // ball in the air: break on it if it is in your area
    if (ball.mode === 'flight' && ball.kind === 'pass' && t > ball.t0 + a.react && dist(a.p, ball.aim) < 12) {
      return dist(a.p, ball.aim) > 1.5 ? seek(a, ball.aim) : arrive(a, ball.aim, a.top, 1.5)
    }
    const car = carrierIdx(t)
    const c = car >= 0 ? agents[car] : null
    const pass = passShown(t)
    const fp = fitPoint(a, t)
    // ball carrier identified (handoff, keep, catch): pursue with leverage
    if (c && t > revealT + a.react * 0.6) {
      // gap fitter with the ball coming at his gap: fill downhill and meet the ball at the line
      const gapFit = ['A', 'B', 'C', 'D'].includes(r.fit.gap) && a.p.y > 0.8
      if (fp && gapFit && c.p.y < 0.5 && c.p.y > -2.6 && Math.abs(c.p.x - fp.x) < 4.5 && dist(a.p, c.p) > 1.8) {
        const lev = clamp(fp.x - c.p.x, -0.8, 0.8) * 0.5
        return seek(a, { x: c.p.x + c.v.x * 0.3 + lev, y: Math.max(0.2, c.p.y + 0.8) }, a.top)
      }
      if (!fp || dist(a.p, c.p) < (gapFit ? 2.5 : 5) || c.p.y > 0 || r.fit.gap === 'deep' || r.fit.gap === 'cutback') return pursueLev(a, c, fp?.x ?? null)
      return arrive(a, fp, a.top * 0.95, 1.2)
    }
    const q = qbA()
    switch (j.kind) {
      case 'rush': {
        if (!info) return { x: 0, y: 0 }
        const s = sideSign(info, j.side)
        let gx = gapX(info, j.gap, s)
        if (j.stunt && t > j.stunt.delay) gx = gapX(info, j.stunt.gap, sideSign(info, j.stunt.side))
        const atGap = { x: gx, y: -0.6 }
        if (!pass && runKey && fp && t < 2.5 && !j.stunt) {
          // run read: attack the run-fit gap a yard into the backfield and flow with the ball
          return arrive(a, { x: fp.x, y: Math.min(fp.y, -0.4) }, a.top * 0.85, 0.8)
        }
        if (a.p.y > 0.2 || (j.stunt && t > j.stunt.delay && Math.abs(a.p.x - gx) > 0.8)) return seek(a, atGap, a.top * 0.9)
        if (q) {
          const cx = j.contain ? q.p.x + s * 1.2 : q.p.x
          const tgt = j.contain && (a.p.x - q.p.x) * s < 0.8 ? { x: cx, y: Math.max(q.p.y, a.p.y - 2) } : { x: cx, y: q.p.y }
          return seek(a, tgt, a.top)
        }
        return { x: 0, y: 0 }
      }
      case 'blitz': {
        if (!info || t < (j.delay ?? 0)) return arrive(a, a.p, 0)
        const gx = gapX(info, j.gap, sideSign(info, j.side))
        if (a.p.y > -0.3) return seek(a, { x: gx, y: -1 }, a.top)
        const h = holderAgent()
        return h ? pursue(a, h) : seek(a, { x: gx, y: -5 })
      }
      default: {
        if (t < readT) {
          // read step: backers shuffle in place, deep players slow-pedal
          if (j.kind === 'zone' && ['deep3', 'deepMid', 'half', 'quarter', 'quarterSafety', 'tampa'].includes(j.zone)) { a.backpedal = true; return { x: 0, y: 1.2 } }
          return arrive(a, a.p, 0)
        }
        if (!pass && runKey && fp && !(j.kind === 'man' && (j.n === 1 || j.tech === 'press'))) {
          // run read: fit your gap / force / alley
          const deepGuy = r.fit.gap === 'deep' || r.fit.gap === 'cutback'
          if (deepGuy && t < 1.2) { a.backpedal = true; return { x: 0, y: 1 } }
          return arrive(a, fp, a.top * (deepGuy ? 0.7 : 0.95), 1)
        }
        if (j.kind === 'spy' && q) return arrive(a, { x: q.p.x, y: 5 }, a.top * 0.8, 1)
        if (j.kind === 'man') {
          if (!banjoDone && t > 0.7) {
            banjoDone = true
            const pairs = [...manOf.entries()].map(([def, ri]) => ({ def, defStartX: agents[def].start.x, rec: recs.find((x) => x.i === ri)! })).filter((x) => x.rec)
            banjoMap = banjo(pairs)
          }
          const ri = banjoMap.get(a.i) ?? manOf.get(a.i)
          const rc = ri !== undefined ? recs.find((x) => x.i === ri) : undefined
          if (!rc) return arrive(a, { x: info?.center.x ?? 0, y: 8 }, a.top * 0.6)
          rc.p = agents[rc.i].p; rc.v = agents[rc.i].v
          if (agents[rc.i].act?.kind === 'block') return arrive(a, { x: rc.p.x, y: rc.p.y + 2 }, a.top * 0.5) // he stayed in to block: hang
          const g = manGoal(rc, a.p, j.tech, t)
          a.burst = dist(a.p, g.to) > 1.5 && t > 0.5 // close the cushion
          const v = arrive(a, g.to, a.top * (a.burst ? 1.12 : 1), 0.8)
          a.backpedal = v.y > 0.5 && t < 1.4 && j.tech !== 'trail'
          return v
        }
        if (j.kind === 'zone' && info) {
          for (const x of recs) { x.p = agents[x.i].p; x.v = agents[x.i].v }
          const s = j.side === 'M' || !j.side ? info.strength : sideSign(info, j.side)
          const g = zoneGoal(j.zone, j.zone === 'hookCurl' && j.side === 'M' ? 0 : s, a.p, covCtx(t))
          const v = arrive(a, g.to, a.top * g.speed, 1.2)
          a.backpedal = v.y > 0.8 && Math.abs(v.x) < v.y * 1.5 && len(v) < a.top * 0.8
          return v
        }
        return arrive(a, a.p, 0)
      }
    }
  }

  /** Blocker movement by rule: get to the fit point on the target (leverage by block kind). */
  const blockerDesire = (a: Agent, t: number): Vec => {
    const B = a.blk!
    a.assist = -1
    let ti = B.target
    if (B.second >= 0 && t >= (B.climbAt ?? 0.75)) { ti = B.second; a.assist = -1 }
    const ps = B.ps
    if (B.kind === 'pass') {
      // pass pro: stay between your rusher and the QB; re-target rushers in your zone (stunts, blitzes)
      const q = qbA()
      const home = { x: a.start.x + Math.sign(a.start.x) * (Math.abs(a.start.x) > 3.5 ? 1.0 : 0.3), y: a.start.y - (Math.abs(a.start.x) > 3.5 ? 2.2 : 1.5) }
      const zoneW = a.isOL ? 1.5 : 4
      const cur = ti >= 0 ? agents[ti] : null
      const curOk = cur && !cur.down && (cur.engaged < 0 || cur.engaged === a.i) && Math.abs(cur.p.x - a.start.x) < zoneW + 1.5 && cur.p.y < 4
      if (!curOk) {
        let best = -1, bd = Infinity
        for (const d of agents) {
          if (d.team !== 'D' || d.down || (d.engaged >= 0 && d.engaged !== a.i)) continue
          if (agents.some((o) => o !== a && o.blk && o.blk.kind === 'pass' && o.blk.target === d.i && o.engaged === d.i)) continue
          const inZone = a.isOL ? Math.abs(d.p.x - a.start.x) < zoneW + (Math.abs(a.start.x) > 3.5 && (d.p.x - a.start.x) * Math.sign(a.start.x) > 0 ? 2.5 : 0) : Math.abs(d.p.x - (q?.p.x ?? 0)) < 6
          if (!inZone || d.p.y > (a.isOL ? 2.5 : 1.5)) continue
          if (t > 0.25 && d.p.y > 0.6 && d.v.y > -0.8) continue // not rushing
          const dd = dist(d.p, a.p)
          if (dd < bd) { bd = dd; best = d.i }
        }
        B.target = best
        ti = best
      }
      a.backpedal = a.isOL
      if (ti < 0 || !q) return arrive(a, home, a.top * 0.7, 0.8)
      const d = agents[ti]
      // only block a rusher: a down lineman who drops into coverage is passed off, set and wait
      if (t > 0.25 && d.p.y > 0.6 && d.v.y > -0.8) { B.target = -1; return arrive(a, home, a.top * 0.7, 0.8) }
      const spot = add(d.p, mul(norm(sub(q.p, d.p)), 0.95))
      return arrive(a, spot, a.top * 0.9, 0.6)
    }
    if (ti < 0) {
      // nobody to block yet: hold the landmark and take whoever shows
      const end = a.act?.path[a.act.path.length - 1] ?? a.p
      return arrive(a, end, a.top * 0.6, 1)
    }
    let d = agents[ti]
    // pullers / lead / kick: if a teammate already has your man, take the next unblocked defender in front
    if (d.engaged >= 0 && d.engaged !== a.i && ['pull', 'trap', 'kick', 'lead', 'arc', 'wham'].includes(B.kind)) {
      let best = -1, bd = 5
      for (const o of agents) {
        if (o.team !== 'D' || o.engaged >= 0 || o.down || o.p.y < a.p.y - 0.5) continue
        if (agents.some((x) => x !== a && x.blk && (x.blk.target === o.i || x.blk.second === o.i) && x.engaged < 0)) continue
        const dd = dist(o.p, a.p)
        if (dd < bd) { bd = dd; best = o.i }
      }
      if (best < 0) return mul(norm({ x: B.ps * 0.3, y: 1 }), a.top * 0.8) // nobody left: climb through the hole
      B.target = ti = best
      d = agents[ti]
    }
    // combo / double: help on the down lineman hip to hip with the engaged partner
    if (d.engaged >= 0 && d.engaged !== a.i && B.target === ti && ti !== B.second) {
      const mate = agents[d.engaged]
      const side = Math.sign(a.start.x - mate.start.x) || ps
      const spot = { x: d.p.x + side * 0.55, y: d.p.y - 0.75 }
      if (dist(a.p, spot) < 0.6) a.assist = ti
      return arrive(a, spot, a.top * 0.9, 0.6)
    }
    const k = B.kind
    const lev = k === 'kick' || k === 'trap' || (k === 'pull' && B.finish === 'kick') || k === 'arc' ? -ps * 0.5 : k === 'zone' || k === 'reach' || k === 'down' || k === 'combo' ? ps * 0.45 : 0
    // a defender running to the ball: get in his path (between him and the ball carrier)
    const car = carrierIdx(t)
    if (car >= 0 && len(d.v) > 2.5 && t > revealT) {
      const c = agents[car]
      const cut = add(d.p, mul(norm(sub(c.p, d.p)), Math.min(1.0, dist(c.p, d.p) * 0.5)))
      return arrive(a, add(cut, mul(d.v, 0.2)), a.top, 0.4)
    }
    const fit = { x: d.p.x + lev, y: d.p.y - 0.75 }
    const T = interceptTime(sub(fit, a.p), d.v, a.top, 0.8)
    return arrive(a, add(fit, mul(d.v, T)), a.top * 0.95, 0.5)
  }

  /** Run-lane read for the ball carrier as he reaches the line: stay on the track or bounce / cut back. */
  const readLane = (a: Agent) => {
    a.laneDone = true
    const tg = a.poly ? tangentAt(a.poly, Math.min(a.s, a.poly.length)) : { x: 0, y: 1 }
    const x0 = a.p.x + (tg.y > 0.2 ? (tg.x / tg.y) * (1.5 - a.p.y) : 0)
    const lanes = [0, -1.6, 1.6, -3.2, 3.2, -4.8, 4.8].map((o) => x0 + o)
    const score = (x: number) => {
      let m = 6
      for (const d of agents) {
        if (d.team !== 'D' || d.down) continue
        const dd = Math.hypot(d.p.x - x, (d.p.y - 1.5) * 0.8)
        m = Math.min(m, d.mode === 'engaged' ? dd + 0.4 : dd)
      }
      for (const o of agents) if (o.team === 'O' && o.mode === 'engaged' && Math.abs(o.p.x - x) < 0.7 && o.p.y > -1 && o.p.y < 2.5) m = Math.min(m, 0.5)
      return m - 0.3 * Math.abs(x - x0)
    }
    const s0 = score(x0)
    let best = x0, bs = s0
    for (const x of lanes) { const sc = score(x); if (sc > bs + 1e-9) { bs = sc; best = x } }
    if (best !== x0 && bs > s0 + 1.0) { a.laneX = best; a.mode = 'free' }
  }

  const offenseFree = (a: Agent, t: number): Vec => {
    // waiting for a delayed drawn start (power back's patience, a late release): hold the drawn spot, do not
    // wander off to escort the QB (who has the ball from the snap) before the play even starts for him
    if (waitingForStart(a, t)) return arrive(a, a.p, 0)
    const car = carrierIdx(t)
    if (a.blk && a.act?.kind === 'block' && t > 0 && t >= a.blockCooldown && car !== a.i) return blockerDesire(a, t)
    const willThrow = bpi < ballPath.length && ballPath[bpi].from === a.pl.id
    if (car === a.i && willThrow) {
      // passer in the pocket: hold the launch point (small hitch step upfield)
      return arrive(a, { x: a.p.x, y: a.p.y + 0.02 }, 1)
    }
    if (car === a.i && a.laneX !== null && a.p.y < 2.5) return mul(norm({ x: a.laneX - a.p.x, y: 2.2 }), a.top)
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
        // a read-option QB's keep path waits for the read: the read (ball events below) starts it on a keep and
        // drops it on a give. Without this he left the mesh on his keep path before reading, so he was 2+ yd
        // away from the back when the ball was handed off.
        const awaitingRead = next.kind === 'run' && a.act?.kind === 'handoff' && a.act.fake === 'read' && !option
        const awaitingSnap = a.i === qb && next.kind !== 'motion' && t < snapInHands
        if (ready && !busy && !awaitingRead && !awaitingSnap) { a.queue.shift(); startAction(a, next) }
      }
      if (!preSnap && a.mode === 'stance') a.mode = 'free'
    }
    if (!preSnap && !snapDone) onSnap()
    // ---- pre-snap: rule defenses adjust to motion. Every off-ball defender re-aligns by his own rule card
    // against the formation as it is now (man defenders travel with or bump over to their man, overhangs and
    // safeties rotate when the strength changes). Linemen in stance stay put. They react a beat late.
    if (preSnap && realign) {
      const moving = agents.some((a) => a.team === 'O' && a.motionPre && len(a.v) > 0.3)
      if (moving) motionSeen = Math.min(motionSeen, t)
      if (moving && f % 6 === 0) {
        const fi = analyzeFormation(agents.filter((a) => a.team === 'O').map((a) => ({ id: a.pl.id, pos: a.pl.pos, at: { ...a.p } })), hash)
        for (const a of agents) if (a.team === 'D' && a.rule && a.rule.align.kind !== 'tech') motionSpots.set(a.i, ruleSpot(fi, a.rule))
      }
    }
    for (const a of agents) a.prev = { ...a.p }

    // ---- ball events
    if (!ended && bpi < ballPath.length && t >= ballPath[bpi].t && ball.mode !== 'flight' && ballPath[bpi].kind === 'handoff' && readDef >= 0 && !option) {
      // zone read: the unblocked backside end crashes on the back = QB keeps; stays home = give
      const q = qbA()!
      const d = agents[readDef]
      const rb = agents[findIdx('O', ballPath[bpi].to)]
      const crash = (d.start.x - d.p.x) * Math.sign(d.start.x - (info?.center.x ?? 0)) > 0.6 || (rb && dist(d.p, rb.p) < 3)
      option = { kind: crash ? 'keep' : 'give', t, read: readDef }
      if (crash) {
        bpi++
        const keep = q.queue.find((x) => x.kind === 'run')
        if (keep) { q.queue = q.queue.filter((x) => x !== keep); startAction(q, keep) }
        revealT = Math.min(revealT, t + 0.3)
      } else q.queue = q.queue.filter((x) => x.kind !== 'run')
    }
    if (!ended && pitchKey >= 0 && !option && t > 0.3) {
      // speed option: the pitch key takes the QB = pitch; he widens / sits = QB keeps and turns up
      const q = qbA()!
      const key = agents[pitchKey]
      const tail = agents.find((x) => x.team === 'O' && x !== q && x.act?.kind === 'run')
      if (holderAgent() === q && tail) {
        if (dist(key.p, q.p) < 2.8) {
          option = { kind: 'pitch', t, read: pitchKey }
          ball.mode = 'flight'; ball.kind = 'pitch'; ball.target = tail.i; ball.t0 = t; ball.from = { ...ball.pos }; ball.fromZ = ball.z
          const T = 0.12 + dist(ball.pos, tail.p) / 12
          ball.aim = predict(tail, T); ball.t1 = t + T; ball.homing = true
          events.push({ t, kind: 'pitch', a: q.i, b: tail.i, at: { ...ball.pos } })
        } else if ((q.p.x - key.p.x) * Math.sign(key.start.x || 1) > -0.5 || t > 2.2) option = { kind: 'keep', t, read: pitchKey }
      }
    }
    { const q = qbA(); if (q && holderAgent() === q && q.act?.kind === 'run' && revealT === Infinity && t > 0) revealT = t + 0.25 }
    // ---- QB progression: from the drawn throw time he looks at each read in turn and throws to the first one
    // that is open (separation at the catch point, throwing lane clear); on the last read he throws to the best.
    let progTo = -1
    if (!ended && bpi < ballPath.length && t >= ballPath[bpi].t && ball.mode === 'held' && ballPath[bpi].kind === 'pass' && (ballPath[bpi].reads?.length ?? 0) > 1 && opts.progression !== false) {
      const ev = ballPath[bpi]
      const reads = ev.reads!.map((id) => findIdx('O', id)).filter((i) => i >= 0)
      if (readStep < 0) { readStep = 0; readAt = t; events.push({ t, kind: 'read', a: ball.holder, b: reads[0], step: 0 }) }
      const cur = reads[readStep]
      const sep = openness(cur)
      if (sep >= OPEN_SEP) progTo = cur
      else if (t >= readAt + READ_STEP) {
        if (readStep < reads.length - 1) {
          events[events.length - 1 - [...events].reverse().findIndex((e) => e.kind === 'read')].open = false
          readStep++; readAt = t
          events.push({ t, kind: 'read', a: ball.holder, b: reads[readStep], step: readStep })
        } else {
          // nobody came open: the best of them
          progTo = reads.reduce((b, i) => (openness(i) > openness(b) ? i : b), reads[0])
        }
      }
      if (progTo >= 0) {
        const last = events[events.length - 1 - [...events].reverse().findIndex((e) => e.kind === 'read')]
        if (last.b === progTo) last.open = true
        else { last.open = false; events.push({ t, kind: 'read', a: ball.holder, b: progTo, step: reads.indexOf(progTo), open: true }) }
      }
    }
    const progressing = bpi < ballPath.length && ballPath[bpi].kind === 'pass' && (ballPath[bpi].reads?.length ?? 0) > 1 && ball.mode === 'held' && opts.progression !== false
    if (!ended && bpi < ballPath.length && t >= ballPath[bpi].t && ball.mode !== 'flight' && (!progressing || progTo >= 0)) {
      const ev = ballPath[bpi++]
      const to = progTo >= 0 ? progTo : findIdx('O', ev.to)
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
        // who else is at the ball: the nearest defender to where it arrives
        let cd = Infinity, cdef: Agent | null = null
        if (ball.kind === 'pass' && opts.contested) for (const d of agents) {
          if (d.team !== 'D' || d.down || d.mode === 'engaged') continue
          const dd = dist(d.p, ball.aim)
          if (dd < cd) { cd = dd; cdef = d }
        }
        const fly = { x: (ball.aim.x - ball.from.x) / T, y: (ball.aim.y - ball.from.y) / T }
        const throwDir = norm(fly)
        const undercut = cdef ? (cdef.p.x - ball.aim.x) * throwDir.x + (cdef.p.y - ball.aim.y) * throwDir.y < -0.1 : false
        const drop = (vx: number, vy: number, vz: number) => {
          ball.mode = 'dead'
          loose.vx = vx; loose.vy = vy; loose.vz = vz
          result = { kind: 'incomplete', yards: 0 }
          whistle = Math.min(whistle, t); tail = 1.5
        }
        if (ball.kind === 'pass' && dist(tg.p, ball.aim) > 2.5) {
          events.push({ t, kind: 'incomplete', b: tg.i, at: { ...ball.pos } })
          drop(fly.x * 0.6, fly.y * 0.6, -2) // carries on past the spot and falls
        } else if (ball.kind === 'pass' && cdef && cd < PICK_R && undercut) {
          // undercut: the defender is in front of the receiver and takes it away
          events.push({ t, kind: 'interception', a: cdef.i, b: tg.i, at: { ...ball.pos } })
          ball.mode = 'held'
          ball.holder = cdef.i
          picker = cdef.i
          result = { kind: 'interception', yards: 0 }
          whistle = Math.min(whistle, t); tail = 2.2
        } else if (ball.kind === 'pass' && cdef && cd < CONTEST_R) {
          // the defender gets a hand on it: knocked away from the receiver, up and off to the side
          events.push({ t, kind: 'breakup', a: cdef.i, b: tg.i, at: { ...ball.pos } })
          events.push({ t, kind: 'incomplete', b: tg.i, at: { ...ball.pos } })
          const away = norm({ x: ball.aim.x - cdef.p.x + throwDir.x * 0.5, y: ball.aim.y - cdef.p.y + throwDir.y * 0.5 })
          drop(away.x * 3.5, away.y * 3.5, 3)
        } else {
          ball.mode = 'held'
          ball.holder = ball.target
          if (ball.kind === 'pass') events.push({ t, kind: 'catch', a: tg.i, at: { ...tg.p } })
          if (ball.kind !== 'snap') revealT = Math.min(revealT, t)
        }
      }
    } else if (ball.mode === 'dead') {
      // a loose ball falls, bounces once or twice and rolls out
      ball.pos = { x: ball.pos.x + loose.vx * DT, y: ball.pos.y + loose.vy * DT }
      loose.vz -= GRAVITY_YD * DT
      ball.z += loose.vz * DT
      if (ball.z <= 0.12) {
        ball.z = 0.12
        loose.vz = loose.vz < -2 ? -loose.vz * 0.35 : 0
        loose.vx *= 0.6; loose.vy *= 0.6
      }
      if (ball.z <= 0.12 && loose.vz === 0) { loose.vx *= 0.9; loose.vy *= 0.9 }
    }

    // ---- movement
    for (const a of agents) {
      if (a.mode === 'engaged') continue // handled with the pair below
      if (a.i === picker && !a.down) {
        // interception return: back the other way, away from the nearest offensive player
        let near: Agent | null = null, nd = Infinity
        for (const o of agents) if (o.team === 'O' && !o.down) { const dd = dist(o.p, a.p); if (dd < nd) { nd = dd; near = o } }
        const away = near && nd < 4 ? mul(norm(sub(a.p, near.p)), 0.6) : { x: 0, y: 0 }
        steer(a, mul(norm({ x: away.x, y: -1 + away.y * 0.3 }), a.top * 0.85), DT)
        a.p = add(a.p, mul(a.v, DT))
        continue
      }
      if (ended && picker >= 0 && !a.down && dist(a.p, agents[picker].p) < 2.5) {
        // around an interception return: give him room (escort wide instead of running through him)
        steer(a, mul(norm(sub(a.p, agents[picker].p)), 2.5), DT)
        a.p = add(a.p, mul(a.v, DT))
        continue
      }
      if (ended || a.down || t < a.downUntil) {
        steer(a, { x: 0, y: 0 }, DT)
        a.p = add(a.p, mul(a.v, DT))
        continue
      }
      if (a.mode === 'stance') {
        const spot = preSnap && t > motionSeen + 0.25 ? motionSpots.get(a.i) : undefined
        if (!spot) { a.v = { x: 0, y: 0 }; continue }
        // shuffle into a near spot, run to a far one (a corner travelling with jet motion)
        const d = sub(spot, a.p)
        const L = len(d)
        const vmax = L > 2.5 ? a.top * 0.85 : Math.min(a.top * 0.5, L * 2)
        steer(a, L > 0.05 ? mul(d, vmax / L) : { x: 0, y: 0 }, DT)
        a.p = add(a.p, mul(a.v, DT))
        continue
      }
      if (a.mode === 'path' && a.poly) {
        // kinematic path following with acceleration and braking into sharp cuts
        let cap = cornerSpeedCap(a.poly, a.s, a.pathSpeed, a.accel * 1.4)
        // braking into the end of the path (same decel as into a cut; a small floor so he gets there)
        if (a.brakeEnd) cap = Math.min(cap, Math.max(0.5, Math.sqrt(2 * a.accel * 1.4 * Math.max(0, a.poly.length - a.s))))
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
        // pullers / kick-out / lead blockers come off the landmark path when their man is there
        // (a wrapping puller first turns up through the hole, then takes the backer coming from inside)
        if (a.blk && a.blk.target >= 0) {
          const d = agents[a.blk.target]
          const ahead = (d.p.x - a.p.x) * a.blk.ps > -0.5
          const turnedUp = a.s > a.poly.length * 0.78
          if (dist(a.p, d.p) < 3.2 && (turnedUp || (ahead && a.s > a.poly.length * 0.4))) a.mode = 'free'
          // first color that shows: an unblocked defender crossing the puller's face in the backfield
          if (a.mode === 'path' && ['pull', 'trap', 'kick', 'lead'].includes(a.blk.kind)) {
            for (const o of agents) {
              if (o.team !== 'D' || o.engaged >= 0 || o.down || o.p.y > 0.6 || o.i === a.blk.target) continue
              if (agents.some((x) => x !== a && x.blk && (x.blk.target === o.i || x.blk.second === o.i))) continue
              const rel = sub(o.p, a.p)
              if (len(rel) < 1.9 && rel.x * a.blk.ps > -0.6) { a.blk.target = o.i; a.mode = 'free'; break }
            }
          }
        }
        // the ball carrier reads the hole as he gets to the line
        if (a.act?.kind === 'run' && !a.laneDone && carrierIdx(t) === a.i && a.p.y > -2.2 && (blocks.length > 0 || ruleDefense)) readLane(a)
        continue
      }
      // free steering
      const desired = a.team === 'D' ? (a.rule && t > 0 ? ruleDefDesire(a, t) : freeDefenderDesire(a, t)) : offenseFree(a, t)
      // keep facing the line while braking out of a backpedal; turn and run once moving another way
      if (a.backpedal && len(desired) > 2.5 && !a.rule && !a.blk) a.backpedal = false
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
        const tgt = b.blk ? ruleEngageTarget(b, t) : findBlockTarget(b, 1.15)
        if (tgt < 0) continue
        const d = agents[tgt]
        if (carrierIdx(t) === b.i) continue
        events.push({ t, kind: 'engage', a: b.i, b: d.i })
        if (b.blk?.kind === 'cut') {
          // cut block: both go to the ground, the defender is out of the play for a moment
          b.downUntil = t + 1.3
          d.downUntil = t + 1.1
          b.blockCooldown = t + 1.3
          continue
        }
        b.engaged = d.i
        d.engaged = b.i
        b.mode = 'engaged'
        d.mode = 'engaged'
        b.engagedAt = d.engagedAt = t
        b.assist = -1
        const h = hash01(b.key + d.key)
        const k = b.blk?.kind
        const hold = !b.blk ? 1.4 + 2.2 * h : k === 'pass' ? 2.6 + 1.8 * h : k === 'reach' ? 1.7 + 1.2 * h : 2.1 + 1.5 * h
        b.shedAt = d.shedAt = t + hold
        b.contact = norm(sub(b.p, d.p))
        if (b.blk && ['kick', 'trap', 'pull'].includes(k!) && d.rule?.fit.vsPull) {
          // spill: wrong-arm the kick-out (defender ends up inside the blocker, ball bounces outside);
          // squeeze: keep the outside arm free and close the hole (defender stays outside)
          const ps = b.blk.ps
          b.contact = norm({ x: (d.rule.fit.vsPull === 'spill' ? ps : -ps) * 0.8, y: -0.6 })
        }
      }
      for (const d of agents) {
        if (d.team !== 'D' || d.mode !== 'engaged' || d.engaged < 0) continue
        const b = agents[d.engaged]
        const assisted = agents.some((o) => o.assist === d.i && o !== b && dist(o.p, d.p) < 1.3)
        if (assisted) d.shedAt = Math.max(d.shedAt, t + DT * 2)
        const car = carrierIdx(t)
        // a run defender sheds to make the tackle when the ball comes to him
        const shedForBall = b.blk && b.blk.kind !== 'pass' && car >= 0 && t - d.engagedAt > 1.1 && dist(agents[car].p, d.p) < 1.6 && hash01(b.key + d.key + 'shed') < 0.22
        if (t >= d.shedAt || shedForBall) {
          d.engaged = -1; b.engaged = -1
          d.mode = 'free'; b.mode = 'free'
          b.blockCooldown = t + (b.blk ? 0.5 : 0.9)
          b.contact = null
          if (b.blk) {
            // pick up the next threat: pass pro re-targets in its zone; run blockers take the nearest free defender
            if (b.blk.kind === 'pass') b.blk.target = -1
            else {
              let best = -1, bd = 3
              for (const o of agents) if (o.team === 'D' && o.engaged < 0 && o !== d && !o.down && dist(o.p, b.p) < bd) { bd = dist(o.p, b.p); best = o.i }
              b.blk.target = best; b.blk.second = -1
            }
          }
          events.push({ t, kind: 'shed', a: b.i, b: d.i })
          continue
        }
        if (b.blk) {
          // rule blocks: drive the defender where the technique says
          const B = b.blk
          const ps = B.ps
          let P: Vec
          let sp: number
          if (B.kind === 'pass') {
            const q = qbA()
            P = q ? norm(sub(q.p, d.p)) : { x: 0, y: -1 }
            sp = 0.55
          } else {
            const k = B.kind
            P = k === 'down' ? norm({ x: -ps, y: 0.35 }) : k === 'zone' || k === 'reach' || k === 'combo' || k === 'double' ? norm({ x: -ps * 0.6, y: 0.8 })
              : k === 'kick' || k === 'trap' || k === 'arc' || (k === 'pull' && B.finish === 'kick') ? norm({ x: ps, y: 0.2 }) : { x: 0, y: 1 }
            if (['kick', 'trap', 'pull'].includes(k) && d.rule?.fit.vsPull) P = norm({ x: -ps * 0.6, y: 0.1 }) // spill / squeeze: the pile moves inside
            sp = 1.05 + (assisted ? 0.8 : 0)
          }
          const wish = ruleDefDesireSafe(d, t)
          const pv = add(mul(P, sp), mul(wish, 0.15))
          d.v = pv
          d.p = add(d.p, mul(pv, DT))
          const u = b.contact ?? { x: 0, y: -1 }
          const contact = add(d.p, mul(u, 0.95))
          b.v = mul(sub(contact, b.p), 1 / DT)
          b.p = contact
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

    // ---- separation (no overlapping bodies); path runners are treated as immovable, and so is a player
    // holding his drawn spot until his drawn (delayed) start, e.g. a power back with t0 = 0.5 whom the QB's
    // reverse pivot brushes past: he must not be shoved off the spot his path is drawn from.
    const holding = (x: Agent) => x.mode === 'free' && waitingForStart(x, t)
    for (let i = 0; i < n; i++) {
      for (let j = i + 1; j < n; j++) {
        const A = agents[i], B = agents[j]
        if (A.engaged === j || preSnap) continue
        const dd = dist(A.p, B.p)
        const minD = 0.75
        if (dd >= minD || dd < 1e-6) continue
        const carrier = carrierIdx(t)
        if (A.i === carrier || B.i === carrier) continue // defenders: that is a tackle; teammates: the runner slips past
        const movA = A.mode === 'free' && !holding(A) ? 1 : 0, movB = B.mode === 'free' && !holding(B) ? 1 : 0
        if (movA + movB === 0) continue
        const push = mul(norm(sub(A.p, B.p)), (minD - dd) / (movA + movB))
        if (movA) A.p = add(A.p, push)
        if (movB) B.p = sub(B.p, push)
      }
    }
    for (const a of agents) a.p.x = clamp(a.p.x, -HALF_W - 3, HALF_W + 3)
    // no teleporting: nobody moves faster than his position allows (pre-snap motion and post-snap)
    if (!preSnap || f > 0) for (const a of agents) {
      const step = dist(a.p, a.prev)
      const maxStep = (a.down ? 7 : maxSpeedFor(a.pl.pos, a.top)) * DT
      if (step > maxStep) a.p = add(a.prev, mul(sub(a.p, a.prev), maxStep / step))
    }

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
          // carrier and tackler are carried a step together in the hit direction, then stop on their feet
          const slide = mul(dir, Math.min(2.5, 1 + len(c.v) * 0.15))
          c.v = slide
          d.v = slide
          whistle = t; tail = 1.6
        }
      }
      const running = car >= 0 && len(agents[car].v) > 2.5
      if (whistle === Infinity && ((t >= maxTime && !running) || t >= hardTime)) { whistle = t; tail = 0.5; events.push({ t, kind: 'end' }) }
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
      else if (sp > 0.6 && a.mode === 'path' && a.act?.kind === 'block' && ['pull', 'trap'].includes(a.act.block ?? '') && a.v.y < 0)
        // a puller's depth step: hips open to the play side, shoulders stay square-ish to the line, never turned to his own goal line
        face = headingOf({ x: a.v.x || 1e-3, y: Math.max(a.v.y, -0.35 * Math.abs(a.v.x)) })
      else if (sp > 0.6) face = headingOf(a.v)
      else if (a.team === 'D') face = headingOf(sub(ball.pos, a.p))
      else face = a.heading
      if (a.mode === 'stance' && !(a.team === 'D' && sp > 2.5)) face = a.team === 'O' ? 0 : Math.PI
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
        (a.mode === 'engaged' || a.assist >= 0 ? FLAG.engaged : 0) | (a.down || t < a.downUntil ? FLAG.down : 0) |
        (a.mode === 'path' && a.act?.kind === 'block' && (a.act.block === 'pull' || a.act.block === 'trap') ? FLAG.pull : 0) |
        (a.blk?.kind === 'pass' && a.isOL && a.mode !== 'engaged' && t > 0 && t < 3.5 ? FLAG.passSet : 0) | (holderNow === a && ball.mode === 'held' && t > 0 ? FLAG.carrier : 0) |
        (a.backpedal ? FLAG.backpedal : 0) | ((a.mode === 'stance' || (preSnap && a.mode !== 'path')) && sp < 0.4 ? FLAG.stance : 0) | (a.motionPre ? FLAG.inMotion : 0)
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
    man: [...manOf.entries()].map(([d, r]) => ({ d, r })), key: readDef >= 0 ? readDef : pitchKey,
    frames: framesBuf.slice(0, frameCount * n * STRIDE), ball: ballBuf.slice(0, frameCount * BALL_STRIDE),
    events, tackle, result, los,
    blocks, read: { run: runKey, passRevealT }, option, formation: info,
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
