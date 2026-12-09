import { AnimatePresence, motion, useReducedMotion } from 'motion/react'
import {
  ChevronLeft, FlipHorizontal2, GitBranchPlus, Keyboard, PanelRightClose, PanelRightOpen, Pause, ZoomIn, ZoomOut, Play as PlayIcon, Plus, Redo2, RotateCcw, Trash2, Undo2, X,
} from 'lucide-react'
import { useCallback, useEffect, useMemo, useRef, useState, type PointerEvent as RPointerEvent, type ReactNode } from 'react'
import { Button, Chip, Field, Group, HashRule, Jersey, Segmented, Slab, inputCls, spring } from '../ui/kit'
import { DEFENSE_FRONTS, OFFENSE_FORMATIONS } from './formations'
import {
  actionChains, dist, fitAspect, mirrorPlay, playBounds, type Box, movePlayer, pathD, polylineD, polylineDistance, samplePath, snapPoint, snapPosition, type Guide,
} from './geometry'
import * as H from './history'
import { type Action, type ActionKind, type Play, type PlayPlayer, type Vec } from './model'
import { addAction, addPlayer, ballRole, buildAction, removeAction, removePlayer, setBallTo, strokeToPath, updatePlayer } from './edit'
import { PlayDiagram, PLAYER_R } from './PlayDiagram'
import { formationPlayers, formationsFor, savePlay } from './plays'
import { ballAt, buildTimeline, positionsAt } from './timeline'
import { TOOL_INFO, TOOLS_BY_SIDE, ToolIcon, type Tool } from './ToolIcon'
import { applyPreset, autoKind, nextUnassigned, stepDepth } from './quick'
import { QuickBar } from './QuickBar'
import { formationChoices } from './reform'
import { TracePanel, useBackdrop, BackdropImage } from './Backdrop'

type Draft = { playerId: string; kind: ActionKind; mode: 'drag' | 'taps'; raw: Vec[]; points: Vec[]; hover?: Vec }
type Drag =
  | { type: 'player'; pointerId: number; id: string; startP: Vec; startAt: Vec; moved: boolean }
  | { type: 'handle'; pointerId: number; id: string; action: number; point: number }
  | { type: 'draw'; pointerId: number; startP: Vec; moved: boolean; pen?: boolean }
  | { type: 'photo'; pointerId: number; startP: Vec; cx: number; cy: number }

/** Tailwind's xl: the width from which the details panel docks beside the field (keep in step with xl:static below). */
const PANEL_DOCKS_AT = 1280
const TYPES: NonNullable<Play['type']>[] = ['run', 'pass', 'rpo', 'screen', 'coverage', 'pressure', 'kick']
const KIND_LABEL: Record<ActionKind, string> = {
  route: 'Route', block: 'Block', motion: 'Motion', run: 'Run', pass: 'Drop', handoff: 'Mesh', blitz: 'Rush', zone: 'Zone', man: 'Man',
}

const toolKind = (tool: Tool, team: 'O' | 'D'): ActionKind | null => {
  if (tool === 'select') return null
  if (team === 'D' && tool === 'route') return 'blitz'
  if (team === 'O' && (tool === 'blitz' || tool === 'zone' || tool === 'man')) return tool === 'blitz' ? 'route' : null
  return tool
}

export interface PlayEditorProps {
  play: Play
  onClose: () => void
  onDelete?: (id: string) => void
  /** View only (players, or staff looking at the other side of the ball): watch and animate, no edits. */
  readOnly?: boolean
  /** Shown in the details panel when read-only, e.g. "Only the defensive staff can change defensive plays." */
  readOnlyReason?: string
  /** This play's family (base play first, then its spin-offs), for the spin-off strip. */
  family?: Play[]
  onOpenPlay?: (id: string) => void
  /** Make a spin-off of the play as it is now (optionally run from another formation) and open it. */
  onVariation?: (current: Play, formation?: string) => Promise<Play | null>
}

