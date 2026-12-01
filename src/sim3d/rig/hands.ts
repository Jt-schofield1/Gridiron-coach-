/**
 * Ball exchanges, hand to hand (pure timeline, no three.js).
 *
 * The sim moves the ball as a point (snap = a short flight from the spot to the QB, handoff = a 0.22 s
 * "flight" into the back). Real football is hands: the center's hand is on the ball before the snap and
 * lifts it with a quarter turn into the QB's stacked hands under center (0.15–0.25 s); a shotgun snap
 * spirals into the QB's hands at the chest; the QB secures it in two hands, then rides it into the
 * back's pocket (inside arm up, bottom arm across the belt) and pulls his empty hands back to his belly
 * for the carry-out fake while the back clamps and tucks it.
 *
 * `planAt` says, for a time t, where the ball should be (as a blend between two body anchors) and whose
 * hands grip it with which grip. The renderer turns anchors into world points from the animated
 * skeletons and drives the arms there with IK, so the ball never floats between players.
 */
import { BALL_STRIDE, FLAG, STRIDE, type SimResult } from '../sim'

export interface Exchange {
  kind: 'snap' | 'handoff' | 'pitch' | 'pass' | 'breakup'
  /** giver / receiver player index */
  a: number
  b: number
  /** ball leaves the giver / is in the receiver's hands (s) */
  t0: number
  t1: number
  /** shotgun / pistol snap (ball travels through the air) */
  gun: boolean
  /** the receiver ends up with the ball (false: incomplete / broken up / intercepted) */
  done: boolean
}

/** Every snap, handoff, pitch and pass, with the time the receiver actually has the ball. */
export function findExchanges(sim: SimResult): Exchange[] {
  const out: Exchange[] = []
  for (const e of sim.events) {
    if (e.kind === 'breakup' && e.a !== undefined && e.b !== undefined) {
      // a = the defender who knocks it away from receiver b
      out.push({ kind: 'breakup', a: e.a, b: e.b, t0: e.t - 0.3, t1: e.t, gun: false, done: false })
      continue
    }
    if (e.kind !== 'snap' && e.kind !== 'handoff' && e.kind !== 'pitch' && e.kind !== 'pass') continue
    if (e.a === undefined || e.b === undefined) continue
    let f = Math.max(0, Math.round((e.t - sim.tStart) / sim.dt))
    // a pass is caught by whoever ends up with it (the receiver, or a defender who intercepts it)
    const got = (h: number) => (e.kind === 'pass' ? h >= 0 && h !== e.a : h === e.b)
    while (f < sim.frameCount - 1 && !got(sim.ball[f * BALL_STRIDE + 3])) f++
    const rcv = e.kind === 'pass' && got(sim.ball[f * BALL_STRIDE + 3]) ? sim.ball[f * BALL_STRIDE + 3] : e.b
    const t1 = sim.tStart + f * sim.dt
    const A = sim.players[e.a].start, B = sim.players[e.b].start
    const gun = e.kind === 'snap' && Math.hypot(A.x - B.x, A.y - B.y) > 2.5
    const done = got(sim.ball[f * BALL_STRIDE + 3])
    out.push({ kind: e.kind, a: e.a, b: rcv, t0: e.t, t1: Math.max(t1, e.t + 1e-3), gun, done })
  }
  return out
}

/** Body-relative places the ball can be (resolved by the renderer from the posed skeleton). */
export type AnchorKind =
  | 'spot' // on the turf at the sim's spot, laces up, nose downfield
  | 'under' // under center: at the QB's stacked hands, under the center's seat
  | 'chest' // two hands at the chest / belly
  | 'belly' // in the pocket, across the belt
  | 'carry' // whatever the arm overlay holds (tuck / throwing hand): the rig's ball anchor
  | 'flight' // the sim's ball position (in the air)
  | 'toss' // pitch release: both hands extended low toward player `o`
  | 'hands' // catching: hands out in front of the face mask
