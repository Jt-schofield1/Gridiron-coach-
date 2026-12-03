import { OrbitControls } from '@react-three/drei'
import { useFrame, useThree } from '@react-three/fiber'
import { useEffect, useMemo, useRef } from 'react'
import * as THREE from 'three'
import { sampleBall } from './sim'
import { useScene } from './context'

export type CameraPreset = 'coach' | 'close' | 'sideline' | 'endzone' | 'all22' | 'broadcast' | 'eyes' | 'free' | 'custom'

/** A fixed camera (sim yards: x lateral, y downfield, h up), for docs / tests. */
export interface CustomCam { pos: [number, number, number]; look: [number, number, number]; fov?: number }

export const CAMERA_PRESETS: { id: CameraPreset; label: string }[] = [
  { id: 'coach', label: 'Coach' },
  { id: 'close', label: 'Close' },
  { id: 'broadcast', label: 'Broadcast' },
  { id: 'sideline', label: 'Sideline' },
  { id: 'endzone', label: 'End zone' },
  { id: 'all22', label: 'All-22' },
  { id: 'eyes', label: 'Player eyes' },
  { id: 'free', label: 'Free' },
]

/**
 * Drives the camera for each preset. Positions ease toward their targets (frame-rate independent);
 * with prefers-reduced-motion, preset changes cut instead of flying, and follow cams don't bob.
 */
export function CameraRig({ preset, subject, custom }: { preset: CameraPreset; subject: number; custom?: React.RefObject<CustomCam | null> }) {
  const { sim, pb, rig, reducedMotion } = useScene()
  const camera = useThree((s) => s.camera) as THREE.PerspectiveCamera
  const st = useMemo(() => ({ pos: new THREE.Vector3(), look: new THREE.Vector3(), focus: new THREE.Vector3(), init: false, ball: { x: 0, y: 0, z: 0, holder: -1, spin: 0 }, tp: new THREE.Vector3(), tl: new THREE.Vector3(), fwd: new THREE.Vector3(), gaze: new THREE.Vector3() }), [])
  const lastPreset = useRef<CameraPreset | null>(null)
  const lastSubject = useRef(-1)
  const orbit = useRef<React.ComponentRef<typeof OrbitControls>>(null)

  useEffect(() => {
    if (preset === 'free' && orbit.current) {
      orbit.current.target.copy(st.look)
      orbit.current.update()
    }
  }, [preset, st])

  useFrame((_, delta) => {
    const t = pb.t
    const b = sampleBall(sim, t, st.ball)
    // focus follows the ball, but never wanders further than the field
    const fx = THREE.MathUtils.clamp(b.x, -22, 22)
    const fz = -b.y
    const cut = !st.init || preset === 'custom' || (reducedMotion && (lastPreset.current !== preset || lastSubject.current !== subject))
    const kf = cut ? 1 : 1 - Math.exp(-delta * 3)
    st.focus.x += (fx - st.focus.x) * kf
    st.focus.z += (fz - st.focus.z) * kf
    const F = st.focus
    let fov = 45
    const tp = st.tp, tl = st.tl
    switch (preset) {
      case 'sideline':
        // standing on the near sideline at eye level, like a coach
        tp.set(31, 2.1, F.z + 7)
        tl.set(F.x * 0.6, 1.0, F.z - 1)
        fov = 40
        break
      case 'coach':
        // the default: the coaches' end-zone film angle, raised behind the offense so all 22 read clearly
        // (nobody hides behind the line), close enough that players are big; follows the ball, gently
        tp.set(F.x * 0.35, 12, Math.max(F.z, -8) + 15)
        tl.set(F.x * 0.6, 0, Math.max(F.z, -8) - 4)
        fov = 46
        break
      case 'close':
        // just behind and above the offense, close enough to see the snap, the mesh,
        // hands on blocks and footwork; follows the ball
        tp.set(F.x * 0.6 + 3, 4.2, F.z + 12)
        tl.set(F.x * 0.85, 0.6, F.z - 1.5)
        fov = 34
        break
      case 'broadcast':
        tp.set(58, 24, F.z + 3)
        tl.set(F.x * 0.7, 0, F.z - 2)
        fov = 28
        break
      case 'endzone':
        tp.set(0, 13, Math.max(F.z, -6) + 30)
        tl.set(F.x * 0.3, 0, Math.max(F.z, -6) - 10)
        fov = 42
        break
      case 'all22':
        tp.set(46, 52, 2 + Math.min(0, F.z * 0.5))
        tl.set(0, 0, -6 + Math.min(0, F.z * 0.5))
        fov = 44
        break
      case 'eyes': {
        const r = rig[Math.max(0, subject)]
        st.fwd.copy(r.forward)
        const pitch = THREE.MathUtils.clamp(st.fwd.y, -0.3, 0.12)
        st.fwd.y = 0
        st.fwd.normalize()
        // eyes on the ball: players turn their head toward the football (QB reads, DBs key the quarterback)
        if (b.holder !== subject) {
          st.gaze.set(b.x - r.head.x, 0, -b.y - r.head.z)
          if (st.gaze.lengthSq() > 0.01) {
            st.gaze.normalize()
            const w = st.fwd.dot(st.gaze) > -0.2 ? 0.55 : 0.3
            st.fwd.lerp(st.gaze, w).normalize()
          }
        }
        st.fwd.y = pitch
        st.fwd.normalize()
        tp.copy(r.head).addScaledVector(st.fwd, 0.12)
        if (reducedMotion) tp.y = 1.9
        tl.copy(tp).addScaledVector(st.fwd, 10)
        fov = 78
        break
      }
      case 'custom': {
        const c = custom?.current
        if (c) { tp.set(c.pos[0], c.pos[2], -c.pos[1]); tl.set(c.look[0], c.look[2], -c.look[1]); fov = c.fov ?? 30 }
        break
      }
      case 'free':
        break
    }
    if (preset !== 'free') {
      const k = cut ? 1 : 1 - Math.exp(-delta * (preset === 'eyes' ? 14 : lastPreset.current !== preset ? 2.5 : 4))
      // once a fly-in has mostly arrived, tighten up
      if (lastPreset.current !== preset && st.pos.distanceTo(tp) < 0.5) lastPreset.current = preset
      if (cut) lastPreset.current = preset
      st.pos.lerp(tp, k)
      st.look.lerp(tl, k)
      camera.position.copy(st.pos)
      camera.lookAt(st.look)
      if (Math.abs(camera.fov - fov) > 0.01) {
        camera.fov += (fov - camera.fov) * k
        camera.updateProjectionMatrix()
      }
      camera.near = preset === 'eyes' ? 0.08 : 0.5
    } else {
      lastPreset.current = preset
      st.pos.copy(camera.position)
    }
    lastSubject.current = subject
    st.init = true
  }, -1)

  return preset === 'free' ? <OrbitControls ref={orbit} makeDefault enableDamping={!reducedMotion} maxPolarAngle={Math.PI / 2.05} minDistance={4} maxDistance={160} /> : null
}
