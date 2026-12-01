/**
 * Football-specific animation, authored in code on the athlete skeleton (original work, no
 * downloaded motion): stances (3-point, 2-point, linebacker, DB, QB under center / shotgun,
 * running back), parametric gait cycles (backpedal, lateral shuffle, pass-set kick slide) and
 * one-shot / overlay poses (tackle wrap, laid out, carry tuck, catch high / low, throw, punch).
 *
 * Every authored clip animates exactly the same bones as the Quaternius UAL clips it is blended
 * with in the AnimationMixer, so weights always add up cleanly. Static poses and cycles are
 * ground-snapped at build time (lowest sole point on the turf).
 */
import * as THREE from 'three'
import { STEP } from './gait'
import { BONES, BONE_KEYS, lerpPose, mirrorPose, poseToLocal, withFeet, type Pose, type RestInfo } from './pose'

// ------------------------------------------------------------------ stances

const F = (x: number, z: number, heel?: number) => ({ x, y: 0, z, heel })

export const STANCES = {
  /** offensive / defensive lineman, right hand down, right foot back */
  three: withFeet({
    hipsY: -0.37, hipsZ: -0.06, pelvis: [30, 0, 0], spine: [40, 0, 0], chest: [6, 0, 0], neck: [-34, 0, 0], head: [-30, 0, 0],
    armR: { down: 86, fwd: 74 }, elbowR: 6,
    armL: { down: 66, fwd: 52, twist: -10 }, elbowL: 82,
  }, F(0.21, 0.08), F(-0.21, -0.3, 34)),
  /** receiver: inside foot up, weight forward, hands relaxed */
  wr: withFeet({
    hipsY: -0.11, pelvis: [12, 0, 0], spine: [26, 0, 0], neck: [-16, 0, 0], head: [-10, -8, 0],
    armL: { down: 74, fwd: 28 }, elbowL: 58, armR: { down: 74, fwd: 12 }, elbowR: 46,
  }, F(0.12, 0.2), F(-0.13, -0.34, 26)),
  /** linebacker: square, feet a little wider than the shoulders, hands ready */
  lb: withFeet({
    hipsY: -0.17, pelvis: [16, 0, 0], spine: [20, 0, 0], neck: [-14, 0, 0], head: [-8, 0, 0],
    armL: { down: 70, fwd: 34 }, elbowL: 62, armR: { down: 70, fwd: 34 }, elbowR: 62,
  }, F(0.27, 0.02), F(-0.27, 0.02)),
  /** defensive back: staggered, low, weight on the front foot, eyes in */
  db: withFeet({
    hipsY: -0.18, pelvis: [16, 0, 0], spine: [24, 0, 0], neck: [-18, 0, 0], head: [-10, 0, 0],
    armL: { down: 72, fwd: 30 }, elbowL: 70, armR: { down: 72, fwd: 26 }, elbowR: 70,
  }, F(0.14, 0.14), F(-0.15, -0.3, 16)),
  /** quarterback under center */
  qbUnder: withFeet({
    hipsY: -0.23, hipsZ: -0.04, pelvis: [22, 0, 0], spine: [18, 0, 0], neck: [-22, 0, 0], head: [-12, 0, 0],
    armL: { down: 82, fwd: 52 }, elbowL: 26, armR: { down: 82, fwd: 52 }, elbowR: 26,
  }, F(0.23, 0), F(-0.23, 0)),
  /** quarterback in the gun, hands up for the snap */
  qbGun: withFeet({
    hipsY: -0.08, pelvis: [8, 0, 0], spine: [12, 0, 0], neck: [-8, 0, 0], head: [-4, 0, 0],
    armL: { down: 62, fwd: 52 }, elbowL: 96, armR: { down: 62, fwd: 52 }, elbowR: 96,
  }, F(0.21, 0.05), F(-0.21, -0.1)),
  /** running back / fullback: two-point, hands on the thighs */
  rb: withFeet({
    hipsY: -0.17, pelvis: [22, 0, 0], spine: [30, 0, 0], neck: [-28, 0, 0], head: [-14, 0, 0],
    armL: { down: 74, fwd: 36 }, elbowL: 22, armR: { down: 74, fwd: 36 }, elbowR: 22,
  }, F(0.25, 0.02), F(-0.25, -0.04)),
} satisfies Record<string, Pose>

export type StanceId = keyof typeof STANCES

// ------------------------------------------------------------------ one-shot / overlay poses