export function PlayEditor({ play: initialProp, onClose, onDelete, readOnly = false, readOnlyReason, family, onOpenPlay, onVariation }: PlayEditorProps) {
  // The editor owns the play while open; later prop updates (our own autosaves echoing back from Dexie) are ignored.
  const [initial] = useState(initialProp)
  const [hist, setHist] = useState(() => H.initHistory(initial))
  const play = hist.present
  const [tool, setTool] = useState<Tool>('select')
  const [curve, setCurve] = useState(false)
  const [sel, setSel] = useState<{ id: string; action: number | null } | null>(null)
  const [draft, setDraft] = useState<Draft | null>(null)
  const [guides, setGuides] = useState<Guide[]>([])
  const [anim, setAnim] = useState<{ t: number; playing: boolean; rate: number } | null>(null)
  // The details panel sits beside the field only when there is room for both (xl): on a portrait
  // iPad, even the 12.9-inch one, a docked panel squeezes the field to a strip with fingertip-sized players.
  const [panelOpen, setPanelOpen] = useState(() => typeof window === 'undefined' || window.innerWidth >= PANEL_DOCKS_AT)
  const [tab, setTab] = useState<'play' | 'player'>('play')
  const [ghost, setGhost] = useState<string>('')
  const [showKeys, setShowKeys] = useState(false)
  const [saved, setSaved] = useState<'saved' | 'saving'>('saved')
  const [toast, setToast] = useState<{ text: string; undo?: boolean } | null>(null)
  // the one-tap strip shows for the selected player; closing it hides it until another player is picked
  const [quickHidden, setQuickHidden] = useState<string | null>(null)
  const svgRef = useRef<SVGSVGElement>(null)
  const mainRef = useRef<HTMLElement>(null)
  const [zoom, setZoom] = useState<Box | null>(null)
  const aspectRef = useRef(1.5)
  const drag = useRef<Drag | null>(null)
  const lastPen = useRef(0)
  const lastHandleTap = useRef<{ key: string; t: number } | null>(null)
  const reduce = useReducedMotion()
  const backdrop = useBackdrop(initial.id)
  // lining up a photo needs the whole field: the docked-over panel gets out of the way on smaller screens
  useEffect(() => { if (backdrop.adjusting && window.innerWidth < 1280) setPanelOpen(false) }, [backdrop.adjusting])

  // ------------------------------------------------------------ history helpers
  const commit = useCallback((fn: (p: Play) => Play) => setHist((h) => H.commit(h, fn(h.present))), [])
  const replaceP = useCallback((fn: (p: Play) => Play) => setHist((h) => H.replace(h, fn(h.present))), [])
  const undo = useCallback(() => { setDraft(null); setHist((h) => H.undo(h)) }, [])
  const redo = useCallback(() => setHist((h) => H.redo(h)), [])

  // ------------------------------------------------------------ autosave
  const latest = useRef(play)
  useEffect(() => { latest.current = play }, [play])
  useEffect(() => {
    if (hist.pending) return
    if (play === initial) return
    setSaved('saving')
    const t = setTimeout(() => { void savePlay(play).then(() => setSaved('saved')) }, 450)
    return () => clearTimeout(t)
  }, [play, hist.pending, initial])
  useEffect(() => () => { if (latest.current !== initial) void savePlay(latest.current) }, [initial])

  useEffect(() => {
    if (!toast) return
    const t = setTimeout(() => setToast(null), toast.undo ? 5000 : 2600)
    return () => clearTimeout(t)
  }, [toast])
  // A toast's Undo takes back the change it reported, so any later edit retires it.
  const toastPlay = useRef<Play | null>(null)
  useEffect(() => { toastPlay.current = toast?.undo ? latest.current : null }, [toast])
  useEffect(() => { if (toastPlay.current && play !== toastPlay.current) setToast(null) }, [play])

  // ------------------------------------------------------------ zoom (fit the play to the canvas; frozen while editing so nothing jumps)
  const fitBox = useCallback((aspect: number) => fitAspect(playBounds(latest.current, 3), aspect, 24), [])
  useEffect(() => {
    const el = mainRef.current
    if (!el) return
    let first = true
    const ro = new ResizeObserver(([e]) => {
      const { width, height } = e.contentRect
      if (!width || !height) return
      aspectRef.current = width / height
      // Portrait iPad: the full field width leaves players tiny, so start zoomed.
      if (first && aspectRef.current < 1.1) setZoom(fitBox(aspectRef.current))
      else setZoom((z) => (z ? fitBox(aspectRef.current) : z))
      first = false
    })
    ro.observe(el)
    return () => ro.disconnect()
  }, [fitBox])
  // Grow (never shrink) the zoomed view when a drawn path leaves it, once the gesture ends.
  useEffect(() => {
    if (hist.pending || !zoom) return
    const b = playBounds(play, 2)
    if (b.x0 < zoom.x0 || b.x1 > zoom.x1 || b.y0 < zoom.y0 || b.y1 > zoom.y1) setZoom(fitBox(aspectRef.current))
  }, [play, hist.pending, zoom, fitBox])
  const toggleZoom = useCallback(() => setZoom((z) => (z ? null : fitBox(aspectRef.current))), [fitBox])

  // ------------------------------------------------------------ animation
  const timeline = useMemo(() => buildTimeline(play), [play])
  useEffect(() => {
    if (!anim?.playing) return
    let raf = 0
    let last = performance.now()
    const step = (now: number) => {
      const dt = Math.min(0.05, (now - last) / 1000)
      last = now
      setAnim((a) => {
        if (!a || !a.playing) return a
        const t = a.t + dt * a.rate
        return t >= timeline.end ? { ...a, t: timeline.end, playing: false } : { ...a, t }
      })
      raf = requestAnimationFrame(step)
    }
    raf = requestAnimationFrame(step)
    return () => cancelAnimationFrame(raf)
  }, [anim?.playing, timeline.end])
  const positions = useMemo(() => (anim ? positionsAt(play, timeline, anim.t) : undefined), [anim, play, timeline])
  const ball = useMemo(() => (anim && positions ? ballAt(play, positions, anim.t) : null), [anim, positions, play])

  const toggleAnimate = useCallback(() => {
    setDraft(null)
    setAnim((a) => {
      if (!a) return { t: timeline.start, playing: true, rate: reduce ? 0.6 : 1 }
      if (a.playing) return { ...a, playing: false }
      return { ...a, t: a.t >= timeline.end - 0.01 ? timeline.start : a.t, playing: true }
    })
  }, [timeline, reduce])

  // ------------------------------------------------------------ actions
  const selected = sel ? play.players.find((p) => p.id === sel.id) ?? null : null
  const tools = TOOLS_BY_SIDE[play.side]

  const flip = useCallback(() => { commit(mirrorPlay); setToast({ text: 'Play flipped left to right', undo: true }) }, [commit])

  const finishDraft = useCallback((d: Draft | null = draft) => {
    if (!d) return
    setDraft(null)
    const path = d.mode === 'drag' ? strokeToPath(d.raw, curve) : d.points
    const a = buildAction(latest.current, d.playerId, d.kind, path, curve)
    if (!a) {
      if (d.kind === 'man') setToast({ text: 'End a man line on the receiver to cover' })
      return
    }
    commit((p) => updatePlayer(p, d.playerId, (pl) => addAction(pl, a)))
    const pl = latest.current.players.find((x) => x.id === d.playerId)
    const idx = pl ? addAction(pl, a).actions.indexOf(a) : null
    setSel({ id: d.playerId, action: idx })
  }, [draft, curve, commit])

  const deleteSelection = useCallback(() => {
    if (!sel || !selected) return
    if (sel.action != null && selected.actions[sel.action]) {
      commit((p) => updatePlayer(p, sel.id, (pl) => removeAction(pl, sel.action!)))
      setSel({ id: sel.id, action: null })
    } else if (selected.actions.length) {
      commit((p) => updatePlayer(p, sel.id, (pl) => ({ ...pl, actions: [] })))
    }
  }, [sel, selected, commit])

  const nudge = useCallback((dx: number, dy: number) => {
    if (!sel) return
    commit((p) => updatePlayer(p, sel.id, (pl) => movePlayer(pl, snapPoint({ x: pl.at.x + dx, y: pl.at.y + dy }))))
  }, [sel, commit])

  // ------------------------------------------------------------ pointer input
  const toField = (e: { clientX: number; clientY: number }): Vec => {
    const svg = svgRef.current!
    const m = svg.getScreenCTM()
    if (!m) return { x: 0, y: 0 }
    const pt = new DOMPoint(e.clientX, e.clientY).matrixTransform(m.inverse())
    return { x: pt.x, y: -pt.y }
  }
  const hitR = (e: RPointerEvent) => (e.pointerType === 'touch' ? 2 : e.pointerType === 'pen' ? 1.4 : 1.25)

  const hitPlayer = (p: Vec, r: number): PlayPlayer | null => {
    let best: PlayPlayer | null = null
    let bd = r
    for (const pl of play.players) { const d = dist(pl.at, p); if (d < bd) { bd = d; best = pl } }
    return best
  }
  const hitHandle = (p: Vec, r: number) => {
    if (!selected) return null
    let best: { action: number; point: number } | null = null
    let bd = r
    selected.actions.forEach((a, ai) => {
      if (a.kind === 'man') return
      a.path.forEach((q, pi) => { const d = dist(q, p); if (d < bd) { bd = d; best = { action: ai, point: pi } } })
    })
    return best as { action: number; point: number } | null
  }
  const hitAction = (p: Vec, r: number) => {
    let best: { id: string; action: number } | null = null
    let bd = r
    for (const pl of play.players) for (const { action, index, points } of actionChains(pl)) {
      if (points.length < 2) continue
      const d = polylineDistance(p, samplePath(points, action.style ?? 'sharp'))
      if (d < bd) { bd = d; best = { id: pl.id, action: index } }
    }
    return best as { id: string; action: number } | null
  }

  const onPointerDown = (e: RPointerEvent<SVGSVGElement>) => {
    if (anim) return
    if (e.pointerType === 'pen') lastPen.current = performance.now()
    else if (e.pointerType === 'touch' && performance.now() - lastPen.current < 1200) return // palm rejection
    if (drag.current) return
    if (e.button !== 0 && e.pointerType === 'mouse') return
    const p = toField(e)
    const r = hitR(e)
    try { e.currentTarget.setPointerCapture?.(e.pointerId) } catch { /* pointer already gone (or synthetic): drawing still works without capture */ }

    if (backdrop.adjusting && backdrop.row) {
      drag.current = { type: 'photo', pointerId: e.pointerId, startP: p, cx: backdrop.row.cx, cy: backdrop.row.cy }
      return
    }

    if (draft?.mode === 'taps') {
      const last = draft.points[draft.points.length - 1]
      const q = snapPoint(p)
      if (last && dist(last, p) < r * 0.9) { finishDraft(); return }
      setDraft({ ...draft, points: [...draft.points, q], hover: undefined })
      return
    }

    if (tool === 'select') {
      const h = hitHandle(p, r * 0.9)
      if (h && sel) {
        const key = `${sel.id}-${h.action}-${h.point}`
        const now = performance.now()
        if (lastHandleTap.current?.key === key && now - lastHandleTap.current.t < 350) {
          // double tap a cut point: remove it (or the whole action if it was the last point)
          commit((pl) => updatePlayer(pl, sel.id, (x) => {
            const a = x.actions[h.action]
            if (a.path.length <= 1) return removeAction(x, h.action)
            return { ...x, actions: x.actions.map((aa, i) => (i === h.action ? { ...aa, path: aa.path.filter((_, j) => j !== h.point) } : aa)) }
          }))
          lastHandleTap.current = null
          return
        }
        lastHandleTap.current = { key, t: now }
        setHist((x) => H.begin(x))
        drag.current = { type: 'handle', pointerId: e.pointerId, id: sel.id, action: h.action, point: h.point }
        setSel({ id: sel.id, action: h.action })
        return
      }
      const pl = hitPlayer(p, r)
      // Apple Pencil draws straight from a player (no tool to pick); a finger still moves him.
      if (pl && e.pointerType === 'pen') {
        setSel({ id: pl.id, action: null })
        setTab('player')
        setDraft({ playerId: pl.id, kind: autoKind(pl), mode: 'drag', raw: [pl.at], points: [] })
        drag.current = { type: 'draw', pointerId: e.pointerId, startP: p, moved: false, pen: true }
        return
      }
      if (pl) {
        setHist((x) => H.begin(x))
        drag.current = { type: 'player', pointerId: e.pointerId, id: pl.id, startP: p, startAt: pl.at, moved: false }
        setSel({ id: pl.id, action: null })
        setQuickHidden(null) // tapping a player always brings the quick strip back
        setTab('player') // the panel follows the tap, so a coach sees the player he just picked
        return
      }
      const a = hitAction(p, r * 0.6)
      if (a) { setSel(a); setTab('player'); return }
      setSel(null)
      return
    }

    // drawing tools
    const pl = hitPlayer(p, r)
    if (!pl) {
      setToast({ text: 'Start on a player: ' + TOOL_INFO[tool].hint })
      return
    }
    const kind = toolKind(tool, pl.team)
    if (!kind) { setToast({ text: `${TOOL_INFO[tool].label} is for the other side of the ball` }); return }
    setSel({ id: pl.id, action: null })
    setTab('player')
    setDraft({ playerId: pl.id, kind, mode: 'drag', raw: [pl.at], points: [] })
    drag.current = { type: 'draw', pointerId: e.pointerId, startP: p, moved: false }
  }

  const onPointerMove = (e: RPointerEvent<SVGSVGElement>) => {
    if (anim) return
    const d = drag.current
    if (!d) {
      if (draft?.mode === 'taps' && e.pointerType !== 'touch') {
        const q = snapPoint(toField(e))
        if (!draft.hover || dist(draft.hover, q) > 0.01) setDraft({ ...draft, hover: q })
      }
      return
    }
    if (d.pointerId !== e.pointerId) return
    const p = toField(e)
    if (d.type === 'photo') {
      backdrop.update({ cx: Math.round((d.cx + p.x - d.startP.x) * 10) / 10, cy: Math.round((d.cy + p.y - d.startP.y) * 10) / 10 })
      return
    }
    if (d.type === 'player') {
      if (!d.moved && dist(p, d.startP) < 0.35) return
      d.moved = true
      const raw = { x: d.startAt.x + p.x - d.startP.x, y: d.startAt.y + p.y - d.startP.y }
      const me = play.players.find((x) => x.id === d.id)
      if (!me) return
      const snap = snapPosition(raw, me.team, play.players.filter((x) => x.id !== d.id))
      setGuides(snap.guides)
      replaceP((pp) => updatePlayer(pp, d.id, (pl) => movePlayer(pl, snap.at)))
    } else if (d.type === 'handle') {
      const q = snapPoint(p)
      replaceP((pp) => updatePlayer(pp, d.id, (pl) => ({
        ...pl,
        actions: pl.actions.map((a, i) => (i === d.action ? { ...withoutPreset(a), path: a.path.map((v, j) => (j === d.point ? q : v)) } : a)),
      })))
    } else if (d.type === 'draw' && draft) {
      if (!d.moved && dist(p, d.startP) < 0.6) return
      d.moved = true
      const events = (e.nativeEvent as PointerEvent).getCoalescedEvents?.() ?? []
      const pts = events.length ? events.map((ev) => toField(ev)) : [p]
      setDraft((dr) => (dr ? { ...dr, raw: [...dr.raw, ...pts] } : dr))
    }
  }

  const onPointerUp = (e: RPointerEvent<SVGSVGElement>) => {
    const d = drag.current
    if (!d || d.pointerId !== e.pointerId) return
    drag.current = null
    if (d.type === 'photo') return
    if (d.type === 'player' || d.type === 'handle') {
      setHist((x) => H.end(x))
      setGuides([])
    } else if (d.type === 'draw' && draft) {
      if (!d.moved) setDraft(d.pen ? null : { ...draft, mode: 'taps', points: [] }) // a Pencil tap just selects
      else finishDraft({ ...draft, raw: [...draft.raw, toField(e)] })
    }
  }

  const onPointerCancel = (e: RPointerEvent<SVGSVGElement>) => {
    const d = drag.current
    if (!d || d.pointerId !== e.pointerId) return
    drag.current = null
    setGuides([])
    if (d.type === 'draw') setDraft(null)
    else setHist((x) => H.end(x))
  }

  // ------------------------------------------------------------ keyboard
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const el = e.target as HTMLElement
      if (el && (el.tagName === 'INPUT' || el.tagName === 'TEXTAREA' || el.tagName === 'SELECT' || el.isContentEditable)) {
        if (e.key === 'Escape') el.blur()
        return
      }
      const mod = e.metaKey || e.ctrlKey
      const k = e.key.toLowerCase()
      if (readOnly && !(e.key === 'Escape' || e.key === ' ' || ['i', '0', '?'].includes(k))) return
      if (mod && k === 'z') { e.preventDefault(); if (e.shiftKey) redo(); else undo(); return }
      if (mod && k === 'y') { e.preventDefault(); redo(); return }
      if (mod && k === 's') { e.preventDefault(); void savePlay(latest.current).then(() => { setSaved('saved'); setToast({ text: 'Saved' }) }); return }
      if (mod) return
      if (e.key === 'Escape') {
        if (draft) setDraft(null)
        else if (anim) setAnim(null)
        else if (tool !== 'select') setTool('select')
        else setSel(null)
        return
      }
      if (e.key === 'Enter' && draft) { e.preventDefault(); finishDraft(); return }
      if (e.key === ' ') { e.preventDefault(); toggleAnimate(); return }
      if (e.key === 'Delete' || e.key === 'Backspace') {
        e.preventDefault()
        if (draft?.mode === 'taps' && draft.points.length) setDraft({ ...draft, points: draft.points.slice(0, -1) })
        else deleteSelection()
        return
      }
      if (e.key.startsWith('Arrow') && sel) {
        e.preventDefault()
        const s = e.shiftKey ? 2 : 0.5
        nudge(e.key === 'ArrowLeft' ? -s : e.key === 'ArrowRight' ? s : 0, e.key === 'ArrowUp' ? s : e.key === 'ArrowDown' ? -s : 0)
        return
      }
      if (k === 'c') { setCurve((c) => !c); return }
      if (k === 'f') { flip(); return }
      if (k === 'i') { setPanelOpen((o) => !o); return }
      if (k === '0') { toggleZoom(); return }
      if (e.key === '?') { setShowKeys((s) => !s); return }
      const t = (Object.keys(TOOL_INFO) as Tool[]).find((x) => TOOL_INFO[x].key.toLowerCase() === k)
      if (t && tools.includes(t)) { setDraft(null); setTool(t) }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [draft, anim, tool, sel, tools, undo, redo, finishDraft, toggleAnimate, deleteSelection, nudge, flip, toggleZoom, readOnly])

  // ------------------------------------------------------------ derived render bits
  const ghostPlayers = useMemo(() => {
    if (!ghost) return undefined
    const side = play.side === 'D' ? 'O' : 'D'
    return formationPlayers(side, ghost)
  }, [ghost, play.side])

  const draftPts: Vec[] | null = draft
    ? (() => {
      const pl = play.players.find((p) => p.id === draft.playerId)
      if (!pl) return null
      const start = actionChains(pl).filter((c) => (draft.kind === 'motion' ? false : c.action.kind === 'motion')).at(-1)?.points.at(-1) ?? pl.at
      if (draft.mode === 'drag') return draft.raw.length > 1 ? [start, ...draft.raw.slice(1)] : null
      return [start, ...draft.points, ...(draft.hover ? [draft.hover] : [])]
    })()
    : null

  const handles = !anim && tool === 'select' && selected
    ? selected.actions.flatMap((a, ai) => (a.kind === 'man' ? [] : a.path.map((q, pi) => ({ q, ai, pi }))))
    : []

  const showQuick = !readOnly && !anim && !draft && tool === 'select' && !!selected && quickHidden !== selected.id && selected.team === (play.side === 'D' ? 'D' : 'O')
  const nextId = selected ? nextUnassigned(play, selected.id, selected.team) : null

  const ghostOptions = play.side === 'D' ? Object.keys(OFFENSE_FORMATIONS) : play.side === 'O' ? Object.keys(DEFENSE_FRONTS) : []

  return (
    <section aria-label={`Play editor: ${play.name}`} className="flex h-full min-h-0 flex-col bg-bg text-ink" data-testid="play-editor">
      <h1 className="sr-only">{play.name || 'Untitled play'}</h1>
      {/* ------------------------------------------------ top bar: wraps the tools under the name rather than squeezing the name */}
      <header className="flex min-h-16 flex-wrap items-center gap-x-1.5 gap-y-1 border-b border-line bg-surface px-2 py-1 sm:gap-x-2 sm:px-3">
        <Button variant="ghost" className="px-3" onClick={onClose} aria-label="Back to playbook">
          <ChevronLeft className="size-5" /><span className="hidden md:inline">Playbook</span>
        </Button>
        <div className="flex min-w-64 flex-1 basis-80 items-center gap-2">
          {play.callNumber !== undefined && (
            <Jersey n={play.callNumber} size="sm" />
          )}
          {readOnly ? (
            <h1 className="font-display min-w-0 truncate px-1 text-3xl" data-testid="play-title">{play.name}</h1>
          ) : (
            <input aria-label="Play name" value={play.name} onChange={(e) => replaceP((p) => ({ ...p, name: e.target.value }))}
              onFocus={() => setHist((h) => H.begin(h))} onBlur={() => setHist((h) => H.end(h))}
              placeholder="Name this play" enterKeyHint="done" onKeyDown={(e) => { if (e.key === 'Enter') e.currentTarget.blur() }}
              className="font-display min-h-11 w-full min-w-0 truncate border-b-2 border-dashed border-line bg-transparent px-1 text-3xl outline-none placeholder:text-muted hover:border-ink focus:border-solid focus:border-primary-ui focus-visible:outline-none" />
          )}
          <span className="hidden shrink-0 text-xs font-medium text-muted sm:inline" aria-live="polite" data-testid="save-state">{readOnly ? 'View only' : saved === 'saving' ? 'Saving…' : 'Saved'}</span>
        </div>
        <div className="ml-auto flex shrink-0 items-center gap-x-1.5 sm:gap-x-2">
        {!readOnly && <>
        <IconBtn label="Undo (⌘Z)" text="Undo" onClick={undo} disabled={!H.canUndo(hist)}><Undo2 className="size-5" /></IconBtn>
        <IconBtn label="Redo (⇧⌘Z)" text="Redo" onClick={redo} disabled={!H.canRedo(hist)}><Redo2 className="size-5" /></IconBtn>
        <IconBtn label="Flip play (F)" text="Flip" onClick={flip}><FlipHorizontal2 className="size-5" /></IconBtn>
        {onVariation && <IconBtn label="Make a spin-off of this play" text="Spin-off" onClick={() => void onVariation(latest.current)}><GitBranchPlus className="size-5" /></IconBtn>}
        </>}
        <IconBtn label={zoom ? 'Show whole field (0)' : 'Zoom to play (0)'} text={zoom ? 'Zoom out' : 'Zoom in'} onClick={toggleZoom}>{zoom ? <ZoomOut className="size-5" /> : <ZoomIn className="size-5" />}</IconBtn>
        <span className="hidden lg:contents"><IconBtn label="Keyboard shortcuts (?)" onClick={() => setShowKeys((s) => !s)}><Keyboard className="size-5" /></IconBtn></span>
        <Slab onClick={toggleAnimate} className="mx-2 min-h-11 px-5 text-lg" aria-label={anim?.playing ? 'Pause animation' : 'Animate play'} data-testid="animate">
          {anim?.playing ? <Pause className="size-5" /> : <PlayIcon className="size-5" />}
          <span className="hidden lg:inline">{anim?.playing ? 'Pause' : 'Animate'}</span>
        </Slab>
        <IconBtn label={panelOpen ? 'Hide details (I)' : 'Show details (I)'} text="Details" onClick={() => setPanelOpen((o) => !o)}>
          {panelOpen ? <PanelRightClose className="size-5" /> : <PanelRightOpen className="size-5" />}
        </IconBtn>
        </div>
      </header>

      <div className="relative flex min-h-0 flex-1">
        {/* ------------------------------------------------ tool rail */}
        {!readOnly && <nav aria-label="Drawing tools" className="z-10 flex w-[76px] shrink-0 flex-col items-center gap-1 overflow-y-auto border-r border-line bg-surface py-2">
          {tools.map((t) => (
            <ToolButton key={t} tool={t} on={tool === t} onClick={() => { setDraft(null); setAnim(null); setTool(t) }} />
          ))}
          <div className="my-1 h-px w-10 bg-line" />
          <button type="button" onClick={() => setCurve((c) => !c)} aria-pressed={curve} title="Curved paths (C)"
            className={`flex min-h-14 w-[60px] flex-col items-center justify-center text-[11px] font-semibold transition-colors ${curve ? 'bg-primary-soft text-on-primary-soft' : 'text-muted hover:bg-surface-2'}`}>
            <svg viewBox="0 0 24 24" className="size-6" aria-hidden="true">
              {curve ? <path d="M4 20C4 9 12 4 20 4" fill="none" stroke="currentColor" strokeWidth={2} strokeLinecap="round" />
                : <path d="M4 20V10L20 4" fill="none" stroke="currentColor" strokeWidth={2} strokeLinecap="round" strokeLinejoin="round" />}
            </svg>
            {curve ? 'Curve' : 'Sharp'}
          </button>
        </nav>}

        {/* ------------------------------------------------ field */}
        <section ref={mainRef} aria-label="Field" className="relative min-w-0 flex-1 bg-surface-2">
          <PlayDiagram
            play={play} svgRef={svgRef} yardLabels view={zoom ?? 'full'} selectedId={anim ? null : sel?.id ?? null} selectedAction={sel?.action ?? null}
            positions={positions} dimActions={!!anim} ball={ball} ghost={ghostPlayers}
            underlay={backdrop.row && backdrop.url ? <BackdropImage row={backdrop.row} url={backdrop.url} adjusting={backdrop.adjusting} /> : undefined}
            className={`absolute inset-0 size-full touch-none select-none ${tool === 'select' ? 'cursor-default' : 'cursor-crosshair'}`}
            onPointerDown={readOnly ? undefined : onPointerDown} onPointerMove={readOnly ? undefined : onPointerMove}
            onPointerUp={readOnly ? undefined : onPointerUp} onPointerCancel={readOnly ? undefined : onPointerCancel}
            onDoubleClick={() => { if (draft?.mode === 'taps') finishDraft() }}
            data-testid="field" title={play.name}
          >
            {guides.map((g, i) => g.axis === 'x'
              ? <line key={i} x1={g.value} x2={g.value} y1={-60} y2={60} strokeWidth={0.12} strokeDasharray="0.5 0.4" style={{ stroke: 'var(--primary-ui)' }} />
              : <line key={i} x1={-30} x2={30} y1={-g.value} y2={-g.value} strokeWidth={0.12} strokeDasharray="0.5 0.4" style={{ stroke: 'var(--primary-ui)' }} />)}
            {draftPts && draft && (
              <g pointerEvents="none">
                <path d={draft.mode === 'drag' ? polylineD(draftPts) : pathD(draftPts, curve ? 'curve' : 'sharp')} strokeWidth={0.26} strokeLinecap="round" strokeLinejoin="round"
                  fill="none" style={{ stroke: 'var(--primary-ui)' }} strokeDasharray={draft.mode === 'taps' ? '0.7 0.4' : undefined} />
                {draft.mode === 'taps' && draft.points.map((q, i) => (
                  <circle key={i} cx={q.x} cy={-q.y} r={0.42} style={{ fill: 'var(--primary-ui)' }} />
                ))}
              </g>
            )}
            {handles.map(({ q, ai, pi }) => (
              <g key={`${ai}-${pi}`} pointerEvents="none">
                <circle cx={q.x} cy={-q.y} r={0.95} style={{ fill: 'var(--primary-ui)' }} fillOpacity={0.16} />
                <circle cx={q.x} cy={-q.y} r={0.5} strokeWidth={0.16} style={{ fill: 'var(--surface)', stroke: 'var(--primary-ui)' }} />
              </g>
            ))}
            {draft && (() => {
              const pl = play.players.find((p) => p.id === draft.playerId)
              return pl ? <circle cx={pl.at.x} cy={-pl.at.y} r={PLAYER_R + 0.55} strokeWidth={0.2} fill="none" style={{ stroke: 'var(--primary-ui)' }} pointerEvents="none" /> : null
            })()}
          </PlayDiagram>

          {/* floating: tool hint / tap-tap pill */}
          <div className="pointer-events-none absolute inset-x-0 top-3 flex justify-center px-3">
            <AnimatePresence mode="popLayout">
              {backdrop.adjusting && backdrop.row ? (
                <motion.div key="photo" initial={{ y: -12, opacity: 0 }} animate={{ y: 0, opacity: 1 }} exit={{ y: -12, opacity: 0 }} transition={spring}
                  className="pointer-events-auto flex w-full max-w-xl flex-wrap items-center gap-x-3 gap-y-1 border border-line border-l-4 border-l-primary bg-surface p-1.5 pl-4 shadow-lg" data-testid="photo-pill">
                  <span className="text-sm font-semibold">Drag the photo to line it up</span>
                  <label className="flex min-w-40 flex-1 items-center gap-2 text-sm font-semibold">Size
                    <input type="range" className="h-11 min-w-0 flex-1 accent-[var(--primary)]" min={10} max={110} step={0.5} value={backdrop.row.width} aria-label="Photo size"
                      onChange={(e) => backdrop.update({ width: Number(e.target.value) })} />
                  </label>
                  <Slab className="min-h-10 px-5 text-lg" onClick={() => backdrop.setAdjusting(false)} data-testid="photo-done">Done</Slab>
                </motion.div>
              ) : draft?.mode === 'taps' ? (
                <motion.div key="taps" initial={{ y: -12, opacity: 0 }} animate={{ y: 0, opacity: 1 }} exit={{ y: -12, opacity: 0 }} transition={spring}
                  className="pointer-events-auto flex items-center gap-1 border border-line border-l-4 border-l-primary bg-surface p-1.5 pl-4 shadow-lg" data-testid="taps-pill">
                  <span className="mr-2 text-sm font-semibold">{draft.points.length ? `${draft.points.length} point${draft.points.length > 1 ? 's' : ''}. Tap the last point to finish` : `Tap the field to add ${KIND_LABEL[draft.kind].toLowerCase()} points`}</span>
                  <Button variant="ghost" className="min-h-10 px-3 text-sm" disabled={!draft.points.length} onClick={() => setDraft({ ...draft, points: draft.points.slice(0, -1) })}>Back</Button>
                  <Button variant="ghost" className="min-h-10 px-3 text-sm" onClick={() => setDraft(null)}>Cancel</Button>
                  <Slab className="ml-1 min-h-10 px-5 text-lg" disabled={!draft.points.length} onClick={() => finishDraft()}>Done</Slab>
                </motion.div>
              ) : tool !== 'select' && !anim ? (
                <motion.div key={`hint-${tool}`} initial={{ y: -12, opacity: 0 }} animate={{ y: 0, opacity: 1 }} exit={{ y: -12, opacity: 0 }} transition={spring}
                  className="border-l-4 border-primary bg-surface/95 px-4 py-2 text-sm font-medium text-muted shadow-sm">
                  {TOOL_INFO[tool].hint}
                </motion.div>
              ) : readOnly && !anim && !panelOpen ? (
                <motion.div key="read-only" initial={{ y: -12, opacity: 0 }} animate={{ y: 0, opacity: 1 }} exit={{ y: -12, opacity: 0 }} transition={spring}
                  className="border-l-4 border-primary bg-surface/95 px-4 py-2 text-sm font-semibold shadow-sm" data-testid="read-only-hint">
                  {readOnlyReason ?? 'View only.'}
                </motion.div>
              ) : null}
            </AnimatePresence>
          </div>

          {/* animation scrubber */}
          <AnimatePresence>
            {anim && (
              <motion.div initial={{ y: 24, opacity: 0 }} animate={{ y: 0, opacity: 1 }} exit={{ y: 24, opacity: 0 }} transition={spring}
                className="absolute inset-x-3 bottom-3 mx-auto flex max-w-2xl items-center gap-2 border border-line border-t-4 border-t-primary bg-surface p-2 shadow-lg" data-testid="scrubber">
                <IconBtn label={anim.playing ? 'Pause' : 'Play'} onClick={toggleAnimate}>{anim.playing ? <Pause className="size-5" /> : <PlayIcon className="size-5" />}</IconBtn>
                <IconBtn label="Restart" onClick={() => setAnim({ ...anim, t: timeline.start, playing: true })}><RotateCcw className="size-5" /></IconBtn>
                <input type="range" aria-label="Play time" className="h-11 min-w-0 flex-1 accent-[var(--primary)]" min={timeline.start} max={timeline.end} step={0.01} value={anim.t}
                  onChange={(e) => setAnim({ ...anim, t: Number(e.target.value), playing: false })} />
                <span className="w-16 text-right font-jersey text-xl">{anim.t < 0 ? 'pre' : `${anim.t.toFixed(1)}s`}</span>
                <button type="button" className="min-h-11 px-3 font-jersey text-lg hover:bg-surface-2"
                  onClick={() => setAnim({ ...anim, rate: anim.rate === 1 ? 0.5 : anim.rate === 0.5 ? 0.25 : 1 })} aria-label="Playback speed">{anim.rate}×</button>
                <IconBtn label="Close animation" onClick={() => setAnim(null)}><X className="size-5" /></IconBtn>
              </motion.div>
            )}
          </AnimatePresence>

          <AnimatePresence>
            {showQuick && selected && (
              <QuickBar key="quick" player={selected}
                onPick={(pr) => {
                  const next = applyPreset(latest.current, selected.id, pr)
                  if (next === latest.current) { setToast({ text: pr.id === 'man' ? 'Show an offense first: man needs a receiver to cover' : `${pr.label} doesn't fit ${selected.pos}` }); return }
                  commit(() => next)
                }}
                onDepth={(step) => commit((p) => stepDepth(p, selected.id, step))}
                onNext={nextId ? () => { setSel({ id: nextId, action: null }); setQuickHidden(null) } : null}
                onDraw={() => setDraft({ playerId: selected.id, kind: autoKind(selected), mode: 'taps', raw: [selected.at], points: [] })}
                onClose={() => setQuickHidden(selected.id)} />
            )}
          </AnimatePresence>

          <AnimatePresence>
            {toast && (
              <motion.div role="status" initial={{ y: 16, opacity: 0 }} animate={{ y: 0, opacity: 1 }} exit={{ y: 16, opacity: 0 }} transition={spring}
                className={`slab-shadow absolute inset-x-0 z-30 mx-auto flex w-fit max-w-[90%] items-center gap-2 border-l-4 border-primary bg-ink py-1 pl-4 pr-1 text-sm font-semibold text-bg ${toast.undo ? 'pointer-events-auto' : 'pointer-events-none'} ${anim ? 'bottom-24' : showQuick ? 'bottom-40' : 'bottom-4'}`}>
                <span className="py-2">{toast.text}</span>
                {toast.undo
                  ? <button type="button" className="min-h-11 px-3 font-bold underline underline-offset-4" onClick={() => { undo(); setToast(null) }}>Undo</button>
                  : <span className="w-3" />}
              </motion.div>
            )}
          </AnimatePresence>

          <AnimatePresence>
            {showKeys && <Shortcuts onClose={() => setShowKeys(false)} />}
          </AnimatePresence>
        </section>

        {/* ------------------------------------------------ inspector */}
        <AnimatePresence initial={false}>
          {panelOpen && (
            <motion.aside key="inspector" initial={{ x: 40, opacity: 0 }} animate={{ x: 0, opacity: 1 }} exit={{ x: 40, opacity: 0 }} transition={spring}
              className="absolute inset-y-0 right-0 z-20 flex w-[min(340px,88vw)] flex-col border-l border-line bg-surface shadow-xl xl:static xl:shadow-none"
              aria-label="Play details">
              {readOnly ? <ReadOnlyPanel play={play} reason={readOnlyReason} /> : <>
              <div className="px-4 pt-3">
                <Segmented label="Details" value={tab} onChange={setTab}
                  options={[{ id: 'play', label: 'Play' }, { id: 'player', label: selected ? `Player ${selected.pos}` : 'Player' }]} />
              </div>
              <div className="flex-1 overflow-y-auto p-4">
                {tab === 'play'
                  ? <PlayPanel family={family} onOpenPlay={onOpenPlay} onVariation={onVariation ? (f) => void onVariation(latest.current, f) : undefined} backdrop={backdrop}
                    play={play} commit={commit} replace={replaceP} setHist={setHist} ghost={ghost} setGhost={setGhost} ghostOptions={ghostOptions}
                    onAddPlayer={(team) => { const r = addPlayer(latest.current, team); commit(() => r.play); setSel({ id: r.id, action: null }); setTab('player') }}
                    onDelete={onDelete ? () => onDelete(play.id) : undefined} />
                  : selected
                    ? <PlayerPanel play={play} pl={selected} selAction={sel?.action ?? null} setSelAction={(a) => setSel({ id: selected.id, action: a })}
                      commit={commit} onRemove={() => { commit((p) => removePlayer(p, selected.id)); setSel(null); setToast({ text: `Removed ${selected.pos}`, undo: true }) }}
                      onCleared={() => setToast({ text: `Cleared ${selected.pos}'s assignment`, undo: true })} />
                    : <p className="text-sm text-muted">Tap a player on the field to edit their alignment, assignment and ball role.</p>}
              </div>
              </>}
            </motion.aside>
          )}
        </AnimatePresence>
      </div>
    </section>
  )
}

