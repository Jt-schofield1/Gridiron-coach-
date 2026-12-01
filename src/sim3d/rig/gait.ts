/**
 * Gait constants shared by the simulation and the character renderer (pure, no three.js).
 *
 * Stride numbers are measured from the clips in src/sim3d/assets/athlete.glb
 * (see scripts/build-athlete-glb.mjs and src/sim3d/rig/foot.test.ts): the speed at which the
 * planted foot sweeps backwards and the distance covered by one full cycle (two steps).
 * Playing a clip at `speed / cycleLength` cycles per second keeps the planted foot still.
 * All distances in YARDS for a body scale of 1 (1.83 m athlete).
 */

export interface Gait {
  /** natural ground speed of the clip, yd/s */
  speed: number
  /** distance per full cycle (two steps), yd */
  cycle: number
}

const M = 1 / 0.9144

/** Authored cycles: planted-foot travel per half cycle (metres); a full cycle is two steps. */
export const STEP = { backpedal: 0.5, shuffle: 0.36, kickslide: 0.36 }

export const GAITS = {
  walk: { speed: 0.95 * M, cycle: 0.95 * 1.333 * M },
  jog: { speed: 5.82 * M, cycle: 5.82 * 0.917 * M },
  sprint: { speed: 8.89 * M, cycle: 8.89 * 0.667 * M },
  /** authored cycles (src/sim3d/rig/clips.ts); cycle lengths are their foot sweep per cycle */
  backpedal: { speed: 4.5, cycle: 2 * STEP.backpedal * M },
  shuffle: { speed: 3, cycle: 2 * STEP.shuffle * M },
  /** measured: the kick foot can't quite reach its back target at this hip height */
  kickslide: { speed: 2, cycle: 0.69 },
  /** UAL Push_Loop: measured planted-foot sweep */
  drive: { speed: 1.076 / 2.667, cycle: 1.076 },
} as const satisfies Record<string, Gait>

export type GaitId = keyof typeof GAITS

/**
 * Forward locomotion blend for a ground speed (yd/s): weights for idle/walk/jog/sprint and the
 * cycle length of the blend, so the stride phase can be advanced by distance / cycle.
 */
export function forwardBlend(speed: number, scale = 1): { idle: number; walk: number; jog: number; sprint: number; cycle: number } {
  const s = Math.max(0, speed) / scale
  const w = GAITS.walk, j = GAITS.jog, r = GAITS.sprint
  let idle = 0, walk = 0, jog = 0, sprint = 0
  if (s < 0.25) idle = 1
  else if (s < w.speed) { walk = (s - 0.25) / (w.speed - 0.25); idle = 1 - walk }
  else if (s < j.speed) { jog = (s - w.speed) / (j.speed - w.speed); walk = 1 - jog }
  else if (s < r.speed) { sprint = (s - j.speed) / (r.speed - j.speed); jog = 1 - sprint }
  else sprint = 1
  // blended sweep per cycle (idle contributes the walk cycle so the phase keeps a sane rate)
  const cycle = ((idle + walk) * w.cycle + jog * j.cycle + sprint * r.cycle * Math.max(1, s / r.speed)) * scale
  return { idle, walk, jog, sprint, cycle }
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
