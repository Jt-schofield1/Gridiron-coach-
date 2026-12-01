import { useRef, useState, type PointerEvent as RPointerEvent } from 'react'
import type { Stroke } from './model'
import { arrowHead, arrowTail, ellipseOf, smoothPath, thin, type P } from './telestrate'

export type Tool = Stroke['tool']
const INK: Record<Stroke['color'], string> = { primary: 'var(--primary)', dark: 'var(--text)', light: 'var(--surface)' }
const W = 1000

/**
 * Broadcast telestrator over the paused frame. Pointer events, so mouse,
 * finger and Apple Pencil all draw; once a Pencil is seen, finger touches are
 * ignored (palm rejection). Strokes are stored in 0..1 video coordinates.
 */
export default function Telestrator({ ratio, strokes, time, visible, active, tool, color, onAdd }: {
  ratio: number; strokes: Stroke[]; time: number; visible: boolean; active: boolean; tool: Tool; color: Stroke['color']; onAdd: (s: Stroke) => void
}) {
  const H = W / ratio
  const svg = useRef<SVGSVGElement>(null)
  const pen = useRef(false)
  const pointer = useRef<number | null>(null)
  const [cur, setCur] = useState<P[] | null>(null)

  const at = (e: { clientX: number; clientY: number }): P => {
    const r = svg.current!.getBoundingClientRect()
    return { x: ((e.clientX - r.left) / r.width) * W, y: ((e.clientY - r.top) / r.height) * H }
  }
  const down = (e: RPointerEvent<SVGSVGElement>) => {
    if (!active) return
    if (e.pointerType === 'pen') pen.current = true
    else if (e.pointerType === 'touch' && pen.current) return
    e.currentTarget.setPointerCapture(e.pointerId)
    pointer.current = e.pointerId
    setCur([at(e)])
  }
  const move = (e: RPointerEvent<SVGSVGElement>) => {
    if (pointer.current !== e.pointerId || !cur) return
    const evs = (e.nativeEvent as PointerEvent).getCoalescedEvents?.() ?? [e.nativeEvent]
    setCur((c) => (c ? [...c, ...evs.map(at)] : c))
  }
  const up = (e: RPointerEvent<SVGSVGElement>) => {
    if (pointer.current !== e.pointerId || !cur) return
    pointer.current = null
    const pts = cur
    setCur(null)
    const a = pts[0]
    const b = pts[pts.length - 1]
    const span = Math.max(...pts.map((p) => Math.hypot(p.x - a.x, p.y - a.y)))
    if (span < 12) return
    const kept = tool === 'circle' ? [a, b] : thin(pts, 6)
    onAdd({ id: crypto.randomUUID(), tool, color, t: time, pts: kept.map((p) => ({ x: p.x / W, y: p.y / H })) })
  }

  const shown = active ? strokes : visible ? strokes.filter((s) => Math.abs(s.t - time) < 0.35) : []
  const live: Stroke | null = cur ? { id: 'live', tool, color, t: time, pts: (tool === 'circle' ? [cur[0], cur[cur.length - 1]] : cur).map((p) => ({ x: p.x / W, y: p.y / H })) } : null

  return (
    <svg ref={svg} viewBox={`0 0 ${W} ${H}`} preserveAspectRatio="none" data-testid="telestrator"
      className={`absolute inset-0 size-full ${active ? 'cursor-crosshair touch-none' : 'pointer-events-none'}`}
      onPointerDown={down} onPointerMove={move} onPointerUp={up} onPointerCancel={() => { pointer.current = null; setCur(null) }}>
      {active && <rect x="3" y="3" width={W - 6} height={H - 6} fill="none" style={{ stroke: 'var(--primary-soft)' }} strokeWidth="6" strokeDasharray="22 14" />}
      {[...shown, ...(live ? [live] : [])].map((s) => <Mark key={s.id} s={s} H={H} />)}
    </svg>
  )
}

function Mark({ s, H }: { s: Stroke; H: number }) {
  const pts = s.pts.map((p) => ({ x: p.x * W, y: p.y * H }))
  const ink = INK[s.color]
  const layers = (d: string) => (
    <>
      <path d={d} fill="none" style={{ stroke: s.color === 'dark' ? 'var(--surface)' : 'var(--text)' }} strokeOpacity={0.55} strokeWidth={11} strokeLinecap="round" strokeLinejoin="round" />
      <path d={d} fill="none" style={{ stroke: ink }} strokeWidth={6} strokeLinecap="round" strokeLinejoin="round" />
    </>
  )
  if (s.tool === 'circle' && pts.length >= 2) {
    const e = ellipseOf(pts[0], pts[pts.length - 1])
    const d = `M${e.cx - e.rx} ${e.cy}a${e.rx} ${e.ry} 0 1 0 ${2 * e.rx} 0a${e.rx} ${e.ry} 0 1 0 ${-2 * e.rx} 0`
    return <g data-stroke="circle">{layers(d)}</g>
  }
  const body = smoothPath(pts)
  if (s.tool === 'arrow' && pts.length >= 2) {
    const tip = pts[pts.length - 1]
    const [l, r] = arrowHead(arrowTail(pts), tip, 34)
    return <g data-stroke="arrow">{layers(`${body}M${l.x} ${l.y}L${tip.x} ${tip.y}L${r.x} ${r.y}`)}</g>
  }
  return <g data-stroke="pen">{layers(body)}</g>
}