// ---------------------------------------------------------------- pieces

/** A hand-reshaped path is no longer the preset it came from (so depth steps don't undo the edit). */
function withoutPreset(a: Action): Action {
  if (!a.preset) return a
  const { preset: _p, ...rest } = a
  return rest
}

/** `text`: a short visible caption under the icon (the toolbar can't rely on hover tooltips on an iPad). */
function IconBtn({ label, text, children, className = '', ...rest }: { label: string; text?: string; children: ReactNode; className?: string; onClick?: () => void; disabled?: boolean }) {
  return (
    <motion.button type="button" whileTap={{ scale: 0.92 }} transition={spring} aria-label={label} title={label}
      className={`inline-flex shrink-0 items-center justify-center text-ink transition-colors hover:bg-surface-2 disabled:opacity-30 ${text ? 'min-h-12 min-w-12 flex-col gap-0.5 px-1 text-[11px] font-semibold' : 'size-11'} ${className}`} {...rest}>
      {children}
      {text && <span aria-hidden>{text}</span>}
    </motion.button>
  )
}

function ToolButton({ tool, on, onClick }: { tool: Tool; on: boolean; onClick: () => void }) {
  const info = TOOL_INFO[tool]
  return (
    <motion.button type="button" onClick={onClick} whileTap={{ scale: 0.93 }} transition={spring} aria-pressed={on} title={`${info.label} (${info.key})`}
      data-tool={tool} className="relative flex min-h-14 w-[60px] flex-col items-center justify-center gap-0.5 text-[11px] font-semibold">
      {on && <motion.span layoutId="tool-on" transition={spring} className="absolute inset-x-1 inset-y-0 -skew-x-12 bg-primary" />}
      <span className={`relative flex flex-col items-center gap-0.5 ${on ? 'text-on-primary' : 'text-ink'}`}>
        <ToolIcon tool={tool} />
        {info.label}
      </span>
    </motion.button>
  )
}

