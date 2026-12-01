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
  kind: 'snap' | 'handoff' | 'pitch'
  /** giver / receiver player index */
  a: number
  b: number
  /** ball leaves the giver / is in the receiver's hands (s) */
  t0: number
  t1: number
  /** shotgun / pistol snap (ball travels through the air) */
  gun: boolean
}

/** Every snap, handoff and pitch, with the time the receiver actually has the ball. */
export function findExchanges(sim: SimResult): Exchange[] {
  const out: Exchange[] = []
  for (const e of sim.events) {
    if (e.kind !== 'snap' && e.kind !== 'handoff' && e.kind !== 'pitch') continue
    if (e.a === undefined || e.b === undefined) continue
    let f = Math.max(0, Math.round((e.t - sim.tStart) / sim.dt))
    while (f < sim.frameCount - 1 && sim.ball[f * BALL_STRIDE + 3] !== e.b) f++
    const t1 = sim.tStart + f * sim.dt
    const A = sim.players[e.a].start, B = sim.players[e.b].start
    const gun = e.kind === 'snap' && Math.hypot(A.x - B.x, A.y - B.y) > 2.5
    out.push({ kind: e.kind, a: e.a, b: e.b, t0: e.t, t1: Math.max(t1, e.t + 1e-3), gun })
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
export interface Anchor { p: number; k: AnchorKind }
/**
 * top: one hand on top of the ball (center). stack: under center, right hand up, left hand under it.
 * sides: two hands on either side (QB carry / mesh / catch). clamp: receiving a handoff, inside hand on
 * top of the ball and outside hand under it.
 */
export type GripStyle = 'top' | 'stack' | 'sides' | 'clamp'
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
  /** the gun snap's landing correction weight / when the sim ball lands */
  tLand: number
  grips: Grip[]
}

export const newPlan = (): BallPlan => ({
  active: false, from: { p: -1, k: 'spot' }, to: { p: -1, k: 'spot' }, u: 0, lift: 0, gunFlight: false, tLand: 0, grips: [],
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

function set(out: BallPlan, from: Anchor, to: Anchor, u: number, lift = 0) {
  out.active = true
  out.from.p = from.p; out.from.k = from.k
  out.to.p = to.p; out.to.k = to.k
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
  const h = xs.find((x) => x !== s && x.a === Q && x.t0 >= s.t0)
  const meshT = h ? Math.max(s.t1, h.t0 - MESH_LEAD) : Infinity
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
