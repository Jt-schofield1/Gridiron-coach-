/**
 * The one SVG renderer for plays: editor canvas, playbook thumbnails and PDF
 * exports all draw through here so a play looks identical everywhere.
 * Units are field yards; the `theme` palette uses only theme CSS tokens and
 * the `print` palette is pure black on white for paper.
 */
import type { CSSProperties, ReactNode, Ref, SVGProps } from 'react'
import { FIELD, type Action, type Play, type PlayPlayer, type Vec } from './model'
import {
  HALF_W, NUMBERS_FROM_SIDELINE, ZONE_R, actionChains, arrowHead, endAngle, fitAspect, pathD, playBounds,
  polygonPoints, polylineD, samplePath, tBar, viewBoxOf, zigzag, type Box,
} from './geometry'

export interface Palette {
  kind: 'theme' | 'print'
  field: string; out: string; fieldLine: string; los: string; ink: string
  offFill: string; offStroke: string; def: string; route: string; block: string
  zone: string; zoneFill: string; label: string; selected: string; font: string
}

export const THEME: Palette = {
  kind: 'theme', field: 'var(--surface)', out: 'var(--surface-2)', fieldLine: 'var(--border)', los: 'var(--primary-ui)',
  ink: 'var(--text)', offFill: 'var(--surface)', offStroke: 'var(--text)', def: 'var(--secondary-text)',
  route: 'var(--primary-text)', block: 'var(--text)', zone: 'var(--secondary-text)', zoneFill: 'var(--secondary)',
  label: 'var(--muted)', selected: 'var(--primary-ui)', font: 'var(--font-sans)',
}

/** Paper output: black ink, light grey field lines (print is not themed UI). */
export const PRINT: Palette = {
  kind: 'print', field: '#ffffff', out: '#ffffff', fieldLine: '#cfcfcf', los: '#000000', ink: '#000000',
  offFill: '#ffffff', offStroke: '#000000', def: '#000000', route: '#000000', block: '#000000', zone: '#000000',
  zoneFill: '#000000', label: '#333333', selected: '#000000', font: 'helvetica',
}

/** Colors go in `style` for CSS variables, in attributes for print (svg2pdf-friendly). */
function paint(pal: Palette, c: { stroke?: string; fill?: string }): { style?: CSSProperties; stroke?: string; fill?: string } {
  const fill = c.fill ?? 'none'
  if (pal.kind === 'print') return { stroke: c.stroke ?? 'none', fill }
  return { style: { stroke: c.stroke ?? 'none', fill } }
}

export const PLAYER_R = 0.72
const OL = new Set(['LT', 'LG', 'C', 'RG', 'RT', 'T', 'G', 'OL'])
const DL = new Set(['DE', 'DT', 'NT', 'DL', 'E', 'N', 'T'])

export const FULL_VIEW: Box = { x0: -HALF_W - 0.8, x1: HALF_W + 0.8, y0: -13, y1: 23 }

export interface DiagramProps extends Omit<SVGProps<SVGSVGElement>, 'viewBox' | 'ref'> {
  play: Pick<Play, 'players' | 'side'> & Partial<Pick<Play, 'ballPath'>>
  palette?: Palette
  /** 'full' = whole field width, 'fit' = zoom to the drawn content at `aspect` */
  view?: Box | 'full' | 'fit'
  aspect?: number
  /** stroke weight multiplier (thumbnails read better a bit bolder) */
  weight?: number
  labels?: boolean
  yardLabels?: boolean
  positions?: Record<string, Vec>
  dimActions?: boolean
  selectedId?: string | null
  selectedAction?: number | null
  ball?: { p: Vec; h: number } | null
  /** Ghosted opposing look drawn under the play (not part of the play). */
  ghost?: PlayPlayer[]
  /** Drawn on the field, under everything else (e.g. a photo to trace). */
  underlay?: ReactNode
  svgRef?: Ref<SVGSVGElement>
  children?: ReactNode
  title?: string
}

export function diagramBox(play: Pick<Play, 'players'>, view: DiagramProps['view'], aspect: number): Box {
  if (view === 'full' || view === undefined) return FULL_VIEW
  if (view === 'fit') return fitAspect(playBounds(play, 2.2), aspect, 30)
  return view
}