function Section({ title, children, aside }: { title: string; children: ReactNode; aside?: ReactNode }) {
  return (
    <section className="mb-5">
      <HashRule className="mb-3" />
      <div className="mb-2 flex items-center justify-between">
        <h3 className="font-display text-2xl">{title}</h3>
        {aside}
      </div>
      {children}
    </section>
  )
}

const selectCls = `${inputCls} appearance-none pr-8`

function ReadOnlyPanel({ play, reason }: { play: Play; reason?: string }) {
  const rows: [string, string | undefined][] = [
    ['Call #', play.callNumber?.toString()], ['Formation', play.formation || undefined], ['Concept', play.concept],
    ['Type', play.type === 'rpo' ? 'RPO' : play.type ? play.type[0].toUpperCase() + play.type.slice(1) : undefined],
  ]
  return (
    <div className="flex-1 overflow-y-auto p-4" data-testid="read-only-panel">
      <p className="border-l-4 border-primary bg-surface-2 py-2 pr-3 pl-3 text-sm font-semibold">{reason ?? 'View only.'} Tap Animate to watch it run.</p>
      <dl className="mt-4 grid grid-cols-[96px_1fr] gap-x-3 gap-y-2">
        {rows.filter(([, v]) => v).map(([k, v]) => <div key={k} className="contents"><dt className="text-muted">{k}</dt><dd className="font-semibold">{v}</dd></div>)}
      </dl>
      {play.tags.length > 0 && (
        <div className="mt-4 flex flex-wrap gap-1.5">{play.tags.map((t) => <span key={t} className="bg-primary-soft px-2 py-0.5 text-sm font-semibold text-on-primary-soft">{t}</span>)}</div>
      )}
      {play.notes && <><h3 className="mt-5 font-semibold">Coaching notes</h3><p className="mt-1 whitespace-pre-wrap">{play.notes}</p></>}
    </div>
  )
}