export const POSES = {
  /** tackler driving through the ball carrier, arms wrapping */
  wrap: withFeet({
    hipsY: -0.26, hipsZ: 0.12, pelvis: [26, 0, 0], spine: [36, 0, 0], neck: [-30, 0, 0], head: [-16, 0, 0],
    armL: { down: 52, fwd: 72 }, elbowL: 92, armR: { down: 52, fwd: 72 }, elbowR: 92,
  }, F(0.16, 0.5), F(-0.16, -0.46, 36)),
  /** on the ground after the play (the body itself is laid down by the tackle physics) */
  laid: {
    pelvis: [0, 0, 0], spine: [-6, 0, 4], neck: [-8, 0, 0], head: [-10, 12, 0],
    armL: { down: 40, fwd: 120 }, elbowL: 40, armR: { down: 60, fwd: 70 }, elbowR: 70,
    hipL: { flex: 14, abd: 8 }, kneeL: 30, hipR: { flex: 4, abd: 4 }, kneeR: 12, ankleL: 30, ankleR: 34,
  },
} satisfies Record<string, Pose>

/** Arm-only overlays (applied on top of the mixed pose with a weight). */
export const ARMS = {
  /** ball high and tight in the right arm, forearm across the belly */
  carryR: { armR: { down: 82, fwd: 22, twist: 30 }, elbowR: 112, wristR: [0, 0, 20] },
  carryL: { armL: { down: 82, fwd: 22, twist: -30 }, elbowL: 112, wristL: [0, 0, -20] },
  /** receiving a handoff: top arm up, bottom arm across the belt */
  pocket: { armL: { down: 52, fwd: 58 }, elbowL: 104, armR: { down: 80, fwd: 32 }, elbowR: 92 },
  /** QB carrying the ball at the chest in two hands */
  chest: { armL: { down: 74, fwd: 46 }, elbowL: 108, armR: { down: 74, fwd: 46 }, elbowR: 108 },
  catchHigh: { armL: { down: 26, fwd: 150 }, elbowL: 24, armR: { down: 26, fwd: 150 }, elbowR: 24 },
  catchLow: { armL: { down: 78, fwd: 58 }, elbowL: 34, armR: { down: 78, fwd: 58 }, elbowR: 34 },
  /** blocker's hands inside, thumbs up */
  punch: { armL: { down: 72, fwd: 74 }, elbowL: 52, armR: { down: 72, fwd: 74 }, elbowR: 52 },
  /** pass protection: hands loaded at the chest, elbows in */
  loaded: { armL: { down: 70, fwd: 58 }, elbowL: 98, armR: { down: 70, fwd: 58 }, elbowR: 98 },
} satisfies Record<string, Pose>

/** Right-handed throw, keyed by normalised time (cock, release at 0.62, follow-through). */
export const THROW: [number, Pose][] = [
  [0, { ...ARMS.chest, spine: [10, 0, 0] }],
  [0.38, { armR: { down: 8, fwd: -16, twist: -70 }, elbowR: 100, armL: { down: 46, fwd: 82 }, elbowL: 40, spine: [4, -42, 0], neck: [0, 38, 0] }],
  [0.62, { armR: { down: 18, fwd: 118, twist: -30 }, elbowR: 26, armL: { down: 70, fwd: 20 }, elbowL: 80, spine: [18, 18, 0], neck: [0, -14, 0] }],
  [1, { armR: { down: 70, fwd: 46 }, elbowR: 30, armL: { down: 76, fwd: 10 }, elbowL: 60, spine: [28, 30, 0], neck: [0, -22, 0] }],
]

// ------------------------------------------------------------------ parametric cycles

const TAU = Math.PI * 2
const smooth = (x: number) => x * x * (3 - 2 * x)

/** Foot point along a cycle: planted (sliding linearly a -> b on the ground) or swinging (arc). */
function footPath(u: number, plantFirst: boolean, a: { x: number; z: number }, b: { x: number; z: number }, lift: number) {
  const first = u < 0.5
  const k = first ? u / 0.5 : (u - 0.5) / 0.5
  const planted = plantFirst === first
  if (planted) return { x: a.x + (b.x - a.x) * k, y: 0, z: a.z + (b.z - a.z) * k, planted }
  const s = smooth(k)
  return { x: b.x + (a.x - b.x) * s, y: lift * Math.sin(Math.PI * k), z: b.z + (a.z - b.z) * s, planted }
}


