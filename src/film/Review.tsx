import { useLiveQuery } from 'dexie-react-hooks'
import { motion } from 'motion/react'
import { BookPlus, Check, ChevronLeft, ChevronRight, Crosshair, Map as MapIcon, Pause, PenLine, Play as PlayIcon, Sparkles } from 'lucide-react'
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { useNavigate } from 'react-router'
import { db, uid } from '../data/db'
import { OFFENSE_FORMATIONS } from '../playbook/formations'
import { PlayDiagram } from '../playbook/PlayDiagram'
import { Button, Chip, Jersey, Segmented, Slab, spring } from '../ui/kit'
import type { Hash, PlayKind } from './ai/tendencies'
import { fieldStatus, toPlaybookPlay, trackingView } from './analysis'
import TrackingMap from './TrackingMap'
import {
  HASH_LABEL, PLAYTYPE_LABEL, RESULT_LABEL, clock, confidenceWord, downDistance, readWord, fieldPosLabel, gainLabel, isTagged, nextSituation,
  type Film, type FilmPlay, type FilmResult, type PlayTags, type Stroke,
} from './model'
import Telestrator, { type Tool } from './Telestrator'
import { Stepper, Suggest, TagRow, Toast } from './ui'
import {
  BACKFIELD_LABEL, BACKFIELD_SHORT, BACKFIELDS, CONCEPT_LABEL, CONCEPT_TYPE, FIELD_ZONE_LABEL, MOTION_LABEL, MOTIONS, PASS_CONCEPTS, PERSONNEL, RUN_CONCEPTS, fieldZone,
  type Backfield, type Concept, type MotionKind, type Personnel, type Side,
} from './scout/vocab'

/** Play list narrowed by the scouting report ("show me the plays behind this tell"). */
export interface ReviewFilter { label: string; total: number; clear: () => void }

/** Laptop tagging keys. Shown under the tag panel on devices with a fine pointer. */
const TYPE_KEYS: Record<string, PlayKind> = { r: 'run', p: 'pass', s: 'screen', o: 'rpo' }
const DIR_KEYS: Record<string, 'L' | 'M' | 'R'> = { z: 'L', x: 'M', c: 'R' }

const isTyping = (el: EventTarget | null) => el instanceof HTMLElement && (el.isContentEditable || ['INPUT', 'TEXTAREA', 'SELECT'].includes(el.tagName))