function PlayPanel({ play, commit, replace, setHist, ghost, setGhost, ghostOptions, onAddPlayer, onDelete, family, onOpenPlay, onVariation, backdrop }: {
  family?: Play[]; onOpenPlay?: (id: string) => void; onVariation?: (formation?: string) => void; backdrop: ReturnType<typeof useBackdrop>
  play: Play; commit: (fn: (p: Play) => Play) => void; replace: (fn: (p: Play) => Play) => void
  setHist: (fn: (h: H.History<Play>) => H.History<Play>) => void
  ghost: string; setGhost: (g: string) => void; ghostOptions: string[]; onAddPlayer: (team: 'O' | 'D') => void; onDelete?: () => void
}) {
  const [tag, setTag] = useState('')
  const typing = { onFocus: () => setHist((h) => H.begin(h)), onBlur: () => setHist((h) => H.end(h)) }
  const formations = formationsFor(play.side)
  const addTag = () => {
    const t = tag.trim().toLowerCase()
    if (t && !play.tags.includes(t)) commit((p) => ({ ...p, tags: [...p.tags, t] }))
    setTag('')
  }
  return (
    <div className="space-y-4">
      <div className="grid grid-cols-[96px_1fr] gap-3">
        <Field label="Call #">
          <input className={inputCls} inputMode="numeric" value={play.callNumber ?? ''} aria-label="Call number" {...typing}
            onChange={(e) => { const n = parseInt(e.target.value, 10); replace((p) => ({ ...p, callNumber: Number.isFinite(n) ? n : undefined })) }} />
        </Field>
        <Field label="Concept">
          <input className={inputCls} value={play.concept ?? ''} placeholder="Power, Mesh, Cover 3…" {...typing}
            onChange={(e) => replace((p) => ({ ...p, concept: e.target.value || undefined }))} />
        </Field>
      </div>
      <Field label="Formation" hint="Changing it re-aligns every player (undo brings the old one back).">
        <select className={selectCls} value={formations.includes(play.formation) ? play.formation : ''} aria-label="Formation"
          onChange={(e) => { const f = e.target.value; commit((p) => ({ ...p, formation: f === 'Blank' ? '' : f, players: formationPlayers(p.side, f) })) }}>
          {!formations.includes(play.formation) && <option value="">{play.formation || 'Custom'}</option>}
          {formations.map((f) => <option key={f} value={f}>{f}</option>)}
        </select>
      </Field>
      <Group label="Type">
        <div className="flex flex-wrap gap-2">
          {TYPES.map((t) => (
            <Chip key={t} on={play.type === t} onClick={() => commit((p) => ({ ...p, type: p.type === t ? undefined : t }))}>
              {t === 'rpo' ? 'RPO' : t[0].toUpperCase() + t.slice(1)}
            </Chip>
          ))}
        </div>
      </Group>
      <Field label="Tags">
        <div className="flex flex-wrap gap-1.5">
          {play.tags.map((t) => (
            <span key={t} className="inline-flex min-h-11 items-center gap-1 bg-primary-soft pl-3 text-sm font-semibold text-on-primary-soft">
              {t}
              <button type="button" aria-label={`Remove tag ${t}`} className="grid size-11 place-items-center"
                onClick={() => commit((p) => ({ ...p, tags: p.tags.filter((x) => x !== t) }))}><X className="size-3.5" /></button>
            </span>
          ))}
        </div>
        <input className={`${inputCls} mt-2`} value={tag} placeholder="Add tag, press Enter" onChange={(e) => setTag(e.target.value)}
          onKeyDown={(e) => { if (e.key === 'Enter' || e.key === ',') { e.preventDefault(); addTag() } }} onBlur={addTag} />
      </Field>
      <Field label="Coaching notes">
        <textarea className={`${inputCls} min-h-24 py-2.5`} value={play.notes ?? ''} {...typing}
          onChange={(e) => replace((p) => ({ ...p, notes: e.target.value || undefined }))} placeholder="Keys, reads, adjustments…" />
      </Field>
      {ghostOptions.length > 0 && (
        <Field label={play.side === 'O' ? 'Show a defense' : 'Show an offense'} hint="Ghosted look to draw against. Not saved with the play.">
          <select className={selectCls} value={ghost} onChange={(e) => setGhost(e.target.value)}>
            <option value="">None</option>
            {ghostOptions.map((g) => <option key={g} value={g}>{g}</option>)}
          </select>
        </Field>
      )}
      {(onVariation || (family && family.length > 1)) && (
        <Section title="Spin-offs">
          {family && family.length > 1 && (
            <ul className="-mx-1 mb-3 flex gap-2 overflow-x-auto px-1 pb-1" data-testid="family">
              {family.map((f) => (
                <li key={f.id} className="w-32 shrink-0">
                  <button type="button" disabled={f.id === play.id} onClick={() => onOpenPlay?.(f.id)} aria-current={f.id === play.id ? 'true' : undefined}
                    className={`block w-full border-2 text-left ${f.id === play.id ? 'border-primary' : 'border-line hover:border-ink'}`}>
                    <div className="aspect-[16/10] bg-surface-2"><PlayDiagram play={f.id === play.id ? play : f} view="fit" aspect={1.6} weight={1.5} labels={false} className="size-full" aria-hidden="true" /></div>
                    <div className="truncate px-1.5 py-1 text-xs font-semibold">{f.id === play.id ? play.name : f.name}</div>
                  </button>
                </li>
              ))}
            </ul>
          )}
          {onVariation && <>
            <Button variant="soft" className="w-full" onClick={() => onVariation()} data-testid="make-variation"><GitBranchPlus className="size-4" />Spin-off: copy and change it</Button>
            <Field label="Run it from another formation" hint={play.libraryId ? 'Rebuilt by the library’s rules for that formation.' : 'Each player keeps his job from his new spot. Saved as a spin-off, this play stays as it is.'}>
              <select className={selectCls} value="" aria-label="Run it from another formation" onChange={(e) => { if (e.target.value) onVariation(e.target.value) }}>
                <option value="">Pick a formation…</option>
                {formationChoices(play.side).filter((f) => f !== play.formation).map((f) => <option key={f} value={f}>{f}</option>)}
              </select>
            </Field>
          </>}
        </Section>
      )}
      <TracePanel backdrop={backdrop} />
      <Section title="Players">
        <div className="flex gap-2">
          <Button variant="soft" className="flex-1 px-3 text-sm" onClick={() => onAddPlayer('O')}><Plus className="size-4" />Offense</Button>
          <Button variant="soft" className="flex-1 px-3 text-sm" onClick={() => onAddPlayer('D')}><Plus className="size-4" />Defense</Button>
        </div>
      </Section>
      {onDelete && (
        <Button variant="ghost" className="w-full text-sm text-secondary-text" onClick={onDelete}><Trash2 className="size-4" />Delete play</Button>
      )}
    </div>
  )
}

