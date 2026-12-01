/**
 * Semantic posing for the athlete skeleton (Quaternius UAL "Rig", 53 joints, CC0).
 *
 * Poses are written in plain joint angles in the character's own frame (+Y up, facing +Z,
 * +X = the character's left): "lean the spine 30 degrees", "flex the left hip 80, knee 100".
 * Each joint's rotation R is applied in the bind-pose-aligned frame of that joint, so the
 * world rotation of a child is R_parent * R_child * W_rest (plain forward kinematics).
 * In bone-local terms: local = restLocal * (W_rest^-1 * R * W_rest).
 */
import * as THREE from 'three'

/** Bones every clip animates (names after GLTFLoader sanitising). */
export const BONES = {
  hips: 'DEF-hips', spine1: 'DEF-spine001', spine2: 'DEF-spine002', spine3: 'DEF-spine003', neck: 'DEF-neck', head: 'DEF-head',
  clavL: 'DEF-shoulderL', armL: 'DEF-upper_armL', foreL: 'DEF-forearmL', handL: 'DEF-handL',
  clavR: 'DEF-shoulderR', armR: 'DEF-upper_armR', foreR: 'DEF-forearmR', handR: 'DEF-handR',
  thighL: 'DEF-thighL', shinL: 'DEF-shinL', footL: 'DEF-footL', toeL: 'DEF-toeL',
  thighR: 'DEF-thighR', shinR: 'DEF-shinR', footR: 'DEF-footR', toeR: 'DEF-toeR',
} as const
export type BoneKey = keyof typeof BONES
export const BONE_KEYS = Object.keys(BONES) as BoneKey[]

type E3 = [number, number, number]
export interface Arm { down: number; fwd: number; twist?: number }
export interface Leg { flex: number; abd?: number; rot?: number }

/** All angles in degrees, offsets in metres. Omitted = neutral. */
export interface Pose {
  /** hips height offset from the standing bind height (negative = lower) */
  hipsY?: number
  /** hips forward offset */
  hipsZ?: number
  hipsX?: number
  /** rotates the whole body about the hips (pitch, yaw, roll) */
  pelvis?: E3
  /** spread over the three spine joints */
  spine?: E3
  chest?: E3
  neck?: E3
  head?: E3
  clavL?: E3
  clavR?: E3
  armL?: Arm
  armR?: Arm
  elbowL?: number
  elbowR?: number
  wristL?: E3
  wristR?: E3
  hipL?: Leg
  hipR?: Leg
  kneeL?: number
  kneeR?: number
  ankleL?: number
  ankleR?: number
  toeL?: number
  toeR?: number
}

export const NEUTRAL: Pose = {
  armL: { down: 78, fwd: 4 }, armR: { down: 78, fwd: 4 }, elbowL: 14, elbowR: 14,
}

const D = Math.PI / 180
const euler = new THREE.Euler()
const qa = new THREE.Quaternion()

function rot(e: E3 | undefined, out: THREE.Quaternion, k = 1): THREE.Quaternion {
  if (!e) return out.identity()
  euler.set(e[0] * D * k, e[1] * D * k, e[2] * D * k, 'XYZ')
  return out.setFromEuler(euler)
}

/** Char-frame rotation for each bone from a semantic pose. */
export function poseRotations(p: Pose): Record<BoneKey, THREE.Quaternion> {
  const r = {} as Record<BoneKey, THREE.Quaternion>
  for (const k of BONE_KEYS) r[k] = new THREE.Quaternion()
  rot(p.pelvis, r.hips)
  rot(p.spine, r.spine1, 1 / 3); rot(p.spine, r.spine2, 1 / 3); rot(p.spine, r.spine3, 1 / 3)
  if (p.chest) r.spine3.multiply(rot(p.chest, qa))
  rot(p.neck, r.neck); rot(p.head, r.head)
  rot(p.clavL, r.clavL); rot(p.clavR, r.clavR)
  const arm = (a: Arm | undefined, side: 1 | -1, out: THREE.Quaternion) => {
    const v = a ?? { down: 78, fwd: 4 }
    // lower the T-pose arm to the side (about Z), raise it forward (about X), twist about its own axis
    euler.set(-v.fwd * D, 0, -side * v.down * D, 'XYZ')
    out.setFromEuler(euler)
    if (v.twist) out.multiply(qa.setFromAxisAngle(new THREE.Vector3(side, 0, 0), v.twist * D))
  }
  arm(p.armL, 1, r.armL); arm(p.armR, -1, r.armR)
  // elbow flexion brings the forearm toward +Z in the bind (T-pose) frame
  r.foreL.setFromAxisAngle(new THREE.Vector3(0, 1, 0), -(p.elbowL ?? 14) * D)
  r.foreR.setFromAxisAngle(new THREE.Vector3(0, 1, 0), (p.elbowR ?? 14) * D)
  rot(p.wristL, r.handL); rot(p.wristR, r.handR)
  const leg = (l: Leg | undefined, side: 1 | -1, out: THREE.Quaternion) => {
    const v = l ?? { flex: 0 }
    euler.set(-v.flex * D, side * (v.rot ?? 0) * D, side * (v.abd ?? 0) * D, 'ZYX')
    out.setFromEuler(euler)
  }
  leg(p.hipL, 1, r.thighL); leg(p.hipR, -1, r.thighR)
  r.shinL.setFromAxisAngle(new THREE.Vector3(1, 0, 0), (p.kneeL ?? 0) * D)
  r.shinR.setFromAxisAngle(new THREE.Vector3(1, 0, 0), (p.kneeR ?? 0) * D)
  r.footL.setFromAxisAngle(new THREE.Vector3(1, 0, 0), (p.ankleL ?? 0) * D)
  r.footR.setFromAxisAngle(new THREE.Vector3(1, 0, 0), (p.ankleR ?? 0) * D)
  r.toeL.setFromAxisAngle(new THREE.Vector3(1, 0, 0), (p.toeL ?? 0) * D)
  r.toeR.setFromAxisAngle(new THREE.Vector3(1, 0, 0), (p.toeR ?? 0) * D)
  return r
}

