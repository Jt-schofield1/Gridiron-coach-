/**
 * Animation tracks baked from a simulation (pure, deterministic, no three.js).
 *
 * The sim gives positions / headings / flags at 60 Hz. Here every player gets, per frame:
 * blend weights for each clip, the phase of each gait cycle (advanced by distance travelled /
 * the clip's stride, so planted feet stay put), trunk lean from acceleration, roll into cuts, crouch / pitch for backpedals, pass sets and blocks,
 * head yaw toward the ball, and arm overlays (carry, catch, throw, handoff pocket, block hands).
 * Baking from frame 0 makes scrubbing exact: any time t reads the same pose.
 */
import { GAITS, bodyScale, forwardBlend } from './gait'
import { BALL_STRIDE, FLAG, STRIDE, type SimResult } from '../sim'
import { findExchanges } from './hands'

export const CH = {
  idle: 0, walk: 1, jog: 2, run: 3, sprint: 4, back: 5, shufL: 6, shufR: 7, ready: 8, drive: 9, stance: 10, wrap: 11, laid: 12,
  phFwd: 13, phBack: 14, phShufL: 15, phShufR: 16, phDrive: 17,
  stanceId: 18, roll: 19, carry: 20, catchHigh: 21, catchLow: 22, throwU: 23, pocket: 24, punch: 25, loaded: 26,
  headYaw: 27,
  /** handoff pocket: +1 left arm on top (giver on my left), -1 mirrored */
  carrySide: 28, chest: 29,
  /** hips lowered (metres, legs bend through foot IK) and extra forward pitch of the trunk (deg) */
  crouch: 30, pitch: 31,
  /** stride warp of the active gait (1 = as captured; >1 longer steps) */
  warp: 32,
} as const
export const NCH = 33
/** blend-weight channels (normalised to sum 1) */
export const WEIGHT_CH = [CH.idle, CH.walk, CH.jog, CH.run, CH.sprint, CH.back, CH.shufL, CH.shufR, CH.ready, CH.drive, CH.stance, CH.wrap, CH.laid] as const
export const STANCE_IDS = ['three', 'threeL', 'wr', 'lb', 'db', 'qbUnder', 'qbGun', 'rb'] as const
export type StanceName = (typeof STANCE_IDS)[number]

/** mocap throw (CMU 33_01): ball released this long into the clip, clip length (s) */
export const THROW_RELEASE = 0.65
export const THROW_LEN = 1.1

const LINE = ['LT', 'LG', 'C', 'RG', 'RT', 'T', 'G']
const DLINE = ['DT', 'NT', 'DE']
const LB = ['MLB', 'LB', 'ILB', 'OLB', 'WLB', 'SLB', 'MIKE', 'WILL', 'SAM']
const DB = ['CB', 'FS', 'SS', 'S', 'NB', 'NICKEL', 'DB']
const BACKS = ['RB', 'HB', 'FB', 'TB']

/** Which stance a player takes before the snap. */
export function stanceFor(pos: string, team: 'O' | 'D', at: { x: number; y: number }): StanceName {
  const p = pos.toUpperCase()
  if (team === 'O') {
    if (LINE.includes(p)) return 'three'
    if (p === 'QB') return at.y > -2.2 ? 'qbUnder' : 'qbGun'
    if (BACKS.includes(p)) return 'rb'
    if ((p === 'TE' || p === 'Y') && Math.abs(at.x) < 8 && at.y > -1.3) return at.x < 0 ? 'threeL' : 'three'
    return 'wr'
  }
  if (DLINE.includes(p)) return at.x > 0 ? 'threeL' : 'three'
  if (LB.includes(p)) return at.y < 2 && Math.abs(at.x) > 5 ? 'wr' : 'lb'
  if (DB.includes(p)) return 'db'
  return 'lb'
}

const clamp = (v: number, a: number, b: number) => Math.max(a, Math.min(b, v))
const wrap = (a: number) => {
  while (a > Math.PI) a -= 2 * Math.PI
  while (a < -Math.PI) a += 2 * Math.PI
  return a
}

export interface AnimTracks {
  /** frames * players * NCH */
  data: Float32Array
  n: number
  frames: number
}