function PlayerPanel({ play, pl, selAction, setSelAction, commit, onRemove, onCleared }: {
  play: Play; pl: PlayPlayer; selAction: number | null; setSelAction: (a: number | null) => void
  commit: (fn: (p: Play) => Play) => void; onRemove: () => void; onCleared: () => void
}) {
  const up = (fn: (p: PlayPlayer) => PlayPlayer) => commit((p) => updatePlayer(p, pl.id, fn))
  const upAction = (i: number, fn: (a: Action) => Action) => up((x) => ({ ...x, actions: x.actions.map((a, j) => (j === i ? fn(a) : a)) }))
  const role = ballRole(play, pl.id)
  const isPasser = pl.id === 'QB' || pl.pos === 'QB'
  return (
    <div className="space-y-4">
      <div className="grid grid-cols-[72px_1fr] gap-4">
        <Field label="Position">
          <input className={inputCls} value={pl.pos} maxLength={4} onChange={(e) => up((x) => ({ ...x, pos: e.target.value.toUpperCase() }))} aria-label="Position label" />
        </Field>
        <Field label="Alignment">
          <div className="flex min-h-12 items-center border-b-2 border-line px-0.5 text-lg tabular-nums text-muted">
            {pl.at.x === 0 ? 'Ball' : `${Math.abs(pl.at.x)} yd ${pl.at.x > 0 ? 'right' : 'left'}`}, {Math.abs(pl.at.y)} yd {pl.at.y <= 0 ? 'deep' : 'off'}
          </div>
        </Field>
      </div>

      <Section title="Assignment" aside={pl.actions.length > 0 ? (
        <button type="button" className="min-h-11 px-2 text-sm font-semibold text-secondary-text" onClick={() => { up((x) => ({ ...x, actions: [] })); onCleared() }}>Clear all</button>
      ) : undefined}>
        {pl.actions.length === 0 && <p className="text-sm text-muted">No assignment yet. Pick a tool on the left and drag from this player.</p>}
        <ul className="border-t border-line">
          {pl.actions.map((a, i) => (
            <li key={i}>
              <div role="button" tabIndex={0} onClick={() => setSelAction(selAction === i ? null : i)} onKeyDown={(e) => { if (e.key === 'Enter') setSelAction(i) }}
                className={`border-b border-l-4 border-b-line py-2.5 pl-3 pr-1 transition-colors ${selAction === i ? 'border-l-primary bg-primary-soft' : 'border-l-transparent'}`}>
                <div className="flex items-center gap-2">
                  <span className="font-display text-xl">{KIND_LABEL[a.kind]}</span>
                  {a.kind === 'man' && a.target && <span className="text-sm text-muted">on {play.players.find((p) => p.id === a.target)?.pos ?? a.target}</span>}
                  {a.kind !== 'man' && a.kind !== 'zone' && <span className="text-sm text-muted">{pathYards(pl, a)} yd</span>}
                  <div className="ml-auto flex items-center gap-1">
                    {a.kind !== 'zone' && a.kind !== 'man' && a.path.length >= 2 && (
                      <button type="button" className="min-h-10 border-2 border-line px-2.5 text-sm font-semibold hover:border-ink"
                        onClick={(e) => { e.stopPropagation(); upAction(i, (x) => ({ ...x, style: x.style === 'curve' ? 'sharp' : 'curve' })) }}>
                        {a.style === 'curve' ? 'Curved' : 'Sharp'}
                      </button>
                    )}
                    <button type="button" aria-label="Delete assignment" className="grid size-10 place-items-center text-secondary-text hover:bg-surface-2"
                      onClick={(e) => { e.stopPropagation(); up((x) => removeAction(x, i)); setSelAction(null) }}><Trash2 className="size-4" /></button>
                  </div>
                </div>
                {selAction === i && a.kind !== 'man' && (
                  <p className="mt-1 text-sm text-muted">{a.kind === 'zone' ? 'Drag the dot on the field to move the zone.' : 'Drag a dot on the field to reshape it. Double-tap a dot to remove that turn.'}</p>
                )}
                {a.kind === 'zone' && (
                  <input className={`${inputCls} mt-2 min-h-10`} value={a.label ?? ''} aria-label="Zone label" onClick={(e) => e.stopPropagation()}
                    onChange={(e) => upAction(i, (x) => ({ ...x, label: e.target.value }))} />
                )}
                {a.kind !== 'motion' && (
                  <div className="mt-2 text-sm" onClick={(e) => e.stopPropagation()}>
                    <span className="mb-1 block font-semibold">When to start</span>
                    <Segmented label={`When ${pl.pos} goes`} value={startKey(a.t0)} options={startOptions(a.t0)}
                      onChange={(v) => upAction(i, (x) => { const n = { ...x }; if (v === 'snap') delete n.t0; else n.t0 = Number(v); return n })} />
                    <p className="mt-1 text-muted" data-testid="start-explain">{startExplain(a)}</p>
                  </div>
                )}
              </div>
            </li>
          ))}
        </ul>
      </Section>

      {pl.team === 'O' && !isPasser && play.side !== 'D' && (
        <Section title="Ball">
          <Segmented label="Ball role" value={role ?? 'none'} onChange={(k) => commit((p) => (k === 'none' ? { ...p, ballPath: p.ballPath?.filter((b) => b.kind === 'snap') } : setBallTo(p, pl.id, k)))}
            options={[{ id: 'none', label: 'None' }, { id: 'handoff', label: 'Handoff' }, { id: 'pitch', label: 'Pitch' }, { id: 'pass', label: 'Throw' }]} />
        </Section>
      )}

      <Field label="Key / read notes">
        <textarea className={`${inputCls} min-h-20 py-2.5`} value={pl.note ?? ''} placeholder="e.g. Read the 3 technique"
          onChange={(e) => up((x) => ({ ...x, note: e.target.value || undefined }))} />
      </Field>
      <Button variant="ghost" className="w-full text-sm text-secondary-text" onClick={onRemove}><Trash2 className="size-4" />Remove player</Button>
    </div>
  )
}

