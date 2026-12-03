import { useFrame } from '@react-three/fiber'
import { useMemo, useRef } from 'react'
import * as THREE from 'three'
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js'
import { sampleBall } from './sim'
import { useScene } from './context'

/** A football (prolate, pointed) with white laces, long axis along +z. Sizes in yards. */
function footballGeometry() {
  const L = 0.153, R = 0.093
  const pts: THREE.Vector2[] = []
  for (let i = 0; i <= 16; i++) {
    const y = -L + (2 * L * i) / 16
    pts.push(new THREE.Vector2(R * Math.pow(Math.max(0, 1 - (y / L) ** 2), 0.72), y))
  }
  return new THREE.LatheGeometry(pts, 18).rotateX(Math.PI / 2)
}

function lacesGeometry() {
  const parts = [new THREE.BoxGeometry(0.012, 0.008, 0.11).translate(0, 0.093, 0)]
  for (let k = -3; k <= 3; k++) parts.push(new THREE.BoxGeometry(0.04, 0.008, 0.008).translate(0, 0.092, k * 0.014))
  return mergeGeometries(parts)!
}

export function Ball() {
  const { sim, pb, rig, ballPose } = useScene()
  const g = useRef<THREE.Group>(null)
  const geo = useMemo(() => ({ ball: footballGeometry(), laces: lacesGeometry() }), [])
  const tmp = useMemo(() => ({ a: { x: 0, y: 0, z: 0, holder: -1, spin: 0 }, b: { x: 0, y: 0, z: 0, holder: -1, spin: 0 }, v: new THREE.Vector3(), q: new THREE.Quaternion(), s: new THREE.Vector3(), q2: new THREE.Quaternion(), z: new THREE.Vector3(0, 0, 1) }), [])

  useFrame(() => {
    const grp = g.current
    if (!grp) return
    const t = pb.t
    // hands on the ball (snap, two-hand carry, handoff mesh, tuck): the athletes placed it
    if (ballPose.on) {
      ballPose.m.decompose(grp.position, grp.quaternion, tmp.s)
      return
    }
    const s = sampleBall(sim, t, tmp.a)
    if (s.holder >= 0 && t > 0) {
      rig[s.holder].ball.decompose(grp.position, grp.quaternion, tmp.s)
      return
    }
    grp.position.set(s.x, s.z, -s.y)
    // in flight: nose follows the velocity, spiralling around its long axis
    const n = sampleBall(sim, t + 0.03, tmp.b)
    tmp.v.set(n.x - s.x, n.z - s.z, -(n.y - s.y))
    if (tmp.v.lengthSq() > 1e-5 && t > 0) {
      tmp.q.setFromUnitVectors(tmp.z, tmp.v.normalize())
      tmp.q2.setFromAxisAngle(tmp.z, s.spin)
      grp.quaternion.copy(tmp.q).multiply(tmp.q2)
    } else {
      // spotted on the ground, pointing downfield
      grp.quaternion.setFromAxisAngle(new THREE.Vector3(1, 0, 0), 0)
      grp.position.y = Math.max(grp.position.y, 0.093)
    }
  }, -2)

  return (
    <group ref={g}>
      <mesh geometry={geo.ball} castShadow>
        <meshStandardMaterial color="#6b3518" roughness={0.55} />
      </mesh>
      <mesh geometry={geo.laces}>
        <meshStandardMaterial color="#f3f0e8" roughness={0.7} />
      </mesh>
    </group>
  )
}
