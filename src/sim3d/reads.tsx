/**
 * Reads and looks, drawn over the 3D play (a teaching layer, not a game):
 *  - the QB's progression: numbered badges over his reads; the one he is looking at is lit, a covered read is
 *    struck through, the one he throws to is marked; a sight line runs from his eyes to the current read;
 *  - option plays: the read key (the man left unblocked) is tagged, with what he did and what the QB did;
 *  - coverage: every defender's job (rule-card role), dashed lines from man defenders to their man, and the
 *    area each zone defender owns shaded on the turf (deep zones and underneath zones in two tints);
 *  - the pre-snap read: the safety shell (0 / 1 / 2 high) and the box count against the blockers.
 * Positions follow the players every frame; states follow the playback time.
 */
import { Html, Line } from '@react-three/drei'
import { useFrame } from '@react-three/fiber'
import { useMemo, useRef } from 'react'
import * as THREE from 'three'
import { useScene } from './context'
import { samplePlayer, type SimResult } from './sim'
import type { ZoneRule } from '../playbook/model'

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

/**
 * The pre-snap read, from where everybody lines up:
 *  - shell: safeties 9.5+ yards deep between the numbers (0-high = no deep help, 1-high = middle closed, 2-high = middle open);
 *  - box: defenders within 7 yards of the ball and 2.5 yards outside the last man attached to the line, against
 *    the offense's blockers there (the line, attached ends and backs, minus the ball carrier).
 */
export function presnapRead(sim: SimResult) {
  const O = sim.players.filter((p) => p.team === 'O'), D = sim.players.filter((p) => p.team === 'D')
  const c = O.find((p) => p.pos === 'C') ?? O.find((p) => p.pos === 'QB')
  const bx = c?.start.x ?? 0
  const attached = O.filter((p) => p.pos !== 'QB' && Math.abs(p.start.x - bx) <= 9 && p.start.y > -2.2 && p.start.y < 0)
  const edge = attached.reduce((m, p) => Math.max(m, Math.abs(p.start.x - bx)), 4.4)
  const half = Math.min(edge, 8) + 2.5
  const deep = D.filter((p) => p.start.y >= 9.5 && Math.abs(p.start.x - bx) < 15).length
  const box = D.filter((p) => Math.abs(p.start.x - bx) <= half && p.start.y <= 7).length
  const inBox = O.filter((p) => p.pos !== 'QB' && Math.abs(p.start.x - bx) <= half)
  const backs = inBox.filter((p) => p.start.y < -2.2).length
  const blockers = inBox.length - (backs > 0 ? 1 : 0)
  const shell = deep === 0 ? '0-high: no deep help, expect pressure' : deep === 1 ? '1-high: middle of the field closed (Cover 1 / Cover 3 look)' : '2-high: middle of the field open (Cover 2 / Quarters / 2-Man look)'
  const count = box > blockers ? `${box} in the box vs ${blockers} blockers: they can outnumber the run, look to throw`
    : box < blockers ? `${box} in the box vs ${blockers} blockers: light box, numbers favor the run`
      : `${box} in the box vs ${blockers} blockers: even numbers, the run is a fair fight`
  return { deep, box, blockers, lines: [`Pre-snap: ${shell}`, count] }
}

/** Plain-words caption of the reads up to time t (shown under the field). */
export function readCaption(sim: SimResult, t: number): string[] {
  const out: string[] = []
  // before the snap (and on plays with nothing else to read) the caption is the pre-snap read
  const hasReads = sim.events.some((e) => e.kind === 'read') || (sim.key >= 0 && !!sim.option)
  if (t < 0.4 || !hasReads) out.push(...presnapRead(sim).lines)
  if (t < 0.4) return out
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

/** how far a zone reaches around its landmark (yd): half-width, half-depth, and how much deeper than the landmark it sits */
const ZONE_SIZE: Record<ZoneRule, [number, number, number]> = {
  deep3: [8.5, 8, 4], deepMid: [8.5, 8, 4], half: [12.5, 8, 4], quarter: [6.5, 8, 4], quarterSafety: [6.5, 8, 4], tampa: [5, 7, 2],
  curlFlat: [6, 4.5, -1], hookCurl: [4.5, 4, 0], hole: [4.5, 4, 0], robber: [5, 4, 0], flat: [5.5, 3.5, 0],
}
const DEEP = new Set<ZoneRule>(['deep3', 'deepMid', 'half', 'quarter', 'quarterSafety', 'tampa'])
const disc = new THREE.CircleGeometry(1, 48)
const ring = new THREE.RingGeometry(0.97, 1, 64)

/** The zone areas, shaded on the turf: deep zones in one tint, underneath zones in another. */
export function zonesOf(sim: SimResult) {
  const out: { i: number; x: number; y: number; rx: number; ry: number; deep: boolean }[] = []
  sim.players.forEach((p, i) => {
    if (p.team !== 'D') return
    const z = p.actions.find((a) => a.kind === 'zone')
    const at = z?.path[z.path.length - 1]
    if (!at) return
    const rule = p.rule?.job.kind === 'zone' ? p.rule.job.zone : undefined
    const [rx, ry, dy] = rule ? ZONE_SIZE[rule] : [5, 4, 0]
    out.push({ i, x: at.x, y: at.y + dy, rx, ry, deep: rule ? DEEP.has(rule) : at.y > 12 })
  })
  return out
}

function Zones() {
  const { sim } = useScene()
  const zones = useMemo(() => zonesOf(sim), [sim])
  return (
    <group>
      {zones.map((z) => (
        <group key={z.i} position={[z.x, 0.03, -z.y]} rotation={[-Math.PI / 2, 0, 0]} scale={[z.rx, z.ry, 1]} renderOrder={2}>
          <mesh geometry={disc}><meshBasicMaterial color={z.deep ? '#5ab0ff' : '#ffc94d'} transparent opacity={0.2} depthWrite={false} /></mesh>
          <mesh geometry={ring}><meshBasicMaterial color={z.deep ? '#5ab0ff' : '#ffc94d'} transparent opacity={0.75} depthWrite={false} /></mesh>
        </group>
      ))}
    </group>
  )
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
      {coverage && <Zones />}
      {coverage && sim.man.map((m) => <Tether key={`m${m.d}`} a={m.d} b={m.r} color="#d6a8ff" dashed />)}
    </group>
  )
}