/** Length of an action's path in yards, from where the player is when it starts. */
function pathYards(pl: PlayPlayer, a: Action): number {
  let prev = pl.at, len = 0
  for (const q of a.path) { len += dist(prev, q); prev = q }
  return Math.max(1, Math.round(len))
}

/** Start times as a coach says them. A time the coach (or the library) set to something else keeps its own chip. */
const START_PRESETS = [0.3, 0.6, 1]
const startKey = (t0?: number) => (t0 === undefined || t0 === 0 ? 'snap' : String(t0))
const secs = (t: number) => `${Number(t.toFixed(2))} sec`
function startOptions(t0?: number) {
  const opts = [{ id: 'snap', label: 'At the snap' }, ...START_PRESETS.map((t) => ({ id: String(t), label: `${secs(t)} later` }))]
  if (t0 !== undefined && t0 > 0 && !START_PRESETS.includes(t0)) opts.push({ id: String(t0), label: `${secs(t0)} later` })
  return opts
}
function startExplain(a: Action): string {
  const t = a.t0 ?? 0
  if (t <= 0) return a.kind === 'block' ? 'Fires off the ball at the snap.' : 'Moves at the snap, with everyone else.'
  const wait = `Waits ${secs(t)} after the snap`
  if (a.kind === 'blitz') return `${wait}, a delayed blitz: lets the line declare its protection first.`
  if (a.kind === 'block') return `${wait} before blocking, as on a screen or a check-and-release.`
  if (a.kind === 'run' || a.kind === 'handoff') return `${wait}, a timing step so the back meets the quarterback at the mesh.`
  if (t >= 1) return `${wait}, as on a screen release or a late check-down.`
  return `${wait}, a delayed route: the player checks a block or lets a defender clear first.`
}

