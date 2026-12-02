/**
 * Reads and looks, drawn over the 3D play (a teaching layer, not a game):
 *  - the QB's progression: numbered badges over his reads; the one he is looking at is lit, a covered read is
 *    struck through, the one he throws to is marked; a sight line runs from his eyes to the current read;
 *  - option plays: the read key (the man left unblocked) is tagged, with what he did and what the QB did;
 *  - coverage: every defender's job (rule-card role), and dashed lines from man defenders to their man.
 * Positions follow the players every frame; states follow the playback time.
 */
import { Html, Line } from '@react-three/drei'
import { useFrame } from '@react-three/fiber'
import { useMemo, useRef } from 'react'
import * as THREE from 'three'
import { useScene } from './context'
import { samplePlayer, type SimResult } from './sim'

const S = { x: 0, y: 0, heading: 0, speed: 0, phase: 0, flags: 0 }
const HEAD = 2.55 // badge height above the turf (yd)

/** one look: at receiver i from t until `until` (the next look or the throw), and what he saw */
export interface ReadStep { i: number; step: number; t: number; until: number; open?: boolean }

/** The QB's progression as the sim ran it: every read he looked at, in order, with when and what he saw. */
export function progressionOf(sim: SimResult) {
  const pass = sim.offense.ballPath?.find((b) => b.kind === 'pass')
  const ids = pass?.reads ?? []
  const order = ids.map((id) => sim.players.findIndex((p) => p.team === 'O' && p.id === id)).filter((i) => i >= 0)
  const thrown = sim.events.find((e) => e.kind === 'pass')
  const ev = sim.events.filter((e) => e.kind === 'read')
  const looks: ReadStep[] = ev.map((e, k) => ({ i: e.b!, step: e.step ?? 0, t: e.t, until: ev[k + 1]?.t ?? thrown?.t ?? Infinity, open: e.open }))
  const qb = ev[0]?.a ?? -1
  return { order, looks, qb, thrownTo: thrown?.b ?? -1, thrownT: thrown?.t ?? Infinity }
}

/** Plain-words caption of the reads up to time t (shown under the field). */
export function readCaption(sim: SimResult, t: number): string[] {
  const out: string[] = []
  const { looks, thrownTo, thrownT } = progressionOf(sim)
  const name = (i: number) => `${sim.players[i].id} (#${sim.players[i].number})`
  for (const l of looks) {
    if (l.t > t) break
    // what he saw is only known when he acts on it: moves on (covered) or lets it go (open)
    const verdict = t < l.until ? 'reading...' : l.open ? 'open, throw it' : 'covered'
    out.push(`Read ${l.step + 1}: ${name(l.i)} - ${verdict}`)
  }
  if (thrownTo >= 0 && t >= thrownT && !looks.length) out.push(`Throw: ${name(thrownTo)}`)
  if (sim.key >= 0 && sim.option) {
    const k = sim.players[sim.key]
    out.push(`Read key: ${k.pos} (#${k.number}), left unblocked`)
    if (t >= sim.option.t) {
      out.push(sim.option.kind === 'keep' ? 'He takes the back: QB keeps it'
        : sim.option.kind === 'give' ? 'He stays home: QB gives it'
          : 'He takes the QB: pitch it')
    }
  }
  return out
}

function Badge({ i, children, tone }: { i: number; children: React.ReactNode; tone: 'lit' | 'quiet' | 'done' | 'no' }) {
  const { sim, pb } = useScene()
  const g = useRef<THREE.Group>(null)
  useFrame(() => {
    if (!g.current) return
    samplePlayer(sim, i, pb.t, S)
    g.current.position.set(S.x, HEAD, -S.y)
  })
  const cls = tone === 'lit' ? 'bg-primary text-on-primary scale-110'
    : tone === 'done' ? 'bg-ink text-surface'
      : tone === 'no' ? 'bg-surface/80 text-muted line-through'
        : 'bg-surface/90 text-ink'
  return (
    <group ref={g}>
      <Html center zIndexRange={[20, 0]} style={{ pointerEvents: 'none' }}>
        <div className={`-skew-x-12 whitespace-nowrap px-1.5 py-0.5 font-display text-sm leading-none shadow-md transition-transform ${cls}`}>{children}</div>
      </Html>
    </group>
  )
}

/** A line between two players (or the QB's eyes and his read), updated every frame. */
function Tether({ a, b, color, dashed, h0 = 0.08, h1 = 0.08 }: { a: number; b: number; color: string; dashed?: boolean; h0?: number; h1?: number }) {
  const { sim, pb } = useScene()
  const ref = useRef<{ geometry: { setPositions(p: number[]): void }; computeLineDistances?: () => void } | null>(null)
  const pts = useMemo(() => [[0, 0, 0], [0, 0, 1]] as [number, number, number][], [])
  useFrame(() => {
    const l = ref.current
    if (!l) return
    samplePlayer(sim, a, pb.t, S)
    const ax = S.x, ay = S.y
    samplePlayer(sim, b, pb.t, S)
    l.geometry.setPositions([ax, h0, -ay, S.x, h1, -S.y])
    l.computeLineDistances?.()
  })
  return <Line ref={ref as never} points={pts} color={color} lineWidth={2.5} dashed={dashed} dashSize={0.6} gapSize={0.4} transparent opacity={0.9} depthWrite={false} renderOrder={4} />
}

export function ReadsLayer({ t, reads, coverage }: { t: number; reads: boolean; coverage: boolean }) {
  const { sim } = useScene()
  const prog = useMemo(() => progressionOf(sim), [sim])
  const current = useMemo(() => {
    let c: ReadStep | null = null
    for (const l of prog.looks) if (l.t <= t) c = l
    return c
  }, [prog, t])
  const ink = '#ffffff' // whiteboard marker (diagram ink, like the route lines)
  return (
    <group>
      {reads && prog.order.map((i, k) => {
        const seen = prog.looks.filter((l) => l.i === i && l.t <= t)
        const thrown = prog.thrownTo === i && t >= prog.thrownT
        const tone = thrown ? 'done' : current?.i === i && t < prog.thrownT ? 'lit' : seen.some((l) => l.open === false && t >= l.until) ? 'no' : 'quiet'
        return <Badge key={`r${i}`} i={i} tone={tone}>{thrown ? `${k + 1} ✓` : k + 1}</Badge>
      })}
      {reads && current && t < prog.thrownT && prog.qb >= 0 && <Tether a={prog.qb} b={current.i} color={ink} h0={1.9} h1={1.5} />}
      {reads && sim.key >= 0 && (
        <Badge i={sim.key} tone={sim.option && t >= sim.option.t ? 'done' : 'lit'}>
          {sim.option && t >= sim.option.t ? (sim.option.kind === 'keep' ? 'KEY: crashed' : sim.option.kind === 'give' ? 'KEY: stayed' : 'KEY: took QB') : 'READ KEY'}
        </Badge>
      )}
      {coverage && sim.players.map((p, i) => (p.team === 'D' && p.rule?.role ? <Badge key={`c${i}`} i={i} tone="quiet">{p.rule.role}</Badge> : null))}
      {coverage && sim.man.map((m) => <Tether key={`m${m.d}`} a={m.d} b={m.r} color="#d6a8ff" dashed />)}
    </group>
  )
}
