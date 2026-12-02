import { describe, expect, it } from 'vitest'
import * as THREE from 'three'
import { twoBoneIK } from './ik'

function chain(bend = 0.3) {
  const root = new THREE.Object3D()
  root.rotation.set(0.2, 0.5, -0.1)
  const A = new THREE.Object3D(); A.position.set(0, 1, 0); root.add(A)
  const B = new THREE.Object3D(); B.position.set(0, -0.45, 0); B.rotation.x = bend; A.add(B)
  const C = new THREE.Object3D(); C.position.set(0, -0.43, 0); B.add(C)
  root.updateMatrixWorld(true)
  return { root, A, B, C }
}

describe('two-bone IK', () => {
  it('reaches reachable targets with the bones keeping their lengths', () => {
    for (const tgt of [[0.2, 0.3, 0.3], [-0.3, 0.4, 0.1], [0.05, 0.2, -0.2], [0.4, 0.8, 0.4]]) {
      const { A, B, C } = chain()
      const target = new THREE.Vector3(...(tgt as [number, number, number]))
      twoBoneIK(A, B, C, target, A.getWorldPosition(new THREE.Vector3()).add(new THREE.Vector3(0, -0.4, 1)))
      const c = C.getWorldPosition(new THREE.Vector3())
      expect(c.distanceTo(target)).toBeLessThan(1e-3)
      expect(B.getWorldPosition(new THREE.Vector3()).distanceTo(A.getWorldPosition(new THREE.Vector3()))).toBeCloseTo(0.45, 4)
    }
  })
  it('bends the knee toward the pole', () => {
    const { A, B, C } = chain(0.01)
    const a = A.getWorldPosition(new THREE.Vector3())
    const target = a.clone().add(new THREE.Vector3(0, -0.6, 0.1))
    const pole = a.clone().add(new THREE.Vector3(0, -0.3, 2))
    twoBoneIK(A, B, C, target, pole)
    const k = B.getWorldPosition(new THREE.Vector3())
    // knee sits on the pole side of the hip->target line
    const line = target.clone().sub(a).normalize()
    const off = k.clone().sub(a)
    off.sub(line.multiplyScalar(off.dot(line)))
    expect(off.dot(pole.clone().sub(a))).toBeGreaterThan(0)
    expect(C.getWorldPosition(new THREE.Vector3()).distanceTo(target)).toBeLessThan(1e-3)
  })
  it('clamps unreachable targets to full extension along the right direction', () => {
    const { A, B, C } = chain()
    const a = A.getWorldPosition(new THREE.Vector3())
    const target = a.clone().add(new THREE.Vector3(0.5, -2, 0.3))
    twoBoneIK(A, B, C, target, a.clone().add(new THREE.Vector3(0, 0, 1)))
    const c = C.getWorldPosition(new THREE.Vector3())
    expect(c.distanceTo(a)).toBeGreaterThan(0.875)
    expect(c.clone().sub(a).normalize().dot(target.clone().sub(a).normalize())).toBeGreaterThan(0.999)
  })
})