export function PlayDiagram({
  play, palette = THEME, view = 'full', aspect = 1.6, weight = 1, labels = true, yardLabels = false, positions, dimActions,
  selectedId, selectedAction, ball, ghost, underlay, svgRef, children, title, ...rest
}: DiagramProps) {
  const pal = palette
  const box = diagramBox(play, view, aspect)
  const sw = 0.2 * weight
  const posOf = (pl: PlayPlayer) => positions?.[pl.id] ?? pl.at
  const byId = new Map(play.players.map((p) => [p.id, p]))

  return (
    <svg ref={svgRef} viewBox={viewBoxOf(box)} xmlns="http://www.w3.org/2000/svg" role="img" aria-label={title ?? 'Play diagram'}
      preserveAspectRatio="xMidYMid meet" {...rest}>
      {title && <title>{title}</title>}
      <FieldLayer pal={pal} box={box} sw={sw} yardLabels={yardLabels} />
      {underlay}
      {ghost && (
        <g opacity={0.28}>
          {ghost.map((pl) => <Glyph key={`g-${pl.id}`} pl={pl} at={pl.at} pal={pal} sw={sw} labels={false} />)}
        </g>
      )}
      <g opacity={dimActions ? 0.28 : 1} strokeLinecap="round" strokeLinejoin="round">
        {play.players.map((pl) =>
          actionChains(pl).map(({ action, index, points }) => (
            <g key={`${pl.id}-${index}`} data-action={action.kind} data-owner={pl.id}>
              <ActionShape action={action} points={points} pl={pl} pal={pal} sw={sw}
                targetAt={action.target ? (byId.get(action.target) ? posOf(byId.get(action.target)!) : undefined) : undefined}
                selected={selectedId === pl.id && (selectedAction == null || selectedAction === index)} labels={labels} />
            </g>
          )),
        )}
      </g>
      {selectedId && byId.get(selectedId) && (
        <circle cx={posOf(byId.get(selectedId)!).x} cy={-posOf(byId.get(selectedId)!).y} r={PLAYER_R + 0.6} strokeWidth={sw * 1.3}
          fillOpacity={0.14} {...paint(pal, { stroke: pal.selected, fill: pal.selected })} />
      )}
      <g>
        {play.players.map((pl) => <Glyph key={pl.id} pl={pl} at={posOf(pl)} pal={pal} sw={sw} labels={labels} />)}
      </g>
      {ball && <Ball pal={pal} p={ball.p} h={ball.h} />}
      {children}
    </svg>
  )
}

function FieldLayer({ pal, box, sw, yardLabels }: { pal: Palette; box: Box; sw: number; yardLabels: boolean }) {
  const lines: ReactNode[] = []
  const y0 = Math.floor((box.y0 - 30) / 5) * 5, y1 = Math.ceil((box.y1 + 30) / 5) * 5
  for (let y = y0; y <= y1; y++) {
    if (y === 0) continue
    if (y % 5 === 0) {
      lines.push(<line key={`y${y}`} x1={-HALF_W} x2={HALF_W} y1={-y} y2={-y} strokeWidth={sw * (y % 10 === 0 ? 0.9 : 0.6)} {...paint(pal, { stroke: pal.fieldLine })} />)
    } else {
      for (const hx of [-FIELD.hash, FIELD.hash]) lines.push(<line key={`h${y}${hx}`} x1={hx - 0.35} x2={hx + 0.35} y1={-y} y2={-y} strokeWidth={sw * 0.6} {...paint(pal, { stroke: pal.fieldLine })} />)
      for (const sx of [-HALF_W + 0.2, HALF_W - 0.9]) lines.push(<line key={`s${y}${sx}`} x1={sx} x2={sx + 0.7} y1={-y} y2={-y} strokeWidth={sw * 0.6} {...paint(pal, { stroke: pal.fieldLine })} />)
    }
  }
  const nx = HALF_W - NUMBERS_FROM_SIDELINE
  return (
    <g>
      <rect x={box.x0 - 60} y={-box.y1 - 60} width={box.x1 - box.x0 + 120} height={box.y1 - box.y0 + 120} {...paint(pal, { fill: pal.out })} />
      <rect x={-HALF_W} y={-y1} width={HALF_W * 2} height={y1 - y0} {...paint(pal, { fill: pal.field })} />
      {lines}
      <line x1={-HALF_W} x2={-HALF_W} y1={-y1} y2={-y0} strokeWidth={sw * 1.4} {...paint(pal, { stroke: pal.fieldLine })} />
      <line x1={HALF_W} x2={HALF_W} y1={-y1} y2={-y0} strokeWidth={sw * 1.4} {...paint(pal, { stroke: pal.fieldLine })} />
      <line x1={-HALF_W} x2={HALF_W} y1={0} y2={0} strokeWidth={sw * 0.9} strokeOpacity={0.75} {...paint(pal, { stroke: pal.los })} />
      {yardLabels && [-10, -5, 5, 10, 15, 20].map((y) => [-nx - 2.6, nx + 2.6].map((x) => (
        <text key={`l${y}${x}`} x={x} y={-y + 0.45} textAnchor="middle" fontSize={1.25} fontWeight={600}
          fontFamily={pal.font} fontStretch={pal.kind === 'theme' ? '75%' : undefined} fillOpacity={0.7} {...paint(pal, { fill: pal.label })}>{y > 0 ? `+${y}` : y}</text>
      )))}
    </g>
  )
}

