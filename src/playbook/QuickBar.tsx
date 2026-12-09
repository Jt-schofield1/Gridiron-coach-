/**
 * The one-tap assignment strip: tap a player, tap "Post". It slides up from the bottom of the field
 * (thumb reach on an iPad held in both hands) and stays out of the way of the play itself.
 * Each chip draws its own route glyph from the same preset function that builds the action,
 * so the picture on the chip is exactly what lands on the field.
 */
import { AnimatePresence, motion } from 'motion/react'
import { ChevronRight, Minus, PenLine, Plus, X } from 'lucide-react'
import { memo, useMemo } from 'react'
import type { Action, PlayPlayer, Vec } from './model'
import { pathD, samplePath, arrowHead, endAngle, polygonPoints, tBar } from './geometry'
import { currentPreset, presetsFor, quickRole, type Preset, type QuickRole } from './quick'
import { spring } from '../ui/kit'

const ROLE_TITLE: Record<QuickRole, string> = {
  receiver: 'Route', back: 'Job', qb: 'Drop', line: 'Block', defender: 'Job',
}

/** A stand-in player for drawing chip glyphs: a left-side receiver, so "inside" reads to the right. */
const SAMPLE: Record<QuickRole, PlayPlayer> = {
  receiver: { id: 's', pos: 'X', team: 'O', at: { x: -14, y: -1 }, actions: [] },
  back: { id: 's', pos: 'RB', team: 'O', at: { x: 0, y: -5 }, actions: [] },
  qb: { id: 's', pos: 'QB', team: 'O', at: { x: 0, y: -1.2 }, actions: [] },
  line: { id: 's', pos: 'LG', team: 'O', at: { x: 0, y: -0.6 }, actions: [] },
  defender: { id: 's', pos: 'LB', team: 'D', at: { x: -6, y: 5 }, actions: [] },
}
const SAMPLE_WR: PlayPlayer = { id: 'w', pos: 'X', team: 'O', at: { x: -12, y: -1 }, actions: [] }

export const QuickBar = memo(function QuickBar({ player, onPick, onDepth, onNext, onDraw, onClose }: {
  player: PlayPlayer
  onPick: (p: Preset) => void
  onDepth: (step: number) => void
  onNext: (() => void) | null
  onDraw: () => void
  onClose: () => void
}) {
  const role = quickRole(player)
  const presets = presetsFor(role)
  const cur = currentPreset(player)
  const curPreset = cur && presets.find((p) => p.id === cur.id)
  return (
    <motion.div role="toolbar" aria-label={`Quick ${ROLE_TITLE[role].toLowerCase()} for ${player.pos}`} data-testid="quick-bar"
      initial={{ y: 40, opacity: 0 }} animate={{ y: 0, opacity: 1 }} exit={{ y: 40, opacity: 0 }} transition={spring}
      className="pointer-events-auto absolute inset-x-2 bottom-2 z-20 mx-auto max-w-4xl border border-line border-t-4 border-t-primary bg-surface shadow-xl sm:inset-x-3 sm:bottom-3">
      <div className="flex items-center gap-1 border-b border-line py-1 pl-3 pr-1">
        <span className="font-display text-2xl leading-none">{player.pos}</span>
        <span className="ml-1 truncate text-sm font-semibold text-muted">{curPreset ? curPreset.hint : `Tap a ${ROLE_TITLE[role].toLowerCase()}, or draw your own`}</span>
        <div className="ml-auto flex shrink-0 items-center">
          <AnimatePresence initial={false}>
            {cur?.depth !== undefined && curPreset && (
              <motion.div key="depth" initial={{ opacity: 0, scale: 0.9 }} animate={{ opacity: 1, scale: 1 }} exit={{ opacity: 0, scale: 0.9 }} transition={spring}
                className="mr-1 flex items-center border-2 border-line" data-testid="depth-stepper">
                <button type="button" className="grid size-11 place-items-center hover:bg-surface-2 disabled:opacity-30" aria-label="Shorter"
                  disabled={cur.depth <= (curPreset.min ?? -99)} onClick={() => onDepth(-1)}><Minus className="size-4" /></button>
                <span className="w-16 text-center font-jersey text-xl tabular-nums" aria-live="polite" data-testid="depth">{cur.depth} yd</span>
                <button type="button" className="grid size-11 place-items-center hover:bg-surface-2 disabled:opacity-30" aria-label="Deeper"
                  disabled={cur.depth >= (curPreset.max ?? 99)} onClick={() => onDepth(1)}><Plus className="size-4" /></button>
              </motion.div>
            )}
          </AnimatePresence>
          {onNext && (
            <button type="button" onClick={onNext} data-testid="quick-next"
              className="inline-flex min-h-11 items-center gap-0.5 px-3 font-semibold hover:bg-surface-2">Next<ChevronRight className="size-4" /></button>
          )}
          <button type="button" onClick={onClose} aria-label="Close quick assignments" className="grid size-11 place-items-center text-muted hover:bg-surface-2"><X className="size-5" /></button>
        </div>
      </div>
      <div className="flex gap-0 overflow-x-auto overscroll-x-contain px-1 py-1 [scrollbar-width:thin]">
        {presets.map((p) => (
          <motion.button key={p.id} type="button" whileTap={{ scale: 0.92 }} transition={spring} onClick={() => onPick(p)}
            aria-pressed={cur?.id === p.id} data-preset={p.id} title={p.hint}
            className="relative flex min-h-16 w-[68px] shrink-0 flex-col items-center justify-center gap-0.5 px-1 text-[12px] font-semibold">
            {cur?.id === p.id && <motion.span layoutId="quick-on" transition={spring} className="absolute inset-x-1 inset-y-0.5 -skew-x-12 bg-primary" />}
            <span className={`relative flex flex-col items-center ${cur?.id === p.id ? 'text-on-primary' : 'text-ink'}`}>
              <Glyph preset={p} role={role} />
              <span className="whitespace-nowrap leading-tight">{p.label}</span>
            </span>
          </motion.button>
        ))}
        <div className="mx-1 w-px shrink-0 self-stretch bg-line" />
        <button type="button" onClick={onDraw} data-testid="quick-draw"
          className="flex min-h-16 w-[68px] shrink-0 flex-col items-center justify-center gap-0.5 text-[12px] font-semibold text-ink hover:bg-surface-2">
          <PenLine className="size-7" strokeWidth={1.75} />Draw
        </button>
      </div>
    </motion.div>
  )
})

