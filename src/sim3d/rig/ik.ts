/**
 * Small world-space IK helpers for the athlete rig (analytic, allocation-free per call).
 *
 * twoBoneIK: hip-knee-ankle or shoulder-elbow-wrist. Bends the middle joint so the end effector
 * reaches the target (clamped to the chain's reach), keeping the bend plane through `pole`
 * (a world point the middle joint should point toward, e.g. in front of the knee).
 * After the call the three bones' world matrices are up to date.
 * Ref: theorangeduck.com/page/simple-two-joint (reimplemented, not copied).
 */
import * as THREE from 'three'

const a = new THREE.Vector3(), b = new THREE.Vector3(), c = new THREE.Vector3()
const ab = new THREE.Vector3(), ac = new THREE.Vector3(), at = new THREE.Vector3(), ba = new THREE.Vector3(), bc = new THREE.Vector3()
const axis = new THREE.Vector3(), tmp = new THREE.Vector3(), pl = new THREE.Vector3()
const qa = new THREE.Quaternion(), qb = new THREE.Quaternion(), pw = new THREE.Quaternion()

/** Rotate a bone by a world-space rotation `r` (pre-multiplied), keeping its parent. */
export function rotateWorld(bone: THREE.Object3D, r: THREE.Quaternion) {
  bone.getWorldQuaternion(qa)
  qa.premultiply(r)
  bone.parent!.getWorldQuaternion(pw)
  bone.quaternion.copy(pw.invert().multiply(qa))
  bone.updateMatrixWorld(true)
}

export function twoBoneIK(A: THREE.Object3D, B: THREE.Object3D, C: THREE.Object3D, target: THREE.Vector3, pole: THREE.Vector3, weight = 1) {
  if (weight <= 0.001) return
  A.getWorldPosition(a); B.getWorldPosition(b); C.getWorldPosition(c)
  const lab = ab.subVectors(b, a).length(), lcb = bc.subVectors(c, b).length()
  // partial weight: aim part way from the animated end toward the target
  const goal = tmp.copy(c).lerp(target, weight)
  at.subVectors(goal, a)
  const d = Math.min(Math.max(at.length(), Math.abs(lab - lcb) + 1e-4), lab + lcb - 1e-4)
  at.normalize()
  // where the middle joint must go: on the circle of the two spheres, on the pole's side
  const x = (lab * lab - lcb * lcb + d * d) / (2 * d)
  const h = Math.sqrt(Math.max(0, lab * lab - x * x))
  pl.subVectors(pole, a)
  pl.addScaledVector(at, -pl.dot(at))
  if (pl.lengthSq() < 1e-10) { pl.subVectors(b, a); pl.addScaledVector(at, -pl.dot(at)) }
  pl.normalize()
  const knee = axis.copy(a).addScaledVector(at, x).addScaledVector(pl, h)
  // swing the root so the middle joint lands there, then the middle so the end lands on the goal
  qb.setFromUnitVectors(ab.normalize(), ba.subVectors(knee, a).normalize())
  rotateWorld(A, qb)
  B.getWorldPosition(b); C.getWorldPosition(c)
  const end = ac.copy(a).addScaledVector(at, d)
  qb.setFromUnitVectors(bc.subVectors(c, b).normalize(), ba.subVectors(end, b).normalize())
  rotateWorld(B, qb)
}