/** Bind-pose data needed to turn char-frame rotations into bone-local quaternions. */
export interface RestInfo {
  bones: Record<BoneKey, THREE.Bone>
  restLocal: Record<BoneKey, THREE.Quaternion>
  restWorld: Record<BoneKey, THREE.Quaternion>
  restWorldInv: Record<BoneKey, THREE.Quaternion>
  hipsRest: THREE.Vector3
  /** inverse of the hips' parent world rotation (char frame -> hips parent local) */
  hipsParentInv: THREE.Quaternion
  /** char-frame bind positions (metres) */
  restPos: Record<BoneKey, THREE.Vector3>
}

/** Read bind data from a freshly loaded (un-animated) character root. */
export function readRest(root: THREE.Object3D): RestInfo {
  root.updateMatrixWorld(true)
  const rootInv = new THREE.Matrix4().copy(root.matrixWorld).invert()
  const bones = {} as RestInfo['bones']
  const restLocal = {} as RestInfo['restLocal']
  const restWorld = {} as RestInfo['restWorld']
  const restWorldInv = {} as RestInfo['restWorldInv']
  const restPos = {} as RestInfo['restPos']
  const m = new THREE.Matrix4(), s = new THREE.Vector3()
  for (const k of BONE_KEYS) {
    const b = root.getObjectByName(BONES[k]) as THREE.Bone | undefined
    if (!b) throw new Error('athlete rig: missing bone ' + BONES[k])
    bones[k] = b
    restLocal[k] = b.quaternion.clone()
    m.multiplyMatrices(rootInv, b.matrixWorld)
    const q = new THREE.Quaternion(), p = new THREE.Vector3()
    m.decompose(p, q, s)
    restWorld[k] = q
    restWorldInv[k] = q.clone().invert()
    restPos[k] = p
  }
  const parent = bones.hips.parent!
  m.multiplyMatrices(rootInv, parent.matrixWorld)
  const pq = new THREE.Quaternion()
  m.decompose(new THREE.Vector3(), pq, s)
  return { bones, restLocal, restWorld, restWorldInv, hipsRest: bones.hips.position.clone(), hipsParentInv: pq.invert(), restPos }
}

/** Bone-local quaternions (and the hips local position) for a semantic pose. */
export function poseToLocal(info: RestInfo, p: Pose): { q: Record<BoneKey, THREE.Quaternion>; hips: THREE.Vector3 } {
  const R = poseRotations(p)
  const q = {} as Record<BoneKey, THREE.Quaternion>
  for (const k of BONE_KEYS) {
    q[k] = info.restLocal[k].clone().multiply(info.restWorldInv[k].clone().multiply(R[k]).multiply(info.restWorld[k]))
  }
  const off = new THREE.Vector3(p.hipsX ?? 0, p.hipsY ?? 0, p.hipsZ ?? 0).applyQuaternion(info.hipsParentInv)
  return { q, hips: info.hipsRest.clone().add(off) }
}

/** Mirror a pose left <-> right (for shuffles and stances to the other side). */
export function mirrorPose(p: Pose): Pose {
  const m3 = (e?: E3): E3 | undefined => (e ? [e[0], -e[1], -e[2]] : undefined)
  const arm = (a?: Arm) => (a ? { ...a, twist: a.twist ? -a.twist : undefined } : undefined)
  return {
    hipsY: p.hipsY, hipsZ: p.hipsZ, hipsX: p.hipsX !== undefined ? -p.hipsX : undefined,
    pelvis: m3(p.pelvis), spine: m3(p.spine), chest: m3(p.chest), neck: m3(p.neck), head: m3(p.head),
    clavL: m3(p.clavR), clavR: m3(p.clavL), armL: arm(p.armR), armR: arm(p.armL), elbowL: p.elbowR, elbowR: p.elbowL,
    wristL: m3(p.wristR), wristR: m3(p.wristL), hipL: p.hipR, hipR: p.hipL, kneeL: p.kneeR, kneeR: p.kneeL,
    ankleL: p.ankleR, ankleR: p.ankleL, toeL: p.toeR, toeR: p.toeL,
  }
}

