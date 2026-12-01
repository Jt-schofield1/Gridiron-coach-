/**
 * Gait constants shared by the simulation and the character renderer (pure, no three.js).
 *
 * Stride numbers come from the motion-capture clips in src/sim3d/assets/athlete.glb
 * (scripts/mocap/build-motions.mjs writes athlete.motions.json; src/sim3d/rig/foot.test.ts checks them): the speed at which the
 * planted foot sweeps backwards and the distance covered by one full cycle (two steps).
 * Playing a clip at `speed / cycleLength` cycles per second keeps the planted foot still.
 * All distances in YARDS for a body scale of 1 (1.83 m athlete).
 */

import MOTIONS from '../assets/athlete.motions.json'

export interface Gait {
  /** natural ground speed of the clip, yd/s */
  speed: number
  /** distance per full cycle (two steps), yd */
  cycle: number
}

const M = 1 / 0.9144

/** Authored cycles (still used by the stance / tackle clips in clips.ts). */
export const STEP = { backpedal: 0.5, shuffle: 0.36, kickslide: 0.36 }

/** Motion-capture loop metadata written by scripts/mocap/build-motions.mjs (metres, seconds). */
export interface MotionMeta { take: string; duration: number; loop: boolean; velocity?: number[]; speed?: number; cycle?: number }
export const MOTION = MOTIONS as unknown as Record<string, MotionMeta>
const mc = (name: string): Gait => ({ speed: MOTION[name].speed! * M, cycle: MOTION[name].cycle! * M })

export const GAITS = {
  /** UAL walk (CC0) */
  walk: { speed: 0.95 * M, cycle: 0.95 * 1.333 * M },
  /** CMU mocap loops, every one cut from a left-foot strike to the next, so their phases line up */
  jog: mc('mc_jog'),
  run: mc('mc_run'),
  sprint: mc('mc_sprint'),
  /** 100STYLE backward run (CC BY 4.0) */
  backpedal: mc('mc_backpedal'),
  /** CMU defensive slides */
  shuffleL: mc('mc_shuffleL'),
  shuffleR: mc('mc_shuffleR'),
  /** UAL Push_Loop: measured planted-foot sweep */
  drive: { speed: 1.076 / 2.667, cycle: 1.076 },
} as const satisfies Record<string, Gait>

export type GaitId = keyof typeof GAITS

/**
 * Forward locomotion blend for a ground speed (yd/s): weights for idle/walk/jog/run/sprint and
 * the cycle length of the blend, so the stride phase can be advanced by distance / cycle.
 * Above the sprint clip's own speed the stride lengthens (stride warping in the renderer) and the
 * cadence rises, split evenly, the way real sprinters gain speed.
 */
export function forwardBlend(speed: number, scale = 1): { idle: number; walk: number; jog: number; run: number; sprint: number; cycle: number; warp: number } {
  const s = Math.max(0, speed) / scale
  const w = GAITS.walk, j = GAITS.jog, r = GAITS.run, p = GAITS.sprint
  let idle = 0, walk = 0, jog = 0, run = 0, sprint = 0
  if (s < 0.25) idle = 1
  else if (s < w.speed) { walk = (s - 0.25) / (w.speed - 0.25); idle = 1 - walk }
  else if (s < j.speed) { jog = (s - w.speed) / (j.speed - w.speed); walk = 1 - jog }
  else if (s < r.speed) { run = (s - j.speed) / (r.speed - j.speed); jog = 1 - run }
  else if (s < p.speed) { sprint = (s - r.speed) / (p.speed - r.speed); run = 1 - sprint }
  else sprint = 1
  // stride warp: >1 lengthens steps (feet reach further) past the sprint clip's speed
  const warp = s > p.speed ? Math.sqrt(s / p.speed) : s < w.speed && s > 0.25 ? 1 : 1
  const cycle = ((idle + walk) * w.cycle + jog * j.cycle + run * r.cycle + sprint * p.cycle * warp) * scale
  return { idle, walk, jog, run, sprint, cycle, warp }
}

/** Body scale (height) by position: linemen a touch taller, DBs/WRs a touch lighter-framed. */
export function bodyScale(pos: string, key = ''): number {
  const p = pos.toUpperCase()
  let h = 1.0
  if (['LT', 'LG', 'C', 'RG', 'RT', 'T', 'G', 'DT', 'NT', 'DE'].includes(p)) h = 1.04
  else if (['TE', 'Y', 'QB', 'OLB', 'SLB'].includes(p)) h = 1.03
  else if (['RB', 'HB', 'CB', 'NB'].includes(p)) h = 0.97
  // small deterministic variation so a line doesn't look cloned
  let x = 0
  for (let i = 0; i < key.length; i++) x = (x * 31 + key.charCodeAt(i)) >>> 0
  return h * (0.985 + ((x % 1000) / 1000) * 0.03)
}

/** Torso / limb bulk (girth multiplier) by position. */
export function bodyBulk(pos: string): number {
  const p = pos.toUpperCase()
  if (['LT', 'LG', 'C', 'RG', 'RT', 'T', 'G', 'DT', 'NT'].includes(p)) return 1.0
  if (['DE', 'TE', 'Y', 'FB'].includes(p)) return 0.72
  if (['MLB', 'LB', 'ILB', 'OLB', 'WLB', 'SLB', 'QB', 'SS'].includes(p)) return 0.55
  if (['RB', 'HB'].includes(p)) return 0.5
  return 0.38
}