function Glyph({ pl, at, pal, sw, labels }: { pl: PlayPlayer; at: Vec; pal: Palette; sw: number; labels: boolean }) {
  const R = PLAYER_R
  const x = at.x, y = -at.y
  const pos = pl.pos.toUpperCase()
  if (pl.team === 'O') {
    const isCenter = pos === 'C'
    const label = OL.has(pos) ? '' : pl.pos.slice(0, 3)
    const fs = label.length <= 1 ? 0.95 : label.length === 2 ? 0.74 : 0.56
    return (
      <g data-player={pl.id}>
        {isCenter
          ? <rect x={x - R * 0.92} y={y - R * 0.92} width={R * 1.84} height={R * 1.84} strokeWidth={sw * 1.1} {...paint(pal, { stroke: pal.offStroke, fill: pal.offFill })} />
          : <circle cx={x} cy={y} r={R} strokeWidth={sw * 1.1} {...paint(pal, { stroke: pal.offStroke, fill: pal.offFill })} />}
        {label && labels !== false && (
          <text x={x} y={y + fs * 0.36} textAnchor="middle" fontSize={fs} fontWeight={700} fontFamily={pal.font} fontStretch={pal.kind === 'theme' ? '75%' : undefined} {...paint(pal, { fill: pal.ink })}>{label}</text>
        )}
      </g>
    )
  }
  const d = R * 0.82
  const isDL = DL.has(pos)
  return (
    <g data-player={pl.id}>
      {/* invisible disc keeps the glyph easy to grab and visually separated from lines beneath */}
      <circle cx={x} cy={y} r={R} fillOpacity={0.85} {...paint(pal, { fill: pal.field })} />
      {isDL
        ? <polyline points={`${x - d},${y - d} ${x},${y + d} ${x + d},${y - d}`} strokeWidth={sw * 1.5} strokeLinecap="round" strokeLinejoin="round" {...paint(pal, { stroke: pal.def })} />
        : <path d={`M${x - d} ${y - d}L${x + d} ${y + d}M${x + d} ${y - d}L${x - d} ${y + d}`} strokeWidth={sw * 1.5} strokeLinecap="round" {...paint(pal, { stroke: pal.def })} />}
      {labels && (
        <text x={x} y={y - R - 0.35} textAnchor="middle" fontSize={0.78} fontWeight={700} fontFamily={pal.font} fontStretch={pal.kind === 'theme' ? '75%' : undefined} {...paint(pal, { fill: pal.def })}>{pl.pos.slice(0, 3)}</text>
      )}
    </g>
  )
}

function Arrow({ pts, pal, color, sw }: { pts: Vec[]; pal: Palette; color: string; sw: number }) {
  const tip = pts[pts.length - 1]
  const head = arrowHead(tip, endAngle(pts), 0.75 + sw * 1.2, 0.45)
  return <polygon points={polygonPoints(head)} strokeWidth={sw * 0.6} strokeLinejoin="round" {...paint(pal, { stroke: color, fill: color })} />
}

/** Trim the end of a polyline so a line doesn't poke through its arrowhead. */
function trimEnd(pts: Vec[], by: number): Vec[] {
  if (pts.length < 2) return pts
  const a = pts[pts.length - 2], b = pts[pts.length - 1]
  const L = Math.hypot(b.x - a.x, b.y - a.y)
  if (L <= by) return pts
  const k = (L - by) / L
  return [...pts.slice(0, -1), { x: a.x + (b.x - a.x) * k, y: a.y + (b.y - a.y) * k }]
}

