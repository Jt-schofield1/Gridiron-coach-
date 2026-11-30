/**
 * Rapier tackle physics.
 *
 * While the play runs every player is a kinematic capsule that follows the baked simulation.
 * At the tackle the ball carrier and the tackler switch to dynamic bodies, get an impulse along
 * the hit direction at chest height, and fall. The physics world is only stepped in fixed
 * 1/60 s sim-time steps from the tackle moment, so scrubbing / replays are deterministic
 * (scrubbing backwards rebuilds from the tackle and re-steps).
 */
import { useRapier } from '@react-three/rapier'
import type { RigidBody, World } from '@dimforge/rapier3d-compat'
import { useFrame } from '@react-three/fiber'
import { useEffect, useMemo, useRef } from 'react'
import * as THREE from 'three'
import { DT, samplePlayer } from './sim'
import { headingToRotY, useScene } from './context'

const R = 0.33
const HALF = 0.55
const CENTER = HALF + R // capsule centre above the feet

export function TacklePhysics() {
  const { sim, pb, overrides } = useScene()
  // @react-three/rapier loads the WASM; we own a private world so we can step it in sim time
  const { rapier } = useRapier()
  const worldRef = useRef<World | null>(null)
  const bodies = useRef<RigidBody[]>([])
  const state = useRef({ active: false, physT: 0 })
  const tmp = useMemo(() => ({ s: { x: 0, y: 0, heading: 0, speed: 0, phase: 0, flags: 0 }, q: new THREE.Quaternion(), v: new THREE.Vector3(), up: new THREE.Vector3(0, 1, 0) }), [])
  const tk = sim.tackle

  useEffect(() => {
    const world = new rapier.World({ x: 0, y: -10.73, z: 0 })
    world.timestep = DT
    worldRef.current = world
    const ground = world.createRigidBody(rapier.RigidBodyDesc.fixed().setTranslation(0, -0.5, 0))
    world.createCollider(rapier.ColliderDesc.cuboid(120, 0.5, 120).setFriction(1.1), ground)
    const list: RigidBody[] = sim.players.map((_, i) => {
      samplePlayer(sim, i, sim.tStart, tmp.s)
      const b = world.createRigidBody(rapier.RigidBodyDesc.kinematicPositionBased().setTranslation(tmp.s.x, CENTER, -tmp.s.y).setAngularDamping(1.2).setLinearDamping(0.6).setCcdEnabled(true))
      world.createCollider(rapier.ColliderDesc.capsule(HALF, R).setDensity(1.0).setFriction(0.9).setRestitution(0.05), b)
      return b
    })
    bodies.current = list
    const st = state.current
    return () => {
      bodies.current = []
      worldRef.current = null
      world.free()
      st.active = false
      overrides.clear()
    }
  }, [rapier, sim, overrides, tmp])

  const placeKinematic = (t: number, skip: Set<number>, next: boolean) => {
    bodies.current.forEach((b, i) => {
      if (skip.has(i)) return
      samplePlayer(sim, i, t, tmp.s)
      const p = { x: tmp.s.x, y: CENTER, z: -tmp.s.y }
      if (next) b.setNextKinematicTranslation(p)
      else b.setTranslation(p, false)
    })
  }

  useFrame(() => {
    const list = bodies.current
    const world = worldRef.current
    if (!list.length || !tk || !world) return
    const t = pb.t
    const st = state.current
    const pair = new Set([tk.carrier, tk.tackler])
    if (t < tk.t) {
      if (st.active) {
        for (const i of pair) list[i].setBodyType(rapier.RigidBodyType.KinematicPositionBased, true)
        st.active = false
      }
      overrides.clear()
      return
    }
    if (!st.active || t < st.physT - 1e-6) {
      // (re)start the fall from the tackle moment
      placeKinematic(tk.t, pair, false)
      for (const i of pair) {
        const b = list[i]
        samplePlayer(sim, i, tk.t, tmp.s)
        const prev = { x: 0, y: 0 }
        const s0 = samplePlayer(sim, i, tk.t - DT * 3, { ...tmp.s })
        prev.x = (tmp.s.x - s0.x) / (DT * 3)
        prev.y = (tmp.s.y - s0.y) / (DT * 3)
        b.setBodyType(rapier.RigidBodyType.Dynamic, true)
        b.setTranslation({ x: tmp.s.x, y: CENTER + 0.01, z: -tmp.s.y }, true)
        tmp.q.setFromAxisAngle(tmp.up, headingToRotY(tmp.s.heading))
        b.setRotation({ x: tmp.q.x, y: tmp.q.y, z: tmp.q.z, w: tmp.q.w }, true)
        b.setLinvel({ x: prev.x, y: 0, z: -prev.y }, true)
        b.setAngvel({ x: 0, y: 0, z: 0 }, true)
        const m = b.mass()
        const isCarrier = i === tk.carrier
        const k = m * (isCarrier ? 2.6 + Math.min(tk.speed, 10) * 0.35 : 1.6)
        const dx = tk.dir.x * k, dz = -tk.dir.y * k
        // hit high on the carrier (he tips over backwards along the hit); tackler dives forward
        b.applyImpulseAtPoint({ x: dx, y: isCarrier ? 0.4 * m : 0.8 * m, z: dz }, { x: tmp.s.x, y: CENTER + (isCarrier ? 0.55 : 0.35), z: -tmp.s.y }, true)
      }
      st.active = true
      st.physT = tk.t
    }
    let steps = 0
    while (st.physT + DT <= t + 1e-9 && steps < 600) {
      placeKinematic(st.physT + DT, pair, true)
      world.step()
      st.physT += DT
      steps++
    }
    for (const i of pair) {
      const b = list[i]
      const p = b.translation()
      const r = b.rotation()
      let o = overrides.get(i)
      if (!o) { o = { p: new THREE.Vector3(), q: new THREE.Quaternion() }; overrides.set(i, o) }
      o.q.set(r.x, r.y, r.z, r.w)
      // rig root sits at the feet: centre minus the rotated half-height
      tmp.v.set(0, -CENTER, 0).applyQuaternion(o.q)
      o.p.set(p.x + tmp.v.x, p.y + tmp.v.y, p.z + tmp.v.z)
    }
  }, -5)

  return null
}