/** Tiny picture of a preset, drawn from the preset itself. */
const Glyph = memo(function Glyph({ preset, role }: { preset: Preset; role: QuickRole }) {
  const shape = useMemo(() => {
    const pl = SAMPLE[role]
    const a = preset.build(pl, preset.depth ?? 0, { players: [pl, SAMPLE_WR] })
    if (!a) return null
    // Squash depth (square root) so a 25-yard go and a 2-yard flat both read at chip size.
    const sq = (q: Vec): Vec => { const dy = q.y - pl.at.y; return { x: pl.at.x + (q.x - pl.at.x) * 0.55, y: pl.at.y + Math.sign(dy) * Math.sqrt(Math.abs(dy)) * 2.2 } }
    return { a: { ...a, path: a.path.map(sq) }, start: pl.at }
  }, [preset, role])
  if (!shape) return <span className="size-7" />
  const { a, start } = shape
  const pts: Vec[] = [start, ...a.path]
  const xs = pts.map((p) => p.x), ys = pts.map((p) => -p.y)
  const pad = 1.4
  let x0 = Math.min(...xs) - pad, x1 = Math.max(...xs) + pad, y0 = Math.min(...ys) - pad, y1 = Math.max(...ys) + pad
  const s = Math.max(x1 - x0, y1 - y0)
  const cx = (x0 + x1) / 2, cy = (y0 + y1) / 2
  x0 = cx - s / 2; y0 = cy - s / 2
  const sw = s / 14
  return (
    <svg viewBox={`${x0} ${y0} ${s} ${s}`} className="size-8" aria-hidden="true" fill="none" stroke="currentColor" strokeWidth={sw} strokeLinecap="round" strokeLinejoin="round">
      <GlyphShape a={a} start={start} sw={sw} />
      <circle cx={start.x} cy={-start.y} r={sw * 1.3} fill="currentColor" stroke="none" />
    </svg>
  )
})

function GlyphShape({ a, start, sw }: { a: Action; start: Vec; sw: number }) {
  if (a.kind === 'zone') {
    const c = a.path[0]
    return <><line x1={start.x} y1={-start.y} x2={c.x} y2={-c.y} strokeDasharray={`${sw * 1.5} ${sw * 1.2}`} /><ellipse cx={c.x} cy={-c.y} rx={sw * 4} ry={sw * 2.6} /></>
  }
  if (a.kind === 'man') {
    const c = a.path[0]
    return <><line x1={start.x} y1={-start.y} x2={c.x} y2={-c.y} strokeDasharray={`${sw * 1.5} ${sw * 1.2}`} /><circle cx={c.x} cy={-c.y} r={sw * 2} /></>
  }
  const pts = [start, ...a.path]
  const sampled = samplePath(pts, a.style ?? 'sharp')
  const ang = endAngle(sampled)
  const tip = pts[pts.length - 1]
  if (a.kind === 'block') {
    const [l, r] = tBar(tip, ang, sw * 2.6)
    return <><path d={pathD(pts, a.style ?? 'sharp')} /><line x1={l.x} y1={-l.y} x2={r.x} y2={-r.y} /></>
  }
  const head = arrowHead(tip, ang, sw * 3.2)
  return <><path d={pathD(pts, a.style ?? 'sharp')} strokeDasharray={a.kind === 'pass' ? `${sw * 1.4} ${sw}` : undefined} /><polygon points={polygonPoints(head)} fill="currentColor" stroke="none" /></>
}