export default function Review({ film, plays, url, onAdjust, startAt, filter }: { film: Film; plays: FilmPlay[]; url: string; onAdjust: (playId: string) => void; startAt?: string | null; filter?: ReviewFilter }) {
  const [idx, setIdx] = useState(() => Math.max(0, plays.findIndex((p) => p.id === startAt)))
  const [playing, setPlaying] = useState(false)
  const [time, setTime] = useState(0)
  const [rate, setRate] = useState<'1' | '0.5'>('1')
  const [draw, setDraw] = useState(false)
  const [bird, setBird] = useState(() => typeof localStorage !== 'undefined' && localStorage.getItem('film.birdseye') === '1')
  const [tool, setTool] = useState<Tool>('arrow')
  const [color, setColor] = useState<Stroke['color']>('primary')
  const [toast, setToast] = useState<{ text: string; action?: { label: string; run: () => void } } | null>(null)
  const video = useRef<HTMLVideoElement>(null)
  const navigate = useNavigate()
  const play = plays[Math.min(idx, plays.length - 1)]
  const ratio = film.width && film.height ? film.width / film.height : 16 / 9

  // Merge inside the database so quick successive edits never overwrite each other.
  const patch = useCallback((p: FilmPlay, t: Partial<PlayTags>) => db.filmPlays.where('id').equals(p.id).modify((fp) => { fp.tags = { ...fp.tags, ...t }; fp.updatedAt = Date.now() }), [])

  const select = useCallback((i: number, autoplay = true) => {
    const n = Math.max(0, Math.min(plays.length - 1, i))
    // Carry down & distance forward from the previous play the coach tagged (not across a filtered list).
    if (!filter && n === idx + 1 && !plays[n].tags.down) {
      const s = nextSituation(plays[idx].tags)
      if (s) void patch(plays[n], s)
    }
    setIdx(n)
    setDraw(false)
    const v = video.current
    if (v) {
      v.currentTime = plays[n].segment.start
      if (autoplay) void v.play().catch(() => undefined)
    }
  }, [idx, plays, patch, filter])

  // Initial frame: first play's start, paused.
  useEffect(() => {
    const v = video.current
    if (v && play) v.currentTime = play.segment.start
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  useEffect(() => {
    if (video.current) video.current.playbackRate = Number(rate)
  }, [rate])

  const toggle = useCallback(() => {
    const v = video.current
    if (!v) return
    if (v.paused) {
      if (v.currentTime >= play.segment.end - 0.05) v.currentTime = play.segment.start
      setDraw(false)
      void v.play().catch(() => undefined)
    } else v.pause()
  }, [play])

  const startDraw = () => {
    video.current?.pause()
    setDraw((d) => !d)
  }

  // Laptop shortcuts.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (isTyping(e.target) || e.metaKey || e.ctrlKey || e.altKey) return
      const k = e.key.toLowerCase()
      if (k === 'j') select(idx - 1)
      else if (k === 'k') select(idx + 1)
      else if (k === ' ') { e.preventDefault(); toggle() }
      else if (['1', '2', '3', '4'].includes(k)) void patch(play, { down: Number(k) as 1 | 2 | 3 | 4 })
      else if (k in TYPE_KEYS) void patch(play, { playType: TYPE_KEYS[k] })
      else if (k in DIR_KEYS) void patch(play, { direction: DIR_KEYS[k] })
      else if (k === 'n') void patch(play, { motion: 'none', motionTo: undefined })
      else if (k === 'escape') setDraw(false)
      else return
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [idx, select, toggle, patch, play])

  const addStroke = (s: Stroke) => db.filmPlays.where('id').equals(play.id).modify((fp) => { fp.drawings = [...fp.drawings, s] })
  const undoStroke = () => db.filmPlays.update(play.id, { drawings: play.drawings.slice(0, -1) })
  const clearStrokes = () => db.filmPlays.update(play.id, { drawings: [] })

  const saveToPlaybook = async () => {
    const p = toPlaybookPlay(play, film, uid())
    if (!p) return
    await db.plays.put(p)
    await db.filmPlays.update(play.id, { savedPlayId: p.id })
    setToast({ text: `Saved to playbook as ${p.name}`, action: { label: 'Open playbook', run: () => navigate('/playbook') } })
  }

  const tracking = useMemo(() => (bird && play ? trackingView(play, film.calibration) : null), [bird, play, film.calibration])
  const toggleBird = () => setBird((b) => {
    try { localStorage.setItem('film.birdseye', b ? '0' : '1') } catch { /* private mode */ }
    return !b
  })

  const inPlay = play && time >= play.segment.start - 0.05 && time <= play.segment.end + 0.05
  const seg = play.segment

  return (
    <div className="grid h-full min-h-0 grid-cols-1 overflow-y-auto xl:grid-cols-[minmax(0,1fr)_380px] xl:overflow-hidden" data-testid="review">
      {/* video + tags */}
      <div className="min-w-0 xl:overflow-y-auto">
        <div className="bg-ink">
          <div className="relative mx-auto" style={{ aspectRatio: ratio, maxWidth: `min(100%, calc(58dvh * ${ratio}))` }}>
            <video ref={video} src={url} playsInline preload="auto" className="absolute inset-0 size-full" data-testid="film-video"
              onPlay={() => setPlaying(true)} onPause={() => setPlaying(false)}
              onTimeUpdate={(e) => {
                const v = e.currentTarget
                setTime(v.currentTime)
                if (!v.paused && v.currentTime >= seg.end) v.pause()
              }} onSeeked={(e) => setTime(e.currentTarget.currentTime)} onClick={toggle} />
            <Telestrator ratio={ratio} strokes={play.drawings} time={time} visible={!playing} active={draw} tool={tool} color={color} onAdd={addStroke} />
            <div className="pointer-events-none absolute top-0 left-0 z-10 flex items-stretch">
              <span className="bg-primary px-3 py-1 font-jersey text-xl text-on-primary" data-testid="play-badge">Play {play.index + 1}</span>
              {downDistance(play.tags) && <span className="bg-surface px-3 py-1 font-jersey text-xl text-ink [clip-path:polygon(0_0,100%_0,calc(100%-12px)_100%,0_100%)] pr-5">{downDistance(play.tags)}</span>}
            </div>
          </div>
        </div>

        {/* transport */}
        <div className="flex flex-wrap items-center gap-x-3 gap-y-2 border-b border-line bg-surface px-3 py-2 md:px-5">
          <Button aria-label="Previous play" onClick={() => select(idx - 1)} disabled={idx === 0} className="px-2.5"><ChevronLeft className="size-6" /></Button>
          <Button aria-label={playing ? 'Pause' : 'Play'} onClick={toggle} className="px-2.5" data-testid="play-pause">{playing ? <Pause className="size-6" /> : <PlayIcon className="size-6" />}</Button>
          <Button aria-label="Next play" onClick={() => select(idx + 1)} disabled={idx >= plays.length - 1} className="px-2.5"><ChevronRight className="size-6" /></Button>
          <input type="range" aria-label="Scrub this play" min={seg.start} max={seg.end} step={0.04} value={inPlay ? time : seg.start}
            onChange={(e) => { const v = video.current; if (v) { v.pause(); v.currentTime = Number(e.target.value) } }}
            className="min-h-11 min-w-32 flex-1 accent-[var(--primary-ui)]" />
          <span className="w-24 text-right font-jersey text-lg tabular-nums">{clock(Math.max(0, time - seg.start))} <span className="text-muted">/ {clock(seg.end - seg.start)}</span></span>
          <Segmented label="Speed" value={rate} onChange={setRate} options={[{ id: '1', label: '1x' }, { id: '0.5', label: '½x' }]} />
          <Button variant={draw ? 'soft' : 'ghost'} onClick={startDraw} aria-pressed={draw} data-testid="draw-toggle"><PenLine className="size-5" />Draw</Button>
          <Button variant={bird ? 'soft' : 'ghost'} onClick={toggleBird} aria-pressed={bird} data-testid="birdseye-toggle"><MapIcon className="size-5" />Bird’s-eye</Button>
        </div>
        {bird && (
          <motion.div initial={{ height: 0, opacity: 0 }} animate={{ height: 'auto', opacity: 1 }} transition={spring} className="overflow-hidden border-b border-line bg-surface-2" data-testid="birdseye">
            {tracking ? (
              <div className="mx-auto grid max-w-4xl gap-3 px-3 py-3 md:grid-cols-[minmax(0,1fr)_200px] md:items-center md:px-5">
                <TrackingMap view={tracking} time={inPlay ? time : play.segment.snapTime} className="max-h-[42dvh] border border-line" />
                <div className="text-sm">
                  <p className="font-display text-2xl">What the AI saw</p>
                  <p className="mt-1 text-muted">Filled dots are the offense, crosses the defense, the bold line is the line of scrimmage. Labels are the routes it read. Scrub the film and it follows.</p>
                  {play.suggestion?.concept && <p className="mt-2 font-semibold">{play.suggestion.concept.name}<span className="font-normal text-muted"> · {play.suggestion.concept.why}</span></p>}
                </div>
              </div>
            ) : (
              <p className="px-5 py-3 text-muted">{fieldStatus(play, film.calibration) === 'missing' ? 'The field couldn’t be mapped on this play, so there is nothing to draw from above. Line up the field and it appears.' : 'Not enough players were tracked on this play to draw it from above.'}</p>
            )}
          </motion.div>
        )}
        {draw && (
          <motion.div initial={{ height: 0 }} animate={{ height: 'auto' }} transition={spring} className="overflow-hidden border-b border-line bg-surface-2">
            <div className="flex flex-wrap items-center gap-x-5 gap-y-2 px-3 py-2 md:px-5">
              <Segmented label="Drawing tool" value={tool} onChange={setTool} options={[{ id: 'arrow', label: 'Arrow' }, { id: 'circle', label: 'Circle' }, { id: 'pen', label: 'Pen' }]} />
              <div className="flex items-center gap-1" role="radiogroup" aria-label="Ink color">
                {(['primary', 'dark', 'light'] as const).map((c) => (
                  <button key={c} type="button" role="radio" aria-checked={color === c} aria-label={{ primary: 'Team color', dark: 'Black', light: 'White' }[c]} onClick={() => setColor(c)}
                    className={`grid size-11 place-items-center ${color === c ? 'bg-surface' : ''}`}>
                    <span className="size-6 -skew-x-12 border-2 border-ink/30" style={{ background: { primary: 'var(--primary)', dark: 'var(--text)', light: 'var(--surface)' }[c] }} />
                  </button>
                ))}
              </div>
              <Button onClick={undoStroke} disabled={!play.drawings.length}>Undo</Button>
              <Button onClick={clearStrokes} disabled={!play.drawings.length}>Clear</Button>
              <span className="text-sm text-muted">Drawings stay with this play and show when it's paused here.</span>
            </div>
          </motion.div>
        )}

        {/* play list: under the video on iPad (portrait 12.9-inch included: beside it, the tags get squeezed) */}
        <div className="max-h-80 overflow-y-auto border-b border-line bg-surface xl:hidden" aria-label="Plays">
          <PlayList plays={plays} idx={idx} select={select} compact filter={filter} />
        </div>

        <TagPanel key={play.id} film={film} play={play} patch={(t) => patch(play, t)} onAdjust={() => onAdjust(play.id)} onSave={saveToPlaybook} />
      </div>

      {/* play list: beside the video on laptop */}
      <aside className="hidden overflow-y-auto border-l border-line bg-surface xl:block" aria-label="Plays" data-testid="play-list">
        <PlayList plays={plays} idx={idx} select={select} filter={filter} />
      </aside>
      <Toast toast={toast} onDone={() => setToast(null)} />
    </div>
  )
}

function PlayList({ plays, idx, select, compact, filter }: { plays: FilmPlay[]; idx: number; select: (i: number) => void; compact?: boolean; filter?: ReviewFilter }) {
  return (
    <>
      {filter && (
        <div className="flex items-center gap-3 border-b border-line bg-primary-soft px-4 py-2 text-on-primary-soft" data-testid="review-filter">
          <span className="min-w-0 flex-1 text-sm"><b className="font-semibold">{plays.length} of {filter.total} plays</b> behind the tell: {filter.label}</span>
          <Button variant="ghost" onClick={filter.clear} className="shrink-0 text-on-primary-soft">Show all</Button>
        </div>
      )}
      <div className="sticky top-0 z-10 flex items-baseline gap-2 border-b border-line bg-surface px-4 py-3">
        <span className="font-display text-3xl">Plays</span>
        <span className="font-jersey text-xl text-muted">{plays.filter((p) => isTagged(p.tags)).length}/{plays.length}</span>
        <span className="text-sm text-muted">tagged</span>
        <span className="ml-auto hidden text-sm text-muted pointer-fine:inline">J and K step through plays</span>
      </div>
      <ul>
        {plays.map((p, i) => <PlayRow key={p.id} play={p} active={i === idx} onClick={() => select(i)} testId={compact ? undefined : `play-row-${p.index + 1}`} />)}
      </ul>
    </>
  )
}

function PlayRow({ play, active, onClick, testId }: { play: FilmPlay; active: boolean; onClick: () => void; testId?: string }) {
  const t = play.tags
  const s = play.suggestion
  const dd = downDistance(t)
  const formation = t.formation ?? s?.formation?.name
  const type = t.playType ? PLAYTYPE_LABEL[t.playType] : s?.playType ? PLAYTYPE_LABEL[s.playType.type] : null
  const hash = t.hash ?? s?.hash
  return (
    <li className="border-b border-line">
      <button type="button" onClick={onClick} aria-current={active ? 'true' : undefined} data-testid={testId}
        className={`relative flex min-h-16 w-full items-center gap-3 py-2.5 pr-4 pl-4 text-left transition-colors ${active ? 'bg-primary-soft text-on-primary-soft' : 'hover:bg-surface-2'}`}>
        {active && <span aria-hidden className="absolute inset-y-0 left-0 w-1.5 bg-primary" />}
        <Jersey n={play.index + 1} size="sm" tone={isTagged(t) ? 'primary' : 'quiet'} />
        <span className="min-w-0 flex-1">
          <span className={`block font-jersey text-xl leading-tight ${dd ? '' : 'text-muted'}`}>{dd ?? 'Not tagged'}</span>
          <span className="mt-0.5 flex flex-wrap gap-x-3 text-sm">
            {hash && <span className={t.hash ? '' : 'text-muted'}>{hash} hash</span>}
            {formation && <span className={`flex items-center gap-1 ${t.formation ? 'font-semibold' : 'text-muted'}`}>{!t.formation && <Sparkles className="size-3" aria-label="suggested" />}{formation}</span>}
            {type && <span className={t.playType ? 'font-semibold' : 'text-muted'}>{type}</span>}
            {t.concept && <span>{CONCEPT_LABEL[t.concept]}</span>}
          </span>
        </span>
        <span className="text-right">
          {t.gain !== undefined ? <span className="block font-jersey text-2xl leading-none">{gainLabel(t.gain)}</span> : <span className="block text-sm text-muted">{clock(play.segment.snapTime)}</span>}
          {t.result && <span className="text-xs font-semibold">{RESULT_LABEL[t.result]}</span>}
        </span>
      </button>
    </li>
  )
}

const pctSure = (c: number) => `${Math.round(c * 100)}% confidence`

const DOWNS = [{ id: '1', label: '1st' }, { id: '2', label: '2nd' }, { id: '3', label: '3rd' }, { id: '4', label: '4th' }] as const
const TYPES: PlayKind[] = ['run', 'pass', 'rpo', 'screen', 'kick', 'other']

function TagPanel({ film, play, patch, onAdjust, onSave }: { film: Film; play: FilmPlay; patch: (t: Partial<PlayTags>) => void; onAdjust: () => void; onSave: () => void }) {
  const field = fieldStatus(play, film.calibration)
  const t = play.tags
  const s = play.suggestion
  const playbookQ = useLiveQuery(() => db.plays.toArray(), [])
  const playbook = useMemo(() => playbookQ ?? [], [playbookQ])
  const [formation, setFormation] = useState(t.formation ?? '')
  const formationNames = useMemo(() => [...new Set([...(s?.alternatives ?? []).map((a) => a.name), ...Object.keys(OFFENSE_FORMATIONS), ...playbook.filter((p) => p.side === 'O').map((p) => p.formation)])], [s, playbook])
  const own = (t.yardLine ?? 25) <= 50
  const yardShown = t.yardLine === undefined ? undefined : own ? t.yardLine : 100 - t.yardLine
  const setYard = (n: number | undefined, side: 'own' | 'opp') => patch({ yardLine: n === undefined ? undefined : side === 'own' ? Math.max(1, Math.min(50, n)) : 100 - Math.max(1, Math.min(49, n)) })
  // A concept implies the play type: fill it when the coach hasn't set one, so one tap does both.
  const setConcept = (c: Concept) => patch(t.playType ? { concept: c } : { concept: c, playType: CONCEPT_TYPE[c] })
  const commitFormation = () => { const v = formation.trim(); if (v !== (t.formation ?? '')) patch({ formation: v || undefined }) }

  return (
    <section className="px-4 pb-16 pt-2 md:px-6" aria-label={`Tags for play ${play.index + 1}`} data-testid="tag-panel">
      <div className="flex flex-wrap items-end gap-x-4 gap-y-1 pt-4 pb-2">
        <h2 className="font-display text-4xl">Play {play.index + 1}</h2>
        <span className="pb-1 text-muted">Snap at {clock(play.segment.snapTime)}</span>
        {play.segment.confidence < 0.4 && <span className="pb-1 text-sm font-semibold text-secondary-text">Cut point is uncertain</span>}
      </div>
      {field === 'missing' || field === 'rough' ? (
        <div className="mb-2 flex flex-wrap items-center gap-3 border-l-4 border-secondary-text bg-surface px-4 py-3" data-testid="field-status" data-field={field}>
          <span className="flex-1">{field === 'missing'
            ? 'The field lines couldn’t be read on this play, so formation and hash aren’t suggested. Line it up once and they are.'
            : 'The field lines were hard to read on this play. Check the fit before trusting hash and formation.'}</span>
          <Button variant="line" onClick={onAdjust} data-testid="adjust-field"><Crosshair className="size-5" />{field === 'missing' ? 'Line up the field' : 'Check the field'}</Button>
        </div>
      ) : (
        <p className="mb-2 flex flex-wrap items-center gap-x-2 text-sm text-muted" data-testid="field-status" data-field={field}>
          <Check className="size-4 text-primary-text" aria-hidden />
          {field === 'manual' ? 'Field lined up by you.' : field === 'legacy' ? 'Field from your earlier setup.' : 'Field lined up automatically.'}
          <button type="button" onClick={onAdjust} className="min-h-9 px-1 font-semibold text-primary-text underline" data-testid="adjust-field">Adjust</button>
        </p>
      )}
      {film.analysis?.basic ? (
        <p className="mb-2 border-l-4 border-secondary-text bg-surface px-4 py-2 text-sm" data-testid="basic-note">
          <b>Basic detector.</b> The AI model wasn’t available, so tracking used the built-in detector. Suggestions are rougher than usual; confirm each one.
        </p>
      ) : null}
      {s?.warnings.length ? <p className="mb-2 text-sm text-muted">Tracking note: {s.warnings[0]}.</p> : null}

      <TagRow label="Down">
        <Segmented label="Down" value={(t.down ? String(t.down) : '') as '1'} options={[...DOWNS]} onChange={(d) => patch({ down: Number(d) as 1 | 2 | 3 | 4 })} />
      </TagRow>
      <TagRow label="Distance">
        <Stepper label="Distance" value={t.distance} min={0} max={99} onChange={(v) => patch({ distance: v })} />
        <div className="flex flex-wrap gap-2">
          {[10, 5, 3, 1].map((d) => <Chip key={d} on={t.distance === d} onClick={() => patch({ distance: d })}>{d}</Chip>)}
          <Chip on={t.distance === 0} onClick={() => patch({ distance: 0 })}>Goal</Chip>
        </div>
      </TagRow>
      <TagRow label="Hash" aside={s?.hash && <Suggest value={HASH_LABEL[s.hash]} confirmed={t.hash === s.hash} onAccept={() => patch({ hash: s.hash })} testId="suggest-hash" />}>
        <Segmented label="Hash" value={(t.hash ?? '') as Hash} options={[{ id: 'L', label: 'Left' }, { id: 'M', label: 'Middle' }, { id: 'R', label: 'Right' }]} onChange={(h) => patch({ hash: h })} />
      </TagRow>
      <TagRow label="Field position" aside={s?.yardLine !== undefined && <Suggest value={fieldPosLabel(s.yardLine)!} confirmed={t.yardLine === s.yardLine} onAccept={() => patch({ yardLine: s.yardLine })} testId="suggest-yard" />}>
        <Segmented label="Side of the field" value={own ? 'own' : 'opp'} options={[{ id: 'own', label: 'Own' }, { id: 'opp', label: 'Opp' }]} onChange={(side) => setYard(yardShown ?? 25, side)} />
        <Stepper label="Yard line" value={yardShown} min={1} max={50} onChange={(v) => setYard(v, own ? 'own' : 'opp')} />
        {fieldZone(t.yardLine) && <span className="font-semibold text-muted" data-testid="field-zone">{FIELD_ZONE_LABEL[fieldZone(t.yardLine)!]}</span>}
      </TagRow>
      <TagRow label="Personnel" aside={s?.personnel && (
        <Suggest value={`${s.personnel.code} personnel`} detail={`${pctSure(s.personnel.confidence)}, ${s.personnel.detail}`} confirmed={t.personnel === s.personnel.code}
          onAccept={() => patch({ personnel: s.personnel!.code })} testId="suggest-personnel" />
      )}>
        <Segmented label="Personnel" value={(t.personnel ?? '') as Personnel} options={PERSONNEL.map((k) => ({ id: k, label: k }))} onChange={(k) => patch({ personnel: k })} />
      </TagRow>
      <TagRow label="Formation" aside={s?.formation && (
        <Suggest value={s.formation.name} detail={`${confidenceWord(s.formation.fit)}, ${Math.round(s.formation.fit * 100)}% fit`} confirmed={t.formation === s.formation.name}
          onAccept={() => { setFormation(s.formation!.name); patch({ formation: s.formation!.name }) }} testId="suggest-formation" />
      )}>
        <input list={`formations-${play.id}`} value={formation} onChange={(e) => setFormation(e.target.value)} onBlur={commitFormation}
          onKeyDown={(e) => { if (e.key === 'Enter') (e.target as HTMLInputElement).blur() }} placeholder="Type or pick a formation" aria-label="Formation"
          className="min-h-11 w-full max-w-sm border-0 border-b-2 border-line bg-transparent px-0.5 text-lg outline-none focus:border-primary-ui" />
        <datalist id={`formations-${play.id}`}>{formationNames.map((f) => <option key={f} value={f} />)}</datalist>
      </TagRow>
      <TagRow label="Backfield" aside={s?.backfield && (
        <Suggest value={BACKFIELD_LABEL[s.backfield.set]} detail={pctSure(s.backfield.confidence)} confirmed={t.backfield === s.backfield.set}
          onAccept={() => patch({ backfield: s.backfield!.set })} testId="suggest-backfield" />
      )}>
        <Segmented label="Backfield" value={(t.backfield ?? '') as Backfield} options={BACKFIELDS.map((k) => ({ id: k, label: BACKFIELD_SHORT[k] }))} onChange={(k) => patch({ backfield: k })} />
      </TagRow>
      <TagRow label="Strength" aside={s?.strength && (
        <Suggest value={s.strength.side === 'L' ? 'Left' : 'Right'} detail={pctSure(s.strength.confidence)} confirmed={t.strength === s.strength.side}
          onAccept={() => patch({ strength: s.strength!.side })} testId="suggest-strength" />
      )}>
        <Segmented label="Strength" value={(t.strength ?? '') as Side} options={[{ id: 'L', label: 'Left' }, { id: 'R', label: 'Right' }]} onChange={(k) => patch({ strength: k })} />
      </TagRow>
      <TagRow label="Motion" aside={s?.motion && (
        <Suggest value={`${MOTION_LABEL[s.motion.kind]}${s.motion.to ? ` to the ${s.motion.to === 'L' ? 'left' : 'right'}` : ''}`} detail={`${pctSure(s.motion.confidence)}, ${s.motion.detail}`}
          confirmed={t.motion === s.motion.kind && (s.motion.kind === 'none' || t.motionTo === s.motion.to)}
          onAccept={() => patch({ motion: s.motion!.kind, motionTo: s.motion!.kind === 'none' ? undefined : s.motion!.to })} testId="suggest-motion" />
      )}>
        <Segmented label="Motion" value={(t.motion ?? '') as MotionKind} options={MOTIONS.map((k) => ({ id: k, label: MOTION_LABEL[k] }))}
          onChange={(k) => patch(k === 'none' ? { motion: k, motionTo: undefined } : { motion: k })} />
        {t.motion && t.motion !== 'none' && (
          <Segmented label="Motion heading" value={(t.motionTo ?? '') as Side} options={[{ id: 'L', label: 'To left' }, { id: 'R', label: 'To right' }]} onChange={(k) => patch({ motionTo: k })} />
        )}
      </TagRow>
      <TagRow label="Play type" aside={s?.playType && (
        <Suggest value={PLAYTYPE_LABEL[s.playType.type]} detail={`${Math.round(50 + s.playType.confidence * 50)}% sure`} confirmed={t.playType === s.playType.type}
          onAccept={() => patch({ playType: s.playType!.type })} testId="suggest-type" />
      )}>
        <Segmented label="Play type" value={(t.playType ?? '') as PlayKind} options={TYPES.map((k) => ({ id: k, label: PLAYTYPE_LABEL[k] }))} onChange={(k) => patch({ playType: k })} />
      </TagRow>
      <TagRow label="Concept">
        <div className="flex flex-col gap-1">
          <Segmented label="Run concept" value={(t.concept ?? '') as Concept} options={RUN_CONCEPTS.map((k) => ({ id: k, label: CONCEPT_LABEL[k] }))} onChange={(k) => setConcept(k)} />
          <Segmented label="Pass concept" value={(t.concept ?? '') as Concept} options={PASS_CONCEPTS.map((k) => ({ id: k, label: CONCEPT_LABEL[k] }))} onChange={(k) => setConcept(k)} />
        </div>
      </TagRow>
      <TagRow label="Direction">
        <Segmented label="Direction" value={(t.direction ?? '') as 'L'} options={[{ id: 'L', label: 'Left' }, { id: 'M', label: 'Middle' }, { id: 'R', label: 'Right' }]} onChange={(d) => patch({ direction: d })} />
      </TagRow>
      <TagRow label="Result">
        <Stepper label="Yards gained" value={t.gain} min={-99} max={99} onChange={(v) => patch({ gain: v })} format={(v) => (v > 0 ? `+${v}` : String(v))} />
        <div className="flex flex-wrap gap-2">
          {(Object.keys(RESULT_LABEL) as FilmResult[]).map((r) => <Chip key={r} on={t.result === r} onClick={() => patch({ result: t.result === r ? undefined : r })}>{RESULT_LABEL[r]}</Chip>)}
        </div>
      </TagRow>
      <TagRow label="Playbook play">
        <select value={t.playbookId ?? ''} onChange={(e) => patch({ playbookId: e.target.value || undefined })} aria-label="Link to a playbook play"
          className="min-h-11 w-full max-w-sm cursor-pointer appearance-none border-0 border-b-2 border-line bg-transparent px-0.5 text-lg outline-none">
          <option value="">Not linked</option>
          {playbook.filter((p) => !p.tags.includes('from-film')).map((p) => <option key={p.id} value={p.id}>{p.callNumber ? `${p.callNumber}  ` : ''}{p.name}</option>)}
        </select>
      </TagRow>

      <p className="mt-3 hidden text-sm text-muted pointer-fine:block" data-testid="tag-keys">
        Keys: 1 to 4 set the down, R run, P pass, S screen, O RPO, Z X C direction left, middle, right, N no motion, J and K change plays.
      </p>

      {/* reconstruction */}
      <div className="mt-8 grid gap-6 md:grid-cols-[minmax(0,1fr)_auto] md:items-center">
        <div className="min-w-0">
          <h3 className="font-display text-3xl">Rebuilt play</h3>
          {s?.play ? (
            <>
              {s.concept ? (
                <div className="mt-2" data-testid="concept-read">
                  <p className="flex flex-wrap items-baseline gap-x-3">
                    <span className="font-display text-4xl">{s.concept.name}</span>
                    <span className="text-sm font-semibold text-muted">{readWord(s.concept.confidence)} · {s.concept.why}</span>
                  </p>
                  {!!s.routes?.length && (
                    <ul className="mt-2 flex flex-wrap gap-1.5" aria-label="Routes read" data-testid="route-reads">
                      {s.routes.map((r) => (
                        <li key={r.player} className={`-skew-x-12 border px-2.5 py-1 text-sm ${r.confidence >= 0.35 ? 'border-ink/30 bg-surface' : 'border-dashed border-line text-muted'}`}>
                          <span className="inline-block skew-x-12"><b>{r.player}</b> {r.label}{r.depth !== undefined && r.depth > 0 ? ` ${Math.round(r.depth)}` : ''}{r.confidence < 0.35 ? '?' : ''}</span>
                        </li>
                      ))}
                    </ul>
                  )}
                  <p className="mt-2 max-w-md text-sm text-muted">Routes become one-tap routes in the playbook (tap deeper / shorter to fix depth). A ? means the read was unsure, so the traced path is kept.</p>
                </div>
              ) : (
                <p className="mt-1 max-w-md text-muted">Player spots and paths rebuilt from the film. Save it to the playbook to animate it in 3D, clean up routes and teach from it.</p>
              )}
              <div className="mt-4 flex flex-wrap items-center gap-4">
                <Slab onClick={onSave} data-testid="save-to-playbook"><BookPlus className="size-5" />{play.savedPlayId ? 'Save again' : 'Save to playbook'}</Slab>
                {play.savedPlayId && <span className="text-sm font-semibold text-muted">Saved, tagged from-film</span>}
              </div>
            </>
          ) : (
            <p className="mt-1 max-w-md text-muted">{field === 'missing' ? 'Line up the field and the play gets rebuilt as a diagram you can send to the playbook.' : 'Not enough players were tracked on this play to rebuild it.'}</p>
          )}
        </div>
        {s?.play && (
          <div className="w-full border border-line bg-surface md:w-80" data-testid="recon-diagram">
            <PlayDiagram play={s.play} view="fit" aspect={1.7} labels={false} className="block w-full" title={`Rebuilt play ${play.index + 1}`} />
          </div>
        )}
      </div>
    </section>
  )
}
