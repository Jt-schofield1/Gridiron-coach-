import { beforeAll, describe, expect, it } from 'vitest'
import * as THREE from 'three'
import { loadAthleteNode } from './loadNode'
import { BONE_KEYS, poseToLocal, readRest, type Pose, type RestInfo } from './pose'

let root: THREE.Object3D
let info: RestInfo

const apply = (p: Pose) => {
  const { q, hips } = poseToLocal(info, p)
  for (const k of BONE_KEYS) info.bones[k].quaternion.copy(q[k])
  info.bones.hips.position.copy(hips)
  root.updateMatrixWorld(true)
}
const pos = (name: string) => root.getObjectByName(name)!.getWorldPosition(new THREE.Vector3())

beforeAll(async () => {
  const g = await loadAthleteNode()
  root = g.scene
  info = readRest(root)
})

describe('semantic pose conventions', () => {
  it('bind data matches the asset (faces +Z, left is +X, ~1.83 m tall)', () => {
    expect(info.restPos.armL.x).toBeGreaterThan(0.1)
    expect(info.restPos.toeL.z).toBeGreaterThan(info.restPos.footL.z)
    expect(info.restPos.head.y).toBeGreaterThan(1.5)
  })

  it('arms hang at the sides with down=78', () => {
    apply({ armL: { down: 78, fwd: 0 }, armR: { down: 78, fwd: 0 }, elbowL: 0, elbowR: 0 })
    const hl = pos('DEF-handL'), hr = pos('DEF-handR')
    expect(hl.y).toBeLessThan(1.0)
    expect(hl.x).toBeGreaterThan(0.15)
    expect(hr.x).toBeLessThan(-0.15)
  })

  it('arm fwd raises it in front; elbow flex brings the hand forward', () => {
    apply({ armL: { down: 90, fwd: 90 }, elbowL: 0 })
    const h = pos('DEF-handL')
    expect(h.z).toBeGreaterThan(0.4)
    expect(Math.abs(h.y - 1.44)).toBeLessThan(0.12)
    apply({ armL: { down: 85, fwd: 0 }, elbowL: 90 })
    const h2 = pos('DEF-handL'), e2 = pos('DEF-forearmL')
    expect(h2.z - e2.z).toBeGreaterThan(0.2)
  })

  it('hip flex lifts the knee forward, knee flex folds the shin back, spine lean tips the head forward', () => {
    apply({ hipL: { flex: 90 } })
    expect(pos('DEF-shinL').z).toBeGreaterThan(0.3)
    apply({ kneeL: 90 })
    expect(pos('DEF-footL').z).toBeLessThan(-0.3)
    apply({ spine: [30, 0, 0] })
    expect(pos('DEF-head').z).toBeGreaterThan(0.15)
    apply({ hipL: { flex: 0, abd: 20 } })
    expect(pos('DEF-footL').x).toBeGreaterThan(0.2)
    apply({ hipsY: -0.3 })
    expect(pos('DEF-hips').y).toBeCloseTo(0.617, 2)
  })
})
