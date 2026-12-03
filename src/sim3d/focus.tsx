/**
 * Keeping the play easy to follow:
 *  - a ring on the turf under whoever has the ball (after the snap), so the eye always finds it;
 *  - the whistle: where the play ended and how (who made the stop, the gain), as a label on the field.
 */
import { Html } from '@react-three/drei'
import { useFrame } from '@react-three/fiber'
import { useMemo, useRef } from 'react'
import * as THREE from 'three'
import { useScene } from './context'
import { sampleBall, samplePlayer, type SimResult } from './sim'

const S = { x: 0, y: 0, heading: 0, speed: 0, phase: 0, flags: 0 }
const B = { x: 0, y: 0, z: 0, holder: -1, spin: 0 }
const ringGeo = new THREE.RingGeometry(0.62, 0.8, 48)

/** Ring under the ball carrier. */
export function CarrierRing() {
  const { sim, pb } = useScene()
  const g = useRef<THREE.Mesh>(null)
  useFrame(() => {
    const m = g.current
    if (!m) return
    const b = sampleBall(sim, pb.t, B)
    const on = pb.t > 0.05 && b.holder >= 0
    m.visible = on
    if (!on) return
    samplePlayer(sim, b.holder, pb.t, S)
    m.position.set(S.x, 0.035, -S.y)
  })
  return (
    <mesh ref={g} geometry={ringGeo} rotation={[-Math.PI / 2, 0, 0]} renderOrder={3}>
      <meshBasicMaterial color="#ffd54a" transparent opacity={0.9} depthWrite={false} />
    </mesh>
  )
}

/** How the play ended, in plain words, and where (field position in sim yards). */
export function whistleOf(sim: SimResult): { t: number; at: { x: number; y: number }; text: string } | null {
  const name = (i?: number) => (i !== undefined && i >= 0 ? `${sim.players[i].pos} #${sim.players[i].number}` : '')
  const gain = (y: number) => { const v = Math.round(y); return v === 0 ? 'no gain' : `${v > 0 ? '+' : ''}${v} yd` }
  const last = (k: string) => [...sim.events].reverse().find((e) => e.kind === k)
  const r = sim.result
  if (r.kind === 'tackle' && sim.tackle) return { t: sim.tackle.t, at: sim.tackle.at, text: `Stopped by ${name(sim.tackle.tackler)}, ${gain(r.yards)}` }
  if (r.kind === 'touchdown') { const e = last('touchdown'); return e?.at ? { t: e.t, at: e.at, text: 'Touchdown' } : null }
  if (r.kind === 'out') { const e = last('out'); return e?.at ? { t: e.t, at: e.at, text: `Out of bounds, ${gain(r.yards)}` } : null }
  if (r.kind === 'incomplete') { const e = last('incomplete') ?? last('breakup'); return e?.at ? { t: e.t, at: e.at, text: 'Incomplete' } : null }
  if (r.kind === 'interception') { const e = last('interception'); return e?.at ? { t: e.t, at: e.at, text: `Intercepted by ${name(e.a)}` } : null }
  return null
}

/** The whistle label, shown at the spot once the play is over. */
export function Whistle({ t }: { t: number }) {
  const { sim } = useScene()
  const w = useMemo(() => whistleOf(sim), [sim])
  if (!w || t < w.t) return null
  return (
    <group position={[w.at.x, 2.9, -w.at.y]}>
      <Html center zIndexRange={[30, 0]} style={{ pointerEvents: 'none' }}>
        <div className="-skew-x-12 whitespace-nowrap bg-ink px-2 py-1 font-display text-base leading-none text-surface shadow-lg">
          {w.text}
        </div>
      </Html>
    </group>
  )
}