export function ActionShape({ action, points, pl, pal, sw, targetAt, selected, labels }: {
  action: Action; points: Vec[]; pl: PlayPlayer; pal: Palette; sw: number; targetAt?: Vec; selected?: boolean; labels?: boolean
}) {
  const style = action.style ?? 'sharp'
  const w = selected ? sw * 1.35 : sw
  const defense = pl.team === 'D'
  switch (action.kind) {
    case 'route':
    case 'run':
    case 'blitz': {
      if (points.length < 2) return null
      const color = defense ? pal.def : action.kind === 'run' ? pal.route : pal.route
      const width = action.kind === 'run' ? w * 1.5 : w
      const poly = samplePath(points, style)
      const head = 0.75 + width * 1.2
      return (
        <g>
          {style === 'curve' && points.length >= 3
            ? <path d={pathD(points, 'curve')} strokeWidth={width} {...paint(pal, { stroke: color })} />
            : <path d={polylineD(trimEnd(poly, head * 0.6))} strokeWidth={width} {...paint(pal, { stroke: color })} />}
          <Arrow pts={poly} pal={pal} color={color} sw={width} />
        </g>
      )
    }
    case 'block': {
      if (points.length < 2) return null
      const poly = samplePath(points, style)
      const [a, b] = tBar(poly[poly.length - 1], endAngle(poly), 0.8)
      const color = defense ? pal.def : pal.block
      return (
        <g>
          <path d={pathD(points, style)} strokeWidth={w} {...paint(pal, { stroke: color })} />
          <path d={polylineD([a, b])} strokeWidth={w * 1.15} {...paint(pal, { stroke: color })} />
        </g>
      )
    }
    case 'motion': {
      if (points.length < 2) return null
      const poly = samplePath(points, style)
      const zz = zigzag(poly)
      return <path d={polylineD(zz)} strokeWidth={w * 0.9} {...paint(pal, { stroke: defense ? pal.def : pal.block })} />
    }
    case 'pass':
    case 'handoff': {
      if (points.length < 2) return null
      return <path d={pathD(points, style)} strokeWidth={w * 0.85} {...paint(pal, { stroke: pal.block })} strokeDasharray={action.kind === 'handoff' ? `${0.5} ${0.45}` : undefined} />
    }
    case 'zone': {
      if (points.length < 2) return null
      const c = points[points.length - 1]
      return (
        <g>
          <path d={pathD(points, style)} strokeWidth={w * 0.8} strokeDasharray="0.6 0.5" {...paint(pal, { stroke: pal.zone })} />
          <ellipse cx={c.x} cy={-c.y} rx={ZONE_R.x} ry={ZONE_R.y} strokeWidth={w * 0.8} strokeDasharray="0.7 0.45"
            fillOpacity={pal.kind === 'print' ? 0.06 : 0.1} {...paint(pal, { stroke: pal.zone, fill: pal.zoneFill })} />
          {labels && action.label && (
            <text x={c.x} y={-c.y + 0.3} textAnchor="middle" fontSize={0.85} fontWeight={700} fontFamily={pal.font} fontStretch={pal.kind === 'theme' ? '75%' : undefined} {...paint(pal, { fill: pal.zone })}>{action.label}</text>
          )}
        </g>
      )
    }
    case 'man': {
      const to = targetAt ?? points[points.length - 1]
      if (!to || points.length < 1) return null
      return <path d={polylineD([points[0], to])} strokeWidth={w * 0.8} strokeDasharray="0.35 0.45" {...paint(pal, { stroke: pal.def })} />
    }
    default:
      return null
  }
}

function Ball({ pal, p, h }: { pal: Palette; p: Vec; h: number }) {
  const s = 1 + h * 0.7
  return (
    <g>
      {h > 0.02 && <ellipse cx={p.x} cy={-p.y} rx={0.35} ry={0.22} fillOpacity={0.18} {...paint(pal, { fill: pal.ink })} />}
      <g transform={`translate(${p.x} ${-p.y - h * 2.2}) scale(${s}) rotate(-30)`}>
        <ellipse rx={0.48} ry={0.3} strokeWidth={0.06} {...paint(pal, { fill: pal.ink, stroke: pal.field })} />
        <line x1={-0.18} x2={0.18} y1={0} y2={0} strokeWidth={0.06} {...paint(pal, { stroke: pal.field })} />
      </g>
    </g>
  )
}