export interface Anchor { p: number; k: AnchorKind; o?: number }
/**
 * top: one hand on top of the ball (center). stack: under center, right hand up, left hand under it.
 * sides: two hands on either side (QB carry / mesh / catch). clamp: receiving a handoff, inside hand on
 * top of the ball and outside hand under it. swat: a defender's near hand punches through the ball.
 */
export type GripStyle = 'top' | 'stack' | 'sides' | 'clamp' | 'swat'
export interface Grip { p: number; style: GripStyle; w: number; at: Anchor | null }

export interface BallPlan {
  /** no override: the renderer keeps the ball where the rig / sim put it */
  active: boolean
  from: Anchor
  to: Anchor
  /** 0..1 blend from -> to */
  u: number
  /** extra height at mid-blend (yards) */
  lift: number
  /** shotgun snap in the air: position = sim flight, corrected to land in the QB's hands */
  gunFlight: boolean
  /** when the sim ball lands (the in-flight correction pulls it into the `to` anchor by then) */
  tLand: number
  /** when the flight left `from` (a non-'flight' `from` is blended out over the first part of the flight) */
  tFrom: number
  grips: Grip[]
}

export const newPlan = (): BallPlan => ({
  active: false, from: { p: -1, k: 'spot' }, to: { p: -1, k: 'spot' }, u: 0, lift: 0, gunFlight: false, tLand: 0, tFrom: 0, grips: [],
})

const clamp01 = (x: number) => (x < 0 ? 0 : x > 1 ? 1 : x)
export const smooth = (x: number) => { const c = clamp01(x); return c * c * (3 - 2 * c) }

/** QB extends the ball this long before the sim's exchange starts (the ride). */
export const MESH_LEAD = 0.12
/** under-center QB brings the ball from the center's seat to his belly */
export const SECURE = 0.25
/** receiver clamps, then tucks the ball away over this long */
export const TUCK = 0.4
/** QB's empty hands stay at his belly (carry-out fake) this long after the give */
export const FAKE = 0.75
/** QB's pitch: both hands swing the ball out toward the back this long before it leaves them */
export const PITCH_WIND = 0.16
/** receiver's hands reach for a pass / pitch this long before it arrives */
export const CATCH_LEAD = 0.3

function set(out: BallPlan, from: Anchor, to: Anchor, u: number, lift = 0) {
  out.active = true
  out.from.p = from.p; out.from.k = from.k; out.from.o = from.o
  out.to.p = to.p; out.to.k = to.k; out.to.o = to.o
  out.u = u
  out.lift = lift
}
function grip(out: BallPlan, p: number, style: GripStyle, w: number, at: Anchor | null = null) {
  if (w > 0.001 && p >= 0) out.grips.push({ p, style, w: Math.min(1, w), at })
}

/**
 * Ball and hands at time t.
 * @param holder sim holder at t (-1 in the air / on the spot)
 * @param chestW weight of the two-hand chest carry for a player (animation channel)
 */