/** Linear blend of two poses (angles and offsets), for authoring in-betweens. */
export function lerpPose(a: Pose, b: Pose, w: number): Pose {
  const n = (x?: number, y?: number) => (x ?? 0) + ((y ?? 0) - (x ?? 0)) * w
  const e = (x?: E3, y?: E3): E3 | undefined => (x || y ? [n(x?.[0], y?.[0]), n(x?.[1], y?.[1]), n(x?.[2], y?.[2])] : undefined)
  const arm = (x?: Arm, y?: Arm): Arm => {
    const X = x ?? { down: 78, fwd: 4 }, Y = y ?? { down: 78, fwd: 4 }
    return { down: n(X.down, Y.down), fwd: n(X.fwd, Y.fwd), twist: n(X.twist, Y.twist) }
  }
  const leg = (x?: Leg, y?: Leg): Leg => ({ flex: n(x?.flex, y?.flex), abd: n(x?.abd, y?.abd), rot: n(x?.rot, y?.rot) })
  return {
    hipsY: n(a.hipsY, b.hipsY), hipsZ: n(a.hipsZ, b.hipsZ), hipsX: n(a.hipsX, b.hipsX),
    pelvis: e(a.pelvis, b.pelvis), spine: e(a.spine, b.spine), chest: e(a.chest, b.chest), neck: e(a.neck, b.neck), head: e(a.head, b.head),
    clavL: e(a.clavL, b.clavL), clavR: e(a.clavR, b.clavR), armL: arm(a.armL, b.armL), armR: arm(a.armR, b.armR),
    elbowL: n(a.elbowL ?? 14, b.elbowL ?? 14), elbowR: n(a.elbowR ?? 14, b.elbowR ?? 14), wristL: e(a.wristL, b.wristL), wristR: e(a.wristR, b.wristR),
    hipL: leg(a.hipL, b.hipL), hipR: leg(a.hipR, b.hipR), kneeL: n(a.kneeL, b.kneeL), kneeR: n(a.kneeR, b.kneeR),
    ankleL: n(a.ankleL, b.ankleL), ankleR: n(a.ankleR, b.ankleR), toeL: n(a.toeL, b.toeL), toeR: n(a.toeR, b.toeR),
  }
}

// ------------------------------------------------------------------ leg IK (for authoring)

/** Leg geometry of the bind pose (metres, char frame); checked against the asset in pose.test.ts. */
export const LEG = { hipX: 0.089, hipY: 0.932, hipZ: 0.001, hipsY: 0.917, thigh: 0.4, shin: 0.428, ankleH: 0.104 }

/**
 * Two-bone IK: joint angles that put the ankle of leg `side` (1 = left) above the ground point
 * `foot` (char frame, metres; y = sole height) with the hips offset by (hx, hy, hz) and the pelvis
 * pitched by `pelvis` degrees. `heel` raises the heel (degrees of extra plantar flexion).
 */
export function legIK(side: 1 | -1, foot: { x: number; y?: number; z: number }, hips: { x?: number; y: number; z?: number }, pelvis = 0, heel = 0) {
  const R = 180 / Math.PI
  const hx = side * LEG.hipX + (hips.x ?? 0), hy = LEG.hipY + hips.y, hz = LEG.hipZ + (hips.z ?? 0)
  const dx = foot.x - hx, dy = (foot.y ?? 0) + LEG.ankleH - hy, dz = foot.z - hz
  // abduction swings the leg plane out to the side; the rest is a planar two-link problem
  const abd = Math.atan2(side * dx, -dy)
  const c = Math.hypot(dx, dy)
  const d = Math.min(LEG.thigh + LEG.shin - 1e-4, Math.hypot(c, dz))
  const knee = Math.PI - Math.acos(Math.max(-1, Math.min(1, (LEG.thigh ** 2 + LEG.shin ** 2 - d * d) / (2 * LEG.thigh * LEG.shin))))
  const phi = Math.atan2(dz, c)
  const alpha = Math.acos(Math.max(-1, Math.min(1, (LEG.thigh ** 2 + d * d - LEG.shin ** 2) / (2 * LEG.thigh * d))))
  const thighWorld = (phi + alpha) * R
  const kneeD = knee * R
  return { hip: { flex: thighWorld + pelvis, abd: abd * R }, knee: kneeD, ankle: thighWorld - kneeD + heel }
}

/** Fill a pose's legs from foot placements (plus optional heel raise per foot). */
export function withFeet(p: Pose, L: { x: number; y?: number; z: number; heel?: number }, Rt: { x: number; y?: number; z: number; heel?: number }): Pose {
  const hips = { x: p.hipsX, y: p.hipsY ?? 0, z: p.hipsZ }
  const pel = p.pelvis?.[0] ?? 0
  const l = legIK(1, L, hips, pel, L.heel), r = legIK(-1, Rt, hips, pel, Rt.heel)
  return { ...p, hipL: l.hip, kneeL: l.knee, ankleL: l.ankle, hipR: r.hip, kneeR: r.knee, ankleR: r.ankle, toeL: L.heel ? -L.heel * 0.8 : p.toeL, toeR: Rt.heel ? -Rt.heel * 0.8 : p.toeR }
}
