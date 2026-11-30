import { Line } from '@react-three/drei'
import { useMemo } from 'react'
import type { ActionKind, Vec } from '../playbook/model'
import { buildPoly } from './path'
import type { SimResult } from './sim'

/** Diagram ink colours, like a coach's whiteboard markers (not team colours). */
const INK: Record<ActionKind, string> = {
  route: '#ffffff', run: '#ffd34d', pass: '#ffffff', handoff: '#ffd34d', motion: '#ffffff',
  block: '#ffb070', blitz: '#ff6b6b', zone: '#8fd3ff', man: '#d6a8ff',
}

interface Stroke { pts: [number, number, number][]; color: string; dashed: boolean; end: Vec; endDir: Vec; kind: ActionKind }

function strokesFor(sim: SimResult, i: number): Stroke[] {
  const pl = sim.players[i]
  const out: Stroke[] = []
  let from = pl.start
  for (const a of pl.actions) {
    if (!a.path.length) continue
    const poly = buildPoly(from, a.path, a.style)
    const pts = poly.pts.map((p) => [p.x, 0.05, -p.y] as [number, number, number])
    const n = poly.pts.length
    const end = poly.pts[n - 1]
    const prev = poly.pts[Math.max(0, n - 2)]
    const l = Math.hypot(end.x - prev.x, end.y - prev.y) || 1
    out.push({ pts, color: INK[a.kind], dashed: a.kind === 'motion' || a.kind === 'zone', end, endDir: { x: (end.x - prev.x) / l, y: (end.y - prev.y) / l }, kind: a.kind })
    from = end
  }
  return out
}

/** Assignment lines painted on the field for the given players (arrow = route, T = block, circle = zone). */
export function Routes({ sim, players, emphasis = -1 }: { sim: SimResult; players: number[]; emphasis?: number }) {
  const strokes = useMemo(() => players.map((i) => ({ i, s: strokesFor(sim, i) })), [sim, players])
  return (
    <group>
      {strokes.map(({ i, s }) =>
        s.map((st, k) => {
          const strong = emphasis < 0 || emphasis === i
          const w = strong ? 4 : 2
          const ex = st.end.x, ey = st.end.y
          const px = -st.endDir.y, py = st.endDir.x
          let cap: [number, number, number][] | null = null
          if (st.kind === 'block') cap = [[ex + px * 0.7, 0.05, -(ey + py * 0.7)], [ex - px * 0.7, 0.05, -(ey - py * 0.7)]]
          else if (st.kind !== 'zone') {
            const bx = ex - st.endDir.x * 0.8, by = ey - st.endDir.y * 0.8
            cap = [[bx + px * 0.5, 0.05, -(by + py * 0.5)], [ex, 0.05, -ey], [bx - px * 0.5, 0.05, -(by - py * 0.5)]]
          }
          return (
            <group key={`${i}-${k}`}>
              <Line points={st.pts} color={st.color} lineWidth={w} dashed={st.dashed} dashSize={0.8} gapSize={0.5} transparent opacity={strong ? 0.95 : 0.55} depthWrite={false} renderOrder={3} />
              {cap && <Line points={cap} color={st.color} lineWidth={w} transparent opacity={strong ? 0.95 : 0.55} depthWrite={false} renderOrder={3} />}
              {st.kind === 'zone' && (
                <mesh position={[ex, 0.04, -ey]} rotation={[-Math.PI / 2, 0, 0]} renderOrder={3}>
                  <ringGeometry args={[2.6, 2.9, 40]} />
                  <meshBasicMaterial color={st.color} transparent opacity={strong ? 0.8 : 0.4} depthWrite={false} toneMapped={false} />
                </mesh>
              )}
            </group>
          )
        }),
      )}
    </group>
  )
}

/** Quiz markers: the guess (team colour) and, once revealed, the correct spot with a connector. */
export function QuizMarkers({ guess, answer, color }: { guess: Vec | null; answer: Vec | null; color: string }) {
  return (
    <group>
      {guess && (
        <group position={[guess.x, 0.06, -guess.y]}>
          <mesh rotation={[-Math.PI / 2, 0, 0]} renderOrder={4}>
            <ringGeometry args={[0.6, 1.0, 40]} />
            <meshBasicMaterial color={color} depthWrite={false} toneMapped={false} />
          </mesh>
          <mesh position={[0, 1.2, 0]}>
            <coneGeometry args={[0.35, 0.9, 16]} />
            <meshStandardMaterial color={color} emissive={color} emissiveIntensity={0.4} />
          </mesh>
        </group>
      )}
      {answer && (
        <group position={[answer.x, 0.06, -answer.y]}>
          <mesh rotation={[-Math.PI / 2, 0, 0]} renderOrder={4}>
            <ringGeometry args={[1.3, 1.6, 40]} />
            <meshBasicMaterial color="#5dff8a" depthWrite={false} toneMapped={false} />
          </mesh>
          <mesh rotation={[-Math.PI / 2, 0, 0]} renderOrder={4}>
            <circleGeometry args={[0.35, 24]} />
            <meshBasicMaterial color="#5dff8a" depthWrite={false} toneMapped={false} />
          </mesh>
        </group>
      )}
      {guess && answer && (
        <Line points={[[guess.x, 0.07, -guess.y], [answer.x, 0.07, -answer.y]]} color="#ffffff" lineWidth={2} dashed dashSize={0.5} gapSize={0.4} />
      )}
    </group>
  )
}