export function planAt(xs: Exchange[], t: number, holder: number, chestW: (i: number) => number, out: BallPlan): BallPlan {
  out.active = false
  out.gunFlight = false
  out.grips.length = 0
  const s = xs.find((x) => x.kind === 'snap')
  if (!s) return out
  const C = s.a, Q = s.b
  // ---- before the snap: ball on the spot, the center's hand on it, the QB's hands under the center
  if (t < s.t0) {
    set(out, { p: C, k: 'spot' }, { p: C, k: 'spot' }, 0)
    grip(out, C, 'top', 1)
    if (!s.gun) grip(out, Q, 'stack', 1, { p: Q, k: 'under' })
    return out
  }
  // ---- the snap
  if (t < s.t1) {
    const u = (t - s.t0) / (s.t1 - s.t0)
    if (s.gun) {
      set(out, { p: C, k: 'flight' }, { p: Q, k: 'chest' }, smooth(u))
      out.gunFlight = true
      out.tLand = s.t1
      grip(out, C, 'top', 1 - u / 0.25) // follow-through, then the hand comes off
      grip(out, Q, 'sides', smooth((u - 0.35) / 0.5)) // hands reach for it
    } else {
      // center lifts it up and back with a quarter turn into the QB's top hand
      set(out, { p: C, k: 'spot' }, { p: Q, k: 'under' }, smooth(u), 0.04)
      grip(out, C, 'top', 1 - smooth((u - 0.15) / 0.4)) // the hand goes with it between his legs, then lets go
      grip(out, Q, 'stack', 1, { p: Q, k: 'under' })
    }
    return out
  }
  // ---- the QB's give (handoff / pitch), if any
  const h = xs.find((x) => (x.kind === 'handoff' || x.kind === 'pitch') && x.a === Q && x.t0 >= s.t0)
  const meshT = !h ? Infinity : h.kind === 'pitch' ? Math.max(s.t1, h.t0 - PITCH_WIND) : Math.max(s.t1, h.t0 - MESH_LEAD)
  // under center the QB secures the ball to his belly, unless the give comes first (quick trap / dive)
  const secureEnd = Math.min(s.t1 + SECURE, meshT)
  const quickGive = !s.gun && secureEnd - s.t1 < 0.08
  if (h && h.kind === 'handoff' && t >= meshT) {
    const R = h.b
    if (t < h.t1) {
      // the ride: two hands carry the ball from the belly into the back's pocket
      const u = smooth((t - meshT) / (h.t1 - meshT))
      set(out, { p: Q, k: quickGive ? 'under' : 'chest' }, { p: R, k: 'belly' }, u)
      grip(out, Q, 'sides', 1)
      grip(out, R, 'clamp', smooth((u - 0.55) / 0.45), { p: R, k: 'belly' })
      return out
    }
    if (t < h.t1 + FAKE) {
      // empty hands back to the belly: the carry-out fake
      const k = (t - h.t1) / FAKE
      grip(out, Q, 'sides', k < 0.7 ? 1 : 1 - (k - 0.7) / 0.3, { p: Q, k: 'chest' })
    }
    if (t < h.t1 + TUCK) {
      // the back clamps, then tucks it high and tight
      const u = smooth((t - h.t1 - 0.1) / (TUCK - 0.1))
      set(out, { p: R, k: 'belly' }, { p: R, k: 'carry' }, u)
      grip(out, R, 'clamp', 1 - u, { p: R, k: 'belly' })
      return out
    }
    return out
  }
  if (h && h.kind === 'pitch' && t >= meshT) {
    const R = h.b
    if (t < h.t0) {
      // two hands swing the ball off the belly and out toward the back (underhand toss)
      set(out, { p: Q, k: quickGive ? 'under' : 'chest' }, { p: Q, k: 'toss', o: R }, smooth((t - meshT) / (h.t0 - meshT)))
      grip(out, Q, 'sides', 1)
      return out
    }
    if (h.done && t < h.t1) {
      // in the air: leaves the QB's hands, lands in the back's hands; the QB's arms follow through
      const u = (t - h.t0) / (h.t1 - h.t0)
      set(out, { p: Q, k: 'toss', o: R }, { p: R, k: 'hands' }, smooth(u))
      out.gunFlight = true
      out.tLand = h.t1
      out.tFrom = h.t0
      grip(out, Q, 'sides', 1 - smooth((u - 0.1) / 0.6), { p: Q, k: 'toss', o: R })
      grip(out, R, 'sides', smooth((t - (h.t1 - CATCH_LEAD)) / (CATCH_LEAD * 0.8)), { p: R, k: 'hands' }) // hands set, ball comes into them
      return out
    }
    if (h.done && t < h.t1 + TUCK) return tuck(out, R, t - h.t1)
    if (!h.done) return out
  }
  // ---- a pass broken up: the defender's hand goes through the ball as it arrives (the receiver's hands are
  // up for it from the catch overlay)
  const bu = xs.find((x) => x.kind === 'breakup' && t >= x.t0 && t < x.t1 + 0.2)
  if (bu) {
    set(out, { p: bu.b, k: 'flight' }, { p: bu.b, k: 'flight' }, 0)
    // the receiver's hands are set for it, then drop when it's gone
    grip(out, bu.b, 'sides', t < bu.t1 ? smooth((t - bu.t0) / 0.2) : 1 - smooth((t - bu.t1) / 0.2), { p: bu.b, k: 'hands' })
    grip(out, bu.a, 'swat', t < bu.t1 ? smooth((t - bu.t0) / (bu.t1 - bu.t0 - 0.05)) : 1 - smooth((t - bu.t1) / 0.2))
    return out
  }
  // ---- a caught pass: the ball goes into the receiver's hands, then he tucks it
  const c = xs.find((x) => x.kind === 'pass' && x.done && t >= x.t1 - CATCH_LEAD && t < x.t1 + TUCK)
  if (c) {
    if (t < c.t1) {
      const u = smooth((t - (c.t1 - CATCH_LEAD)) / CATCH_LEAD)
      set(out, { p: c.b, k: 'flight' }, { p: c.b, k: 'hands' }, u)
      out.gunFlight = true
      out.tLand = c.t1
      grip(out, c.b, 'sides', smooth(((t - (c.t1 - CATCH_LEAD)) / CATCH_LEAD) * 1.6), { p: c.b, k: 'hands' })
      return out
    }
    return tuck(out, c.b, t - c.t1)
  }
  // ---- under center: secure the ball from the center's seat to the belly
  if (!s.gun && t < secureEnd && holder === Q) {
    set(out, { p: Q, k: 'under' }, { p: Q, k: 'chest' }, quickGive ? 0 : smooth((t - s.t1) / (secureEnd - s.t1)))
    grip(out, Q, 'sides', 1)
    return out
  }
  // ---- two-hand carry at the chest (QB before the give / throw); blends to the tuck or the throwing hand
  if (holder >= 0) {
    const w = chestW(holder)
    if (w > 0.001) {
      set(out, { p: holder, k: 'carry' }, { p: holder, k: 'chest' }, w)
      grip(out, holder, 'sides', w)
    }
  }
  return out
}

