import { ArrowLeft, Check, Magnet } from 'lucide-react'
import { useEffect, useMemo, useRef, useState, type PointerEvent as RPointerEvent } from 'react'
import { db } from '../data/db'
import { Button, Segmented, Slab } from '../ui/kit'
import { fieldAt, snapToLines, type HashSpec, type PlayField } from './ai/fieldreg'
import { applyH, fitHomography, HALF_WIDTH, HASH_FROM_CENTER, invertH, type H3 } from './ai/homography'
import { fieldStatus, toFieldCalibration } from './analysis'
import { clock, type Film, type FilmPlay } from './model'
import { refreshSuggestions } from './runner'

type Pt = { x: number; y: number }
const LOUPE = 156
const ZOOM = 3
const HIT = 30

/**
 * Fallback when the automatic field fit is missing or rough: the field grid is
 * drawn over the play's snap frame with four handles (two yard lines at both
 * hashes). Drag a handle and the whole grid follows; let go and it snaps onto
 * the paint when the paint agrees. Never picking points from scratch.
 */
export default function FieldAdjust({ film, play, plays, url, onDone }: { film: Film; play: FilmPlay; plays: FilmPlay[]; url: string; onDone: () => void }) {
  const size = play.trace?.frameSize ?? { width: film.width ?? 1280, height: film.height ?? 720 }
  const ratio = size.width / size.height
  const VW = 1000
  const VH = VW / ratio
  const k = VW / size.width // analysed px -> viewBox

  // Starting fit: the play's own (automatic or earlier adjustment), else the film's old taps, else a typical sideline view.
  const start = useMemo(() => {
    const t = play.segment.snapTime
    let i2f: H3 | null = play.field ? fieldAt(play.field, t, 0) : null
    if (!i2f && film.calibration) {
      try { i2f = toFieldCalibration(film.calibration, size).imageToField } catch { i2f = null }
    }
    const spec: HashSpec = play.field?.hashSpec ?? film.calibration?.hashSpec ?? 'hs'
    return { i2f, spec }
  }, [play, film.calibration, size])

  const [spec, setSpec] = useState<HashSpec>(start.spec)
  const [handles, setHandles] = useState<Pt[] | null>(null)
  const [yards, setYards] = useState<[number, number]>([45, 55])
  const [drag, setDrag] = useState<number | null>(null)
  const [loupe, setLoupe] = useState<{ x: number; y: number; u: number; v: number } | null>(null)
  const [note, setNote] = useState<string | null>(null)
  const [anchor, setAnchor] = useState<string>(play.field?.anchor !== undefined ? String(yards[0] + play.field.anchor) : '')
  const [applyOthers, setApplyOthers] = useState(true)
  const [saving, setSaving] = useState(false)
  const video = useRef<HTMLVideoElement>(null)
  const stage = useRef<HTMLDivElement>(null)
  const loupeCv = useRef<HTMLCanvasElement>(null)
  const h = HASH_FROM_CENTER[spec]
  const fieldPts = useMemo<Pt[]>(() => [{ x: -h, y: yards[0] }, { x: -h, y: yards[1] }, { x: h, y: yards[0] }, { x: h, y: yards[1] }], [h, yards])

  // Place the handles once: on the fit's yard lines nearest the middle of the frame, both in view.
  useEffect(() => {
    if (handles) return
    if (start.i2f) {
      const f2i = invertH(start.i2f)
      const c = applyH(start.i2f, { x: size.width / 2, y: size.height * 0.55 })
      const inView = (p: Pt) => p.x > size.width * 0.04 && p.x < size.width * 0.96 && p.y > size.height * 0.04 && p.y < size.height * 0.96
      const base = Math.round(c.y / 5) * 5
      const hh = HASH_FROM_CENTER[start.spec]
      for (const [a, b] of [[base - 10, base + 10], [base - 5, base + 5], [base - 5, base], [base, base + 5]] as const) {
        const pts = [{ x: -hh, y: a }, { x: -hh, y: b }, { x: hh, y: a }, { x: hh, y: b }].map((p) => applyH(f2i, p))
        if (pts.every(inView) || (a === base && b === base + 5)) {
          setYards([a, b])
          setHandles(pts)
          if (play.field?.anchor !== undefined) setAnchor(String(a + play.field.anchor))
          return
        }
      }
    }
    // No fit at all: a typical high sideline view, for the coach to drag onto the paint.
    setHandles([{ x: 0.37, y: 0.4 }, { x: 0.63, y: 0.4 }, { x: 0.27, y: 0.72 }, { x: 0.73, y: 0.72 }].map((p) => ({ x: p.x * size.width, y: p.y * size.height })))
  }, [handles, start, size, play.field?.anchor])

  const f2i = useMemo(() => {
    if (!handles) return null
    try {
      const m = fitHomography(fieldPts, handles)
      return m.every(Number.isFinite) ? m : null
    } catch {
      return null
    }
  }, [handles, fieldPts])

  // Grid: every 5 yards across the visible stretch, both hash rows and sidelines.
  const grid = useMemo(() => {
    if (!f2i) return []
    const out: { d: string; strong: boolean }[] = []
    const P = (x: number, y: number) => {
      const q = applyH(f2i, { x, y })
      return `${(q.x * k).toFixed(1)} ${(q.y * k).toFixed(1)}`
    }
    for (let y = yards[0] - 30; y <= yards[1] + 30; y += 5) out.push({ d: `M${P(-HALF_WIDTH, y)}L${P(HALF_WIDTH, y)}`, strong: y === yards[0] || y === yards[1] })
    for (const x of [-h, h]) out.push({ d: `M${P(x, yards[0] - 30)}L${P(x, yards[1] + 30)}`, strong: false })
    for (const x of [-HALF_WIDTH, HALF_WIDTH]) out.push({ d: `M${P(x, yards[0] - 30)}L${P(x, yards[1] + 30)}`, strong: true })
    return out
  }, [f2i, yards, h, k])

  // Show the snap frame.
  useEffect(() => {
    const v = video.current
    if (v) v.currentTime = Math.max(0, play.segment.snapTime - 0.2)
  }, [play.segment.snapTime])

  useEffect(() => {
    const v = video.current
    const cv = loupeCv.current
    if (!loupe || !v || !cv || !v.videoWidth) return
    const ctx = cv.getContext('2d')!
    const dpr = window.devicePixelRatio || 1
    cv.width = LOUPE * dpr
    cv.height = LOUPE * dpr
    const rect = stage.current!.getBoundingClientRect()
    const sw = (LOUPE / ZOOM) * (v.videoWidth / rect.width)
    ctx.imageSmoothingEnabled = false
    ctx.drawImage(v, loupe.u * v.videoWidth - sw / 2, loupe.v * v.videoHeight - sw / 2, sw, sw, 0, 0, cv.width, cv.height)
  }, [loupe])

  const toLocal = (e: RPointerEvent) => {
    const r = stage.current!.getBoundingClientRect()
    const u = Math.min(1, Math.max(0, (e.clientX - r.left) / r.width))
    const v = Math.min(1, Math.max(0, (e.clientY - r.top) / r.height))
    return { x: e.clientX - r.left, y: e.clientY - r.top, u, v, px: { x: u * size.width, y: v * size.height } }
  }
  const nearest = (p: Pt) => {
    if (!handles) return -1
    const r = stage.current!.getBoundingClientRect()
    const scale = r.width / size.width
    let best = -1
    let bd = Infinity
    handles.forEach((q, i) => {
      const d = Math.hypot((q.x - p.x) * scale, (q.y - p.y) * scale)
      if (d < bd) { bd = d; best = i }
    })
    return bd <= HIT * 1.6 ? best : -1
  }

  /** Grab the frame at analysis size and pull the grid onto the paint. */
  const snap = (from: Pt[], quiet = false) => {
    const v = video.current
    if (!v || !v.videoWidth) return
    const cv = document.createElement('canvas')
    cv.width = size.width
    cv.height = size.height
    const ctx = cv.getContext('2d', { willReadFrequently: true })!
    ctx.drawImage(v, 0, 0, size.width, size.height)
    let guess: H3
    try { guess = fitHomography(fieldPts, from) } catch { return }
    const fit = snapToLines(ctx.getImageData(0, 0, size.width, size.height), guess, spec)
    if (!fit || fit.confidence < 0.45) {
      if (!quiet) setNote('The paint is too faint here to snap to. Line the handles up by eye; that works too.')
      return
    }
    const next = fieldPts.map((p) => applyH(fit.fieldToImage, p))
    // Only take a snap that stays close to where the coach put things.
    const moved = Math.max(...next.map((p, i) => Math.hypot(p.x - from[i].x, p.y - from[i].y)))
    if (quiet && moved > size.width * 0.04) return
    setHandles(next)
    setNote('Snapped onto the painted lines.')
  }

  const others = plays.filter((p) => p.id !== play.id && ['missing', 'rough'].includes(fieldStatus(p, film.calibration)))

  const save = async () => {
    if (!f2i) return
    setSaving(true)
    const i2f = invertH(f2i)
    const fit: PlayField = {
      keys: [{ t: play.segment.snapTime, h: i2f.map((x) => Number(x.toPrecision(7))), c: 1 }],
      confidence: 1, view: play.field?.view ?? 'sideline', hashSpec: spec, manual: true,
      anchor: anchor === '' ? undefined : Number(anchor) - yards[0],
    }
    const targets = [play.id, ...(applyOthers ? others.map((p) => p.id) : [])]
    await db.transaction('rw', db.filmPlays, async () => {
      for (const id of targets) await db.filmPlays.update(id, { field: id === play.id ? fit : { ...fit, anchor: undefined } })
    })
    await refreshSuggestions(film.id)
    onDone()
  }

  const LABELS = ['far hash', 'far hash', 'near hash', 'near hash']
  const yardOptions = Array.from({ length: 21 }, (_, i) => i * 5)
  const yardWord = (y: number) => (y === 0 || y === 100 ? 'Goal line' : y === 50 ? '50' : y < 50 ? `Own ${y}` : `Opp ${100 - y}`)

  return (
    <div className="flex h-full min-h-0 flex-col" data-testid="field-adjust">
      <header className="flex flex-wrap items-center gap-x-4 gap-y-2 border-b border-line bg-surface px-4 py-3 md:px-6">
        <Button variant="ghost" onClick={onDone} aria-label="Back to the play" className="-ml-2 px-2"><ArrowLeft className="size-5" /></Button>
        <div className="mr-auto">
          <h1 className="font-display text-4xl">Line up the field</h1>
          <p className="text-sm text-muted">Play {play.index + 1}, snap at {clock(play.segment.snapTime)}. Drag the four handles onto the hash marks; the grid follows.</p>
        </div>
        <Slab onClick={save} disabled={!f2i || saving} data-testid="save-field" className="mr-2"><Check className="size-5" />Use this field</Slab>
      </header>

      <div className="grid min-h-0 flex-1 grid-cols-1 overflow-y-auto lg:grid-cols-[minmax(0,1fr)_340px] lg:overflow-hidden">
        <div className="flex flex-col gap-3 p-4 md:p-6 lg:min-h-0 lg:overflow-y-auto">
          <div ref={stage} data-testid="field-frame"
            className="relative mx-auto w-full shrink-0 touch-none select-none overflow-hidden bg-ink"
            style={{ aspectRatio: ratio, maxWidth: `calc((100dvh - 230px) * ${ratio})` }}
            onPointerDown={(e) => {
              const p = toLocal(e)
              const i = nearest(p.px)
              if (i < 0) return
              ;(e.currentTarget as Element).setPointerCapture?.(e.pointerId)
              setDrag(i)
              setNote(null)
              setLoupe(p)
            }}
            onPointerMove={(e) => {
              if (drag === null || !handles) return
              const p = toLocal(e)
              setHandles(handles.map((q, i) => (i === drag ? p.px : q)))
              setLoupe(p)
            }}
            onPointerUp={() => {
              if (drag !== null && handles) snap(handles, true)
              setDrag(null)
              setLoupe(null)
            }}
            onPointerCancel={() => { setDrag(null); setLoupe(null) }}>
            <video ref={video} src={url} muted playsInline preload="auto" className="pointer-events-none absolute inset-0 size-full"
              onLoadedMetadata={(e) => { e.currentTarget.currentTime = Math.max(0, play.segment.snapTime - 0.2) }} />
            <svg className="pointer-events-none absolute inset-0 size-full" viewBox={`0 0 ${VW} ${VH}`} preserveAspectRatio="none" aria-hidden>
              {grid.map((l, i) => <path key={i} d={l.d} style={{ stroke: 'var(--primary)' }} strokeWidth={l.strong ? 2.8 : 1.6} strokeDasharray={l.strong ? undefined : '10 7'} fill="none" opacity={0.9} />)}
              {handles?.map((p, i) => (
                <g key={i} transform={`translate(${p.x * k} ${p.y * k})`} data-handle={i}>
                  <circle r={HIT} style={{ fill: 'var(--primary)' }} opacity={drag === i ? 0.28 : 0.16} />
                  <circle r="12" fill="none" style={{ stroke: 'var(--surface)' }} strokeWidth="3" />
                  <circle r="12" fill="none" style={{ stroke: 'var(--primary)' }} strokeWidth="1.5" />
                  <path d="M-20 0h9M11 0h9M0 -20v9M0 11v9" style={{ stroke: 'var(--surface)' }} strokeWidth="2.2" />
                </g>
              ))}
            </svg>
            {handles && (
              <div className="pointer-events-none absolute inset-0" aria-hidden>
                {handles.map((p, i) => (
                  <span key={i} className="absolute -translate-x-1/2 whitespace-nowrap bg-surface px-1.5 text-xs font-semibold text-ink shadow"
                    style={{ left: `${(p.x / size.width) * 100}%`, top: `calc(${(p.y / size.height) * 100}% + 34px)` }}>{LABELS[i]}</span>
                ))}
              </div>
            )}
            {loupe && (
              <div className="pointer-events-none absolute z-10 overflow-hidden rounded-full border-4 border-surface shadow-2xl"
                style={{ width: LOUPE, height: LOUPE, left: loupe.x - LOUPE / 2, top: loupe.y - LOUPE - 48 < 0 ? loupe.y + 48 : loupe.y - LOUPE - 48 }}>
                <canvas ref={loupeCv} className="size-full" />
                <svg className="absolute inset-0 size-full" viewBox="0 0 100 100" aria-hidden>
                  <path d="M50 30v14M50 56v14M30 50h14M56 50h14" style={{ stroke: 'var(--surface)' }} strokeWidth="1.6" />
                </svg>
              </div>
            )}
          </div>
          <p className="mx-auto max-w-3xl text-center text-sm text-muted">The two thick lines are yard lines 5 or 10 yards apart. Put each handle where a yard line meets a hash mark.</p>
        </div>

        <aside className="border-t border-line bg-surface p-5 md:p-6 lg:overflow-y-auto lg:border-t-0 lg:border-l">
          <h2 className="font-display text-3xl">Fine-tune</h2>
          <div className="mt-3 flex flex-col gap-3">
            <Button variant="line" onClick={() => handles && snap(handles)} disabled={!handles} data-testid="snap-field"><Magnet className="size-5" />Snap to the lines</Button>
            {note && <p className="border-l-4 border-primary pl-3 text-sm" role="status">{note}</p>}
          </div>
          <div className="mt-6">
            <span className="mb-1 block text-sm font-semibold text-muted">Hash marks on this field</span>
            <Segmented label="Hash marks" value={spec} onChange={setSpec} options={[{ id: 'hs', label: 'High school' }, { id: 'college', label: 'College' }, { id: 'nfl', label: 'NFL' }]} />
          </div>
          <label className="mt-6 block">
            <span className="mb-1 block text-sm font-semibold text-muted">The thick line on the left is the (optional)</span>
            <select value={anchor} onChange={(e) => setAnchor(e.target.value)} aria-label="Yard line of the left thick line"
              className="min-h-11 w-full cursor-pointer border-b-2 border-line bg-transparent font-semibold outline-none">
              <option value="">Not sure</option>
              {yardOptions.map((y) => <option key={y} value={y}>{yardWord(y)}</option>)}
            </select>
            <span className="mt-1 block text-sm text-muted">Tell it once and field position is suggested for this play too.</span>
          </label>
          {others.length > 0 && (
            <label className="mt-6 flex min-h-11 cursor-pointer items-start gap-3">
              <input type="checkbox" checked={applyOthers} onChange={(e) => setApplyOthers(e.target.checked)} className="mt-1 size-5 accent-[var(--primary-ui)]" />
              <span><span className="font-semibold">Also use it for {others.length} other {others.length === 1 ? 'play' : 'plays'}</span>
                <span className="block text-sm text-muted">where the field wasn’t found. Right when the camera stayed put.</span></span>
            </label>
          )}
        </aside>
      </div>
    </div>
  )
}