/**
 * Backpedal: low, chest over the toes, short quick steps backwards. The left foot is planted
 * for u in [0, 0.5) and slides forward relative to the hips while the body travels backwards.
 */
export function backpedalPose(u: number): Pose {
  const S = STEP.backpedal
  const L = footPath(u, true, { x: 0.13, z: -S / 2 - 0.04 }, { x: 0.13, z: S / 2 - 0.04 }, 0.1)
  const R = footPath(u, false, { x: -0.13, z: -S / 2 - 0.04 }, { x: -0.13, z: S / 2 - 0.04 }, 0.1)
  const pump = Math.sin(TAU * u)
  return withFeet({
    hipsY: -0.17 - 0.012 * Math.cos(2 * TAU * u), pelvis: [18, 0, 0], spine: [26, 0, 0], neck: [-22, 0, 0], head: [-12, 0, 0],
    armL: { down: 72, fwd: 24 - 26 * pump }, elbowL: 78, armR: { down: 72, fwd: 24 + 26 * pump }, elbowR: 78,
  }, { ...L, heel: L.planted ? 18 : 8 }, { ...R, heel: R.planted ? 18 : 8 })
}

/**
 * Lateral shuffle toward the character's left (+X): the trail (right) foot is planted and pushes
 * while the lead foot reaches out, then the lead plants and the trail foot closes. Feet never cross.
 */
export function shufflePose(u: number): Pose {
  const S = STEP.shuffle, w = 0.24
  const R = footPath(u, true, { x: -w + S / 2, z: 0 }, { x: -w - S / 2, z: 0 }, 0.07)
  const L = footPath(u, false, { x: w + S / 2, z: 0.02 }, { x: w - S / 2, z: 0.02 }, 0.07)
  const bob = Math.cos(TAU * u * 2)
  return withFeet({
    hipsY: -0.2 - 0.01 * bob, pelvis: [20, 0, 0], spine: [22, 0, 0], neck: [-20, 0, 0], head: [-10, 0, 0],
    armL: { down: 68, fwd: 40 }, elbowL: 72, armR: { down: 68, fwd: 40 }, elbowR: 72,
  }, L, R)
}

/**
 * Pass-set kick slide straight back (the sim turns the body for the set angle): kick the
 * outside (right) foot back while the post foot is planted, then slide the post foot back.
 * Hands loaded, butt down, chest up.
 */
export function kickSlidePose(u: number): Pose {
  const S = STEP.kickslide
  const L = footPath(u, true, { x: 0.25, z: -S / 2 + 0.06 }, { x: 0.25, z: S / 2 + 0.06 }, 0.07)
  const R = footPath(u, false, { x: -0.27, z: -S / 2 - 0.12 }, { x: -0.27, z: S / 2 - 0.12 }, 0.08)
  return withFeet({
    hipsY: -0.25, pelvis: [22, 0, 0], spine: [10, 0, 0], neck: [-14, 0, 0], head: [-6, 0, 0],
    ...ARMS.loaded,
  }, L, R)
}

// ------------------------------------------------------------------ clip building

const _m = new THREE.Matrix4()
const _v = new THREE.Vector3()

/** Sole contact points (heel, ball, toe tip) in each foot/toe bone's local space. */
function solePoints(info: RestInfo) {
  const local = (bone: 'footL' | 'footR' | 'toeL' | 'toeR', p: THREE.Vector3) => {
    const w = new THREE.Matrix4().compose(info.restPos[bone], info.restWorld[bone], new THREE.Vector3(1, 1, 1))
    return p.clone().applyMatrix4(w.invert())
  }
  const out: { bone: THREE.Bone; p: THREE.Vector3 }[] = []
  for (const [foot, toe, x] of [['footL', 'toeL', info.restPos.footL.x], ['footR', 'toeR', info.restPos.footR.x]] as const) {
    out.push({ bone: info.bones[foot], p: local(foot, new THREE.Vector3(x, 0.005, -0.075)) })
    out.push({ bone: info.bones[toe], p: local(toe, new THREE.Vector3(x, 0.005, 0.11)) })
    out.push({ bone: info.bones[toe], p: local(toe, new THREE.Vector3(x, 0.005, 0.2)) })
  }
  return out
}