/** After a catch: hands on the ball out front, pull it in and tuck it away high and tight. */
function tuck(out: BallPlan, R: number, dt: number) {
  const u = smooth((dt - 0.06) / (TUCK - 0.06))
  set(out, { p: R, k: 'hands' }, { p: R, k: 'carry' }, u)
  grip(out, R, 'sides', 1 - u)
  return out
}

// ------------------------------------------------------------------ blocks: hands on the man

export interface Block {
  /** blocker / defender */
  o: number
  d: number
  t0: number
  t1: number
}

/** Every engagement (block) with the time it ends (shed, or the blocker is no longer engaged). */
export function findBlocks(sim: SimResult): Block[] {
  const out: Block[] = []
  const n = sim.players.length
  const engagedAt = (i: number, f: number) => (sim.frames[(f * n + i) * STRIDE + 5] & FLAG.engaged) !== 0
  for (const e of sim.events) {
    if (e.kind !== 'engage' || e.a === undefined || e.b === undefined) continue
    const shed = sim.events.find((x) => x.kind === 'shed' && x.a === e.a && x.b === e.b && x.t >= e.t)
    let f = Math.max(0, Math.round((e.t - sim.tStart) / sim.dt)) + 2
    while (f < sim.frameCount && engagedAt(e.a, f) && engagedAt(e.b, f)) f++
    const t1 = Math.min(shed ? shed.t : Infinity, sim.tStart + f * sim.dt)
    if (t1 - e.t > 0.05) out.push({ o: e.a, d: e.b, t0: e.t, t1 })
  }
  return out
}

/** Weight of a block's hands at time t: on over 0.12 s, off over 0.15 s. */
export function blockWeight(b: Block, t: number) {
  return smooth((t - b.t0) / 0.12) * smooth((b.t1 - t) / 0.15)
}