export function bakeAnimTracks(sim: SimResult): AnimTracks {
  const n = sim.players.length
  const F = sim.frameCount
  const dt = sim.dt
  const data = new Float32Array(F * n * NCH)
  const fr = sim.frames
  const S = STRIDE
  const passes = sim.events.filter((e) => e.kind === 'pass')
  const handoffs = sim.events.filter((e) => e.kind === 'handoff' || e.kind === 'pitch')
  const catches = sim.events.filter((e) => e.kind === 'catch' || e.kind === 'incomplete' || e.kind === 'interception')
  const tackle = sim.tackle
  const snapEx = findExchanges(sim).find((x) => x.kind === 'snap')
  const at = (f: number, i: number, k: number) => fr[(f * n + i) * S + k]
  const smoothK = 1 - Math.exp(-dt / 0.09)

  for (let i = 0; i < n; i++) {
    const pl = sim.players[i]
    const scale = bodyScale(pl.pos, pl.key)
    const stance = STANCE_IDS.indexOf(stanceFor(pl.pos, pl.team, pl.start))
    const isOL = LINE.includes(pl.pos.toUpperCase())
    const myPass = passes.find((e) => e.a === i)
    const toMe = passes.find((e) => e.b === i)
    const land = toMe ? catches.find((e) => e.t >= toMe.t) : undefined
    const myHandoff = handoffs.find((e) => e.b === i)
    const myGive = handoffs.find((e) => e.a === i)
    const isQB = pl.pos.toUpperCase() === 'QB'
    const snapT = sim.events.find((e) => e.kind === 'snap')?.t ?? 0
    const w = new Float32Array(WEIGHT_CH.length)
    let ph = [0, 0, 0, 0, 0]
    let crouch = 0, pitch = 0, warp = 1
    let roll = 0, carry = 0, catchHi = 0, catchLo = 0, pocket = 0, punch = 0, loaded = 0, headYaw = 0, chest = 0
    let prevHeading = at(0, i, 2)
    // handoff pocket side: +1 = the giver is on my left (left arm on top), -1 = on my right
    let pocketSide = 1
    if (myHandoff && myHandoff.a !== undefined) {
      const fh = clamp(Math.round((myHandoff.t - sim.tStart) / dt), 0, F - 1)
      const hh = at(fh, i, 2)
      const dx = at(fh, myHandoff.a, 0) - at(fh, i, 0), dy = at(fh, myHandoff.a, 1) - at(fh, i, 1)
      pocketSide = dx * Math.cos(hh) - dy * Math.sin(hh) > 0 ? -1 : 1
    }
    for (let f = 0; f < F; f++) {
      const t = sim.tStart + f * dt
      const f0 = Math.max(0, f - 1), f1 = Math.min(F - 1, f + 1)
      const span = (f1 - f0) * dt || dt
      const vx = (at(f1, i, 0) - at(f0, i, 0)) / span
      const vy = (at(f1, i, 1) - at(f0, i, 1)) / span
      const h = at(f, i, 2)
      const flags = at(f, i, 5)
      const sp = Math.hypot(vx, vy)
      const fwd = vx * Math.sin(h) + vy * Math.cos(h)
      const lat = vx * Math.cos(h) - vy * Math.sin(h) // + = toward the player's right
      // acceleration (trunk lean on the drive phase): from the speeds a few frames apart
      const fa = Math.max(0, f - 4), fb = Math.min(F - 1, f + 4)
      const sA = Math.hypot(at(Math.min(F - 1, fa + 1), i, 0) - at(fa, i, 0), at(Math.min(F - 1, fa + 1), i, 1) - at(fa, i, 1)) / dt
      const sB = Math.hypot(at(fb, i, 0) - at(Math.max(0, fb - 1), i, 0), at(fb, i, 1) - at(Math.max(0, fb - 1), i, 1)) / dt
      const acc = (sB - sA) / Math.max(dt, (fb - fa) * dt)
      const omega = wrap(h - prevHeading) / dt
      prevHeading = h

      // ---- target weights
      const tw = new Float32Array(WEIGHT_CH.length)
      const set = (ch: number, v: number) => { tw[WEIGHT_CH.indexOf(ch as (typeof WEIGHT_CH)[number])] += v }
      const down = (flags & FLAG.down) !== 0
      const isTackler = tackle && tackle.tackler === i && t >= tackle.t
      const athletic = !BACKS.includes(pl.pos.toUpperCase()) && pl.pos.toUpperCase() !== 'QB' && !['WR', 'X', 'Z', 'SL', 'TE', 'Y', 'H', 'F'].includes(pl.pos.toUpperCase())
      const passSet = (flags & FLAG.passSet) !== 0 || (isOL && fwd < -0.3 && sp < 4)
      let tCrouch = 0, tPitch = 0, tWarp = 1
      // the snapper stays down in his stance until the ball is out of his hand
      // (and a QB under center rides the center with his hands until it arrives)
      const snapping = snapEx && (snapEx.a === i || (snapEx.b === i && !snapEx.gun)) && t >= snapEx.t0 && t < snapEx.t1 + 0.03
      // the tackle is a wrap-up on the feet: the tackler drives through with his arms around the ball carrier,
      // the carrier braces with the ball tucked; nobody falls (a teaching view, not a physics show)
      if (down) { if (isTackler) set(CH.wrap, 1); else { set(CH.ready, 1); tCrouch = 0.12; tPitch = 16 } }
      else if (flags & FLAG.stance || snapping) set(CH.stance, 1)
      else if (flags & FLAG.engaged) {
        // blocking / shedding: short choppy steps under a low, forward-leaning trunk, hands inside
        set(CH.drive, 1); tCrouch = isOL || DLINE.includes(pl.pos.toUpperCase()) ? 0.2 : 0.12; tPitch = 26
      } else if (sp < 0.35) {
        set(athletic || passSet ? CH.ready : CH.idle, 1)
        if (passSet) { tCrouch = 0.08; tPitch = -6 }
      } else if (passSet) {
        // pass set: kick and slide back, butt down, chest up, hands loaded
        set(CH.back, 1); tCrouch = 0.14; tPitch = -4
        tWarp = Math.min(1.6, Math.max(1, Math.sqrt(sp / (GAITS.backpedal.speed * scale))))
      } else if (fwd < -0.4 && -fwd >= Math.abs(lat) * 0.8) {
        // backpedal: the captured backward run, lowered and tipped forward (chin over the toes)
        set(CH.back, 1); tCrouch = 0.1; tPitch = 16
        tWarp = Math.min(2.5, Math.max(1, Math.sqrt(-fwd / (GAITS.backpedal.speed * scale))))
      } else if (Math.abs(lat) > Math.abs(fwd) && sp < 5.5) {
        set(lat > 0 ? CH.shufR : CH.shufL, 1)
        tWarp = Math.min(1.6, Math.max(1, Math.sqrt(Math.abs(lat) / (GAITS.shuffleL.speed * scale))))
      } else {
        const b = forwardBlend(sp, scale)
        set(CH.idle, b.idle); set(CH.walk, b.walk); set(CH.jog, b.jog); set(CH.run, b.run); set(CH.sprint, b.sprint)
        tWarp = b.warp
        // drive phase: the trunk leans into hard acceleration (first steps off the ball)
        tPitch = clamp(acc * 1.3, 0, 16)
      }
      // linemen fire out low off the snap: pads under the opponent's, hands up ready to strike
      const isDL = DLINE.includes(pl.pos.toUpperCase())
      const fireOut = (isOL || isDL) && t > snapT && t < snapT + 1.2 && !passSet && !down && !(flags & (FLAG.engaged | FLAG.stance))
      if (fireOut) { tCrouch = Math.max(tCrouch, 0.16); tPitch = Math.max(tPitch, 30) }
      crouch += (tCrouch - crouch) * smoothK
      pitch += (tPitch - pitch) * smoothK
      warp += (tWarp - warp) * smoothK
      // snap into / out of the stance instantly at the snap; otherwise blend
      const k = f === 0 || (flags & FLAG.stance) ? 1 : smoothK * (down ? 2 : 1)
      for (let c = 0; c < w.length; c++) w[c] += (tw[c] - w[c]) * Math.min(1, k)

      // ---- phases (distance / stride, per gait); warped strides cover more ground per cycle
      const fb2 = forwardBlend(sp, scale)
      ph[0] = (ph[0] + (Math.max(0, fwd) * dt) / fb2.cycle) % 1
      ph[1] = (ph[1] + (Math.max(0, passSet ? sp : -fwd) * dt) / (GAITS.backpedal.cycle * scale * warp)) % 1
      ph[2] = (ph[2] + (Math.max(0, -lat) * dt) / (GAITS.shuffleL.cycle * scale * warp)) % 1
      ph[3] = (ph[3] + (Math.max(0, lat) * dt) / (GAITS.shuffleR.cycle * scale * warp)) % 1
      // engaged: about 1.6 choppy cycles a second whatever the pair is doing
      ph[4] = (ph[4] + Math.max(1.6 * dt, (sp * dt) / (GAITS.jog.cycle * 0.5))) % 1

      // ---- roll into cuts (centripetal lean, applied at the hips by the renderer)
      const tRoll = clamp((Math.atan2(sp * omega, 10.7) * 180) / Math.PI, -24, 24)
      roll += (tRoll - roll) * smoothK

      // ---- overlays
      const carrier = (flags & FLAG.carrier) !== 0
      // mocap throw: release ~0.65 s into the 1.1 s clip
      const throwing = myPass && t >= myPass.t - THROW_RELEASE && t < myPass.t - THROW_RELEASE + THROW_LEN
      // QB: two hands on the ball at the belly until he throws / gives / tucks it to run (or keeps them
      // there empty for the carry-out fake after a handoff)
      const holdChest = isQB && (carrier
        ? myPass ? t < myPass.t - THROW_RELEASE : myGive ? true : t < snapT + 0.9
        : myGive !== undefined && myGive.kind === 'handoff' && t > myGive.t && t < myGive.t + 0.22 + 0.75)
      // handoff receiver: arms stay in the pocket / clamp until the ball is secured, then tuck
      const securing = myHandoff && myHandoff.kind === 'handoff' && t < myHandoff.t + 0.22 + 0.2
      const tgtCarry = carrier && !myPass && !holdChest && !securing ? 1 : 0
      carry += (tgtCarry - carry) * smoothK * 1.5
      // (two hands go on the ball the moment it arrives: the hands IK holds it, no ramp from the tuck)
      chest = holdChest ? 1 : chest - chest * smoothK * 1.5
      const inWin = toMe && land && t > land.t - 0.45 && t < land.t + 0.15
      const ballZ = land ? sim.ball[Math.round((land.t - sim.tStart) / dt) * BALL_STRIDE + 2] : 1.2
      const tHi = inWin && ballZ > 1.55 ? 1 : 0
      const tLo = inWin && ballZ <= 1.55 ? 1 : 0
      catchHi += (tHi - catchHi) * smoothK * 1.5
      catchLo += (tLo - catchLo) * smoothK * 1.5
      const tPocket = myHandoff && myHandoff.kind === 'handoff' && t > myHandoff.t - 0.5 && t < myHandoff.t + 0.22 + 0.25 ? 1 : 0
      pocket += (tPocket - pocket) * smoothK * 1.5
      punch += ((flags & FLAG.engaged ? 1 : fireOut ? 0.6 : 0) - punch) * smoothK
      loaded += ((passSet && !(flags & FLAG.engaged) ? 1 : 0) - loaded) * smoothK
      // head: look at the ball (within neck range)
      const bf = f * BALL_STRIDE
      const bx = sim.ball[bf] - at(f, i, 0), by = sim.ball[bf + 1] - at(f, i, 1)
      let tYaw = 0
      if (!(flags & FLAG.stance) && !carrier && !down && Math.hypot(bx, by) > 1) tYaw = clamp((wrap(Math.atan2(bx, by) - h) * 180) / Math.PI, -65, 65)
      headYaw += (tYaw - headYaw) * smoothK

      // ---- write (weights normalised to 1)
      const o = (f * n + i) * NCH
      let sum = 0
      for (let c = 0; c < w.length; c++) sum += w[c]
      for (let c = 0; c < w.length; c++) data[o + WEIGHT_CH[c]] = sum > 1e-6 ? w[c] / sum : 0
      data[o + CH.phFwd] = ph[0]; data[o + CH.phBack] = ph[1]; data[o + CH.phShufL] = ph[2]; data[o + CH.phShufR] = ph[3]; data[o + CH.phDrive] = ph[4]
      data[o + CH.stanceId] = stance
      data[o + CH.roll] = roll
      data[o + CH.crouch] = crouch
      data[o + CH.pitch] = pitch
      data[o + CH.warp] = warp
      data[o + CH.carry] = carry
      data[o + CH.catchHigh] = catchHi
      data[o + CH.catchLow] = catchLo
      data[o + CH.throwU] = throwing ? (t - (myPass!.t - THROW_RELEASE)) / THROW_LEN : -1
      data[o + CH.pocket] = pocket
      data[o + CH.punch] = punch
      data[o + CH.loaded] = loaded
      data[o + CH.headYaw] = headYaw
      data[o + CH.carrySide] = pocketSide
      data[o + CH.chest] = chest
    }
    void ph
    ph = []
  }
  return { data, n, frames: F }
}

/** Read one player's channels at time t (linear between frames; phases wrap). */
export function readTrack(tr: AnimTracks, sim: SimResult, i: number, t: number, out: Float32Array): Float32Array {
  const fi = clamp((t - sim.tStart) / sim.dt, 0, tr.frames - 1)
  const f0 = Math.floor(fi), f1 = Math.min(tr.frames - 1, f0 + 1), w = fi - f0
  const a = (f0 * tr.n + i) * NCH, b = (f1 * tr.n + i) * NCH
  const D = tr.data
  for (let c = 0; c < NCH; c++) {
    let d = D[b + c] - D[a + c]
    if (c >= CH.phFwd && c <= CH.phDrive) { if (d < -0.5) d += 1; if (d > 0.5) d -= 1; out[c] = (D[a + c] + d * w + 1) % 1 }
    else if (c === CH.stanceId || c === CH.throwU) out[c] = w < 0.5 ? D[a + c] : D[b + c]
    else out[c] = D[a + c] + d * w
  }
  return out
}