/** Lowest sole point (char frame, metres) for a pose; poses the bones as a side effect. */
export function lowestSole(info: RestInfo, root: THREE.Object3D, p: Pose): number {
  const { q, hips } = poseToLocal(info, p)
  for (const k of BONE_KEYS) info.bones[k].quaternion.copy(q[k])
  info.bones.hips.position.copy(hips)
  root.updateMatrixWorld(true)
  const inv = _m.copy(root.matrixWorld).invert()
  let min = Infinity
  for (const s of solePoints(info)) {
    _v.copy(s.p).applyMatrix4(s.bone.matrixWorld).applyMatrix4(inv)
    min = Math.min(min, _v.y)
  }
  return min
}

function restoreBind(info: RestInfo, root: THREE.Object3D) {
  for (const k of BONE_KEYS) info.bones[k].quaternion.copy(info.restLocal[k])
  info.bones.hips.position.copy(info.hipsRest)
  root.updateMatrixWorld(true)
}

/** Build an AnimationClip from timed poses; `snap` puts the lowest sole on the ground. */
export function clipFromPoses(name: string, info: RestInfo, root: THREE.Object3D, keys: [number, Pose][], opts: { snap?: 'each' | 'cycle' | 'none' } = {}): THREE.AnimationClip {
  const snap = opts.snap ?? 'each'
  const lows = keys.map(([, p]) => (snap === 'none' ? 0 : lowestSole(info, root, p)))
  const cycleLow = Math.min(...lows)
  const times = keys.map(([t]) => t)
  const qv: Record<string, number[]> = {}
  for (const k of BONE_KEYS) qv[k] = []
  const hv: number[] = []
  keys.forEach(([, p], i) => {
    const dy = snap === 'each' ? -lows[i] : snap === 'cycle' ? -cycleLow : 0
    const { q, hips } = poseToLocal(info, { ...p, hipsY: (p.hipsY ?? 0) + dy })
    for (const k of BONE_KEYS) {
      const arr = qv[k]
      // keep quaternions in the same hemisphere so the interpolation takes the short way
      if (arr.length >= 4) {
        const n = arr.length
        if (arr[n - 4] * q[k].x + arr[n - 3] * q[k].y + arr[n - 2] * q[k].z + arr[n - 1] * q[k].w < 0) q[k].set(-q[k].x, -q[k].y, -q[k].z, -q[k].w)
      }
      arr.push(q[k].x, q[k].y, q[k].z, q[k].w)
    }
    hv.push(hips.x, hips.y, hips.z)
  })
  restoreBind(info, root)
  const tracks: THREE.KeyframeTrack[] = BONE_KEYS.map((k) => new THREE.QuaternionKeyframeTrack(`${BONES[k]}.quaternion`, times, qv[k]))
  tracks.push(new THREE.VectorKeyframeTrack(`${BONES.hips}.position`, times, hv))
  return new THREE.AnimationClip(name, times[times.length - 1] || 1, tracks)
}

const cycleKeys = (f: (u: number) => Pose, n = 24): [number, Pose][] => Array.from({ length: n + 1 }, (_, i) => [i / n, f((i % n) / n)])

/** Every authored clip, keyed by name. Cycles are 1 s long (time = phase). */
export function buildAuthoredClips(info: RestInfo, root: THREE.Object3D): Record<string, THREE.AnimationClip> {
  const out: Record<string, THREE.AnimationClip> = {}
  const still = (name: string, p: Pose) => { out[name] = clipFromPoses(name, info, root, [[0, p], [1, p]]) }
  for (const [k, p] of Object.entries(STANCES)) still('stance_' + k, p)
  still('stance_threeL', mirrorPose(STANCES.three))
  still('wrap', POSES.wrap)
  still('laid', POSES.laid)
  out.backpedal = clipFromPoses('backpedal', info, root, cycleKeys(backpedalPose), { snap: 'cycle' })
  out.shuffleL = clipFromPoses('shuffleL', info, root, cycleKeys(shufflePose), { snap: 'cycle' })
  out.shuffleR = clipFromPoses('shuffleR', info, root, cycleKeys((u) => mirrorPose(shufflePose(u))), { snap: 'cycle' })
  out.kickslide = clipFromPoses('kickslide', info, root, cycleKeys(kickSlidePose), { snap: 'cycle' })
  return out
}

/** Bone-local quaternions for an overlay pose (only the bones it names are meaningful). */
export function overlayLocal(info: RestInfo, p: Pose) {
  return poseToLocal(info, p).q
}

export { lerpPose }
