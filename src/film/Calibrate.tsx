import { motion } from 'motion/react'
import { ArrowLeft, Check, RotateCcw } from 'lucide-react'
import { useEffect, useMemo, useRef, useState, type PointerEvent as RPointerEvent } from 'react'
import { db } from '../data/db'
import { Button, Segmented, Slab, spring } from '../ui/kit'
import { FieldCalibration, HALF_WIDTH, HASH_FROM_CENTER } from './ai/homography'
import { calibrationPlan, checkTaps, fieldPointsFor } from './analysis'
import { clock, type Calibration, type Film } from './model'
import { refreshSuggestions } from './runner'

type Tap = { u: number; v: number }
const YARDS = Array.from({ length: 17 }, (_, i) => 10 + i * 5)
const yardOption = (y: number) => (y === 50 ? '50 (midfield)' : `${y < 50 ? y : 100 - y} on the left half`.replace('left', y < 50 ? 'left' : 'right'))
const LOUPE = 168
const ZOOM = 3

/**
 * One-time field setup: the coach taps four spots where two yard lines cross
 * the hashes. A loupe magnifies under the finger/Pencil for accuracy; once all
 * four are in, the fitted field grid is drawn over the frame so the coach can
 * see it sits on the paint.
 */
export default function Calibrate({ film, url, snapTimes, onDone }: { film: Film; url: string; snapTimes: number[]; onDone: () => void }) {
  const prev = film.calibration
  const [left, setLeft] = useState(prev ? prev.field[0].y : 30)
  const [right, setRight] = useState(prev ? prev.field[2].y : 50)
  const [spec, setSpec] = useState<Calibration['hashSpec']>(prev?.hashSpec ?? 'hs')
  const [taps, setTaps] = useState<(Tap | null)[]>(prev ? prev.taps : [null, null, null, null])
  const [active, setActive] = useState(prev ? -1 : 0)
  const [t, setT] = useState(prev?.t ?? Math.max(0, (snapTimes[0] ?? (film.duration ?? 10) * 0.15) - 0.6))
  const [duration, setDuration] = useState(film.duration ?? 0)
  const [loupe, setLoupe] = useState<{ x: number; y: number; u: number; v: number } | null>(null)
  const [saving, setSaving] = useState(false)
  const video = useRef<HTMLVideoElement>(null)
  const stage = useRef<HTMLDivElement>(null)
  const loupeCv = useRef<HTMLCanvasElement>(null)

  const plan = useMemo(() => calibrationPlan(Math.min(left, right), Math.max(left, right)), [left, right])
  const field = useMemo(() => fieldPointsFor(plan, spec), [plan, spec])
  const complete = taps.every(Boolean)
  const problem = complete ? checkTaps(taps as Tap[], field) : left === right ? 'Pick two different yard lines.' : null
  const ratio = film.width && film.height ? film.width / film.height : 16 / 9

  // Seek the frame.
  useEffect(() => {
    const v = video.current
    if (v && Math.abs(v.currentTime - t) > 0.01) v.currentTime = t
  }, [t])

  // Draw the loupe.
  useEffect(() => {
    const v = video.current
    const cv = loupeCv.current
    if (!loupe || !v || !cv || !v.videoWidth) return
    const ctx = cv.getContext('2d')!
    const dpr = window.devicePixelRatio || 1
    cv.width = LOUPE * dpr
    cv.height = LOUPE * dpr
    const rect = stage.current!.getBoundingClientRect()
    const scale = v.videoWidth / rect.width
    const sw = (LOUPE / ZOOM) * scale
    ctx.imageSmoothingEnabled = false
    ctx.fillStyle = '#000'
    ctx.fillRect(0, 0, cv.width, cv.height)
    ctx.drawImage(v, loupe.u * v.videoWidth - sw / 2, loupe.v * v.videoHeight - sw / 2, sw, sw, 0, 0, cv.width, cv.height)
  }, [loupe])

  const toUV = (e: RPointerEvent) => {
    const r = stage.current!.getBoundingClientRect()
    return { x: e.clientX - r.left, y: e.clientY - r.top, u: Math.min(1, Math.max(0, (e.clientX - r.left) / r.width)), v: Math.min(1, Math.max(0, (e.clientY - r.top) / r.height)) }
  }
  const place = (p: Tap) => {
    const i = active >= 0 ? active : taps.findIndex((x) => !x)
    if (i < 0) return
    const next = taps.slice()
    next[i] = p
    setTaps(next)
    const after = next.findIndex((x, k) => !x && k > i)
    setActive(after >= 0 ? after : next.findIndex((x) => !x))
  }

  // Grid preview from the fitted homography: yard lines every 5, hashes and sidelines.
  const grid = useMemo(() => {
    if (!complete || problem) return null
    try {
      const cal = new FieldCalibration((taps as Tap[]).map((p) => ({ x: p.u * 1000, y: (p.v * 1000) / ratio })), field)
      const lines: { d: string; strong: boolean }[] = []
      const P = (x: number, y: number) => {
        const q = cal.toImage({ x, y })
        return `${q.x.toFixed(1)} ${q.y.toFixed(1)}`
      }
      for (let y = 0; y <= 100; y += 5) lines.push({ d: `M${P(-HALF_WIDTH, y)}L${P(HALF_WIDTH, y)}`, strong: y % 10 === 0 })
      const h = HASH_FROM_CENTER[spec]
      for (const x of [-h, h]) lines.push({ d: `M${P(x, 0)}L${P(x, 100)}`, strong: false })
      for (const x of [-HALF_WIDTH, HALF_WIDTH]) lines.push({ d: `M${P(x, 0)}L${P(x, 100)}`, strong: true })
      return lines
    } catch {
      return null
    }
  }, [complete, problem, taps, field, ratio, spec])

  const save = async () => {
    if (!complete || problem) return
    setSaving(true)
    const cal: Calibration = {
      taps: taps as Tap[], field, labels: plan.map((p) => p.label), hashSpec: spec, t,
      error: new FieldCalibration((taps as Tap[]).map((p) => ({ x: p.u * 1000, y: p.v * 1000 })), field).error, at: Date.now(),
    }
    await db.films.update(film.id, { calibration: cal })
    await refreshSuggestions(film.id)
    onDone()
  }

  return (
    <div className="flex h-full min-h-0 flex-col" data-testid="calibrate-view">
      <header className="flex flex-wrap items-center gap-x-4 gap-y-2 border-b border-line bg-surface px-4 py-3 md:px-6">
        <Button variant="ghost" onClick={onDone} aria-label="Cancel field setup" className="-ml-2 px-2"><ArrowLeft className="size-5" /></Button>
        <div className="mr-auto">
          <h1 className="font-display text-4xl">Set up the field</h1>
          <p className="text-sm text-muted">Once per film. Lets Gridiron measure formations, hash and field position.</p>
        </div>
        <Slab onClick={save} disabled={!complete || !!problem || saving} data-testid="save-calibration" className="mr-2"><Check className="size-5" />Save field</Slab>
      </header>

      <div className="grid min-h-0 flex-1 grid-cols-1 overflow-y-auto lg:grid-cols-[minmax(0,1fr)_360px] lg:overflow-hidden">
        <div className="flex flex-col gap-3 p-4 md:p-6 lg:min-h-0 lg:overflow-y-auto">
          <div ref={stage} data-testid="calibration-frame"
            className="relative mx-auto w-full shrink-0 touch-none select-none overflow-hidden bg-ink"
            style={{ aspectRatio: ratio, maxWidth: `calc((100dvh - 260px) * ${ratio})` }}
            onPointerDown={(e) => { (e.target as Element).setPointerCapture?.(e.pointerId); setLoupe(toUV(e)) }}
            onPointerMove={(e) => { if (e.buttons || e.pointerType === 'mouse') setLoupe(toUV(e)) }}
            onPointerUp={(e) => { const p = toUV(e); place({ u: p.u, v: p.v }); if (e.pointerType !== 'mouse') setLoupe(null) }}
            onPointerLeave={() => setLoupe(null)} onPointerCancel={() => setLoupe(null)}>
            <video ref={video} src={url} muted playsInline preload="auto" className="pointer-events-none absolute inset-0 size-full"
              onLoadedMetadata={(e) => { setDuration(e.currentTarget.duration); e.currentTarget.currentTime = t }} />
            <svg className="pointer-events-none absolute inset-0 size-full" viewBox={`0 0 1000 ${1000 / ratio}`} preserveAspectRatio="none" aria-hidden>
              {grid?.map((l, i) => <path key={i} d={l.d} style={{ stroke: 'var(--primary)' }} strokeWidth={l.strong ? 2.6 : 1.6} strokeDasharray="10 7" fill="none" />)}
              {taps.map((p, i) => p && (
                <g key={i} transform={`translate(${p.u * 1000} ${(p.v * 1000) / ratio})`}>
                  <circle r="11" fill="none" style={{ stroke: i === active ? 'var(--primary-soft)' : 'var(--surface)' }} strokeWidth="2.5" />
                  <path d="M-18 0h11M7 0h11M0 -18v11M0 7v11" style={{ stroke: 'var(--surface)' }} strokeWidth="2" />
                  <rect x="12" y="-30" width="22" height="20" style={{ fill: 'var(--primary)' }} />
                  <text x="23" y="-15" textAnchor="middle" style={{ fill: 'var(--on-primary)', font: '800 14px var(--font-sans)' }}>{i + 1}</text>
                </g>
              ))}
            </svg>
            {loupe && (
              <div className="pointer-events-none absolute z-10 overflow-hidden rounded-full border-4 border-surface shadow-2xl"
                style={{ width: LOUPE, height: LOUPE, left: loupe.x - LOUPE / 2, top: loupe.y - LOUPE - 36 < 0 ? loupe.y + 36 : loupe.y - LOUPE - 36 }}>
                <canvas ref={loupeCv} className="size-full" />
                <svg className="absolute inset-0 size-full" viewBox="0 0 100 100" aria-hidden>
                  <path d="M50 30v14M50 56v14M30 50h14M56 50h14" style={{ stroke: 'var(--surface)' }} strokeWidth="1.6" />
                  <circle cx="50" cy="50" r="1.6" style={{ fill: 'var(--primary-soft)' }} />
                </svg>
              </div>
            )}
          </div>
          <label className="mx-auto flex w-full max-w-3xl items-center gap-4">
            <span className="shrink-0 font-semibold">Frame</span>
            <input type="range" min={0} max={Math.max(0.1, duration)} step={0.1} value={t} onChange={(e) => setT(Number(e.target.value))} className="min-h-11 flex-1 accent-[var(--primary-ui)]" aria-label="Choose a frame" />
            <span className="w-12 text-right font-jersey text-lg">{clock(t)}</span>
          </label>
          <p className="mx-auto max-w-3xl text-center text-sm text-muted">Pick a frame where both yard lines and both hashes are visible, ideally before the snap.</p>
        </div>

        <aside className="border-t border-line bg-surface p-5 md:p-6 lg:overflow-y-auto lg:border-t-0 lg:border-l">
          <h2 className="font-display text-3xl">Which yard lines can you see?</h2>
          <div className="mt-3 grid grid-cols-2 gap-4">
            <label className="block"><span className="mb-1 block text-sm font-semibold text-muted">Left line on screen</span>
              <select value={left} onChange={(e) => setLeft(Number(e.target.value))} className="min-h-11 w-full cursor-pointer border-b-2 border-line bg-transparent font-semibold outline-none" aria-label="Left yard line">
                {YARDS.map((y) => <option key={y} value={y}>{yardOption(y)}</option>)}
              </select></label>
            <label className="block"><span className="mb-1 block text-sm font-semibold text-muted">Right line on screen</span>
              <select value={right} onChange={(e) => setRight(Number(e.target.value))} className="min-h-11 w-full cursor-pointer border-b-2 border-line bg-transparent font-semibold outline-none" aria-label="Right yard line">
                {YARDS.map((y) => <option key={y} value={y}>{yardOption(y)}</option>)}
              </select></label>
          </div>
          <div className="mt-5">
            <span className="mb-1 block text-sm font-semibold text-muted">Hash marks</span>
            <Segmented label="Hash marks" value={spec} onChange={setSpec} options={[{ id: 'hs', label: 'High school' }, { id: 'college', label: 'College' }, { id: 'nfl', label: 'NFL' }]} />
          </div>

          <h2 className="mt-8 font-display text-3xl">Tap these four spots</h2>
          <p className="text-sm text-muted">Far hash is the one away from the camera. Touch and slide to aim with the magnifier, lift to place.</p>
          <ol className="mt-3" data-testid="calibration-steps">
            {plan.map((p, i) => (
              <li key={p.key}>
                <button type="button" onClick={() => setActive(i)} aria-current={i === active ? 'step' : undefined}
                  className={`relative flex min-h-14 w-full items-center gap-4 border-b border-line px-2 text-left ${i === active ? 'font-semibold' : ''}`}>
                  {i === active && <motion.span layoutId="cal-active" transition={spring} aria-hidden className="absolute inset-y-1 left-0 w-1.5 -skew-x-12 bg-primary" />}
                  <span className={`cut-sm grid h-9 w-10 shrink-0 place-items-center font-jersey text-lg ${taps[i] ? 'bg-primary text-on-primary' : 'bg-surface-2'}`}>{taps[i] ? <Check className="size-5" /> : i + 1}</span>
                  <span className="flex-1">{p.label}</span>
                  {i === active && <span className="text-sm text-primary-text">tap now</span>}
                </button>
              </li>
            ))}
          </ol>
          <div className="mt-4 flex items-center gap-3">
            <Button variant="ghost" onClick={() => { setTaps([null, null, null, null]); setActive(0) }} disabled={!taps.some(Boolean)}><RotateCcw className="size-4" />Start over</Button>
          </div>
          {problem && <p className="mt-4 border-l-4 border-secondary-text pl-3 font-semibold text-secondary-text" role="alert">{problem}</p>}
          {grid && <p className="mt-4 border-l-4 border-primary pl-3" data-testid="calibration-ok">Check the dashed lines: they should sit on the hashes and yard lines. If they don’t, tap a step and place it again.</p>}
        </aside>
      </div>
    </div>
  )
}