const KEYS: [string, string][] = [
  ['V', 'Move players'], ['R U B M', 'Route, run, block, motion'], ['K Z N', 'Rush, zone, man'], ['C', 'Curved / sharp paths'],
  ['Enter', 'Finish tap-tap path'], ['Esc', 'Cancel / deselect'], ['⌫', 'Delete assignment'], ['Arrows', 'Nudge ½ yd (⇧ 2 yd)'],
  ['Space', 'Animate'], ['F', 'Flip play'], ['0', 'Zoom to play / whole field'], ['⌘Z / ⇧⌘Z', 'Undo / redo'], ['⌘S', 'Save now'], ['I', 'Details panel'],
]

function Shortcuts({ onClose }: { onClose: () => void }) {
  return (
    <motion.div initial={{ opacity: 0, scale: 0.96 }} animate={{ opacity: 1, scale: 1 }} exit={{ opacity: 0, scale: 0.96 }} transition={spring}
      className="absolute right-3 top-3 z-30 w-80 border border-line border-t-4 border-t-primary bg-surface p-4 shadow-xl" role="dialog" aria-label="Keyboard shortcuts">
      <div className="mb-2 flex items-center justify-between">
        <h2 className="font-display text-3xl">Shortcuts</h2>
        <IconBtn label="Close" onClick={onClose}><X className="size-5" /></IconBtn>
      </div>
      <dl className="grid grid-cols-[auto_1fr] gap-x-3 gap-y-1.5 text-sm">
        {KEYS.map(([k, v]) => (
          <div key={k} className="contents">
            <dt><kbd className="border border-line bg-surface-2 px-1.5 py-0.5 text-sm font-semibold">{k}</kbd></dt>
            <dd className="text-muted">{v}</dd>
          </div>
        ))}
      </dl>
    </motion.div>
  )
}
