import { useLiveQuery } from 'dexie-react-hooks'
import { motion } from 'motion/react'
import { BookPlus, ChevronLeft, ChevronRight, Crosshair, Pause, PenLine, Play as PlayIcon, Sparkles } from 'lucide-react'
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { useNavigate } from 'react-router'
import { db, uid } from '../data/db'
import { OFFENSE_FORMATIONS } from '../playbook/formations'
import { PlayDiagram } from '../playbook/PlayDiagram'
import { Button, Chip, Jersey, Segmented, Slab, spring } from '../ui/kit'
import type { Hash, PlayKind } from './ai/tendencies'
import { toPlaybookPlay } from './analysis'
import {
  HASH_LABEL, PLAYTYPE_LABEL, RESULT_LABEL, clock, confidenceWord, downDistance, fieldPosLabel, gainLabel, isTagged, nextSituation,
  type Film, type FilmPlay, type FilmResult, type PlayTags, type Stroke,
} from './model'
import Telestrator, { type Tool } from './Telestrator'
import { Stepper, Suggest, TagRow, Toast } from './ui'

const isTyping = (el: EventTarget | null) => el instanceof HTMLElement && (el.isContentEditable || ['INPUT', 'TEXTAREA', 'SELECT'].includes(el.tagName))

export default function Review({ film, plays, url, onCalibrate }: { film: Film; plays: FilmPlay[]; url: string; onCalibrate: () => void }) {
  const [idx, setIdx] = useState(0)
  const [playing, setPlaying] = useState(false)
  const [time, setTime] = useState(0)
  const [rate, setRate] = useState<'1' | '0.5'>('1')
  const [draw, setDraw] = useState(false)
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
    // Carry down & distance forward from the previous play the coach tagged.
    if (n === idx + 1 && !plays[n].tags.down) {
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
  }, [idx, plays, patch])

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

  const inPlay = play && time >= play.segment.start - 0.05 && time <= play.segment.end + 0.05
  const seg = play.segment

  return (
    <div className="grid h-full min-h-0 grid-cols-1 overflow-y-auto lg:grid-cols-[minmax(0,1fr)_380px] lg:overflow-hidden" data-testid="review">
      {/* video + tags */}
      <div className="min-w-0 lg:overflow-y-auto">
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
              <span className="bg-primary px-3 py-1 font-jersey text-xl text-on-primary">Play {play.index + 1}</span>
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
        </div>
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

        {/* play list: under the video on iPad */}
        <div className="max-h-80 overflow-y-auto border-b border-line bg-surface lg:hidden" aria-label="Plays">
          <PlayList plays={plays} idx={idx} select={select} compact />
        </div>

        <TagPanel key={play.id} film={film} play={play} patch={(t) => patch(play, t)} onCalibrate={onCalibrate} onSave={saveToPlaybook} />
      </div>

      {/* play list: beside the video on laptop */}
      <aside className="hidden overflow-y-auto border-l border-line bg-surface lg:block" aria-label="Plays" data-testid="play-list">
        <PlayList plays={plays} idx={idx} select={select} />
      </aside>
      <Toast toast={toast} onDone={() => setToast(null)} />
    </div>
  )
}

function PlayList({ plays, idx, select, compact }: { plays: FilmPlay[]; idx: number; select: (i: number) => void; compact?: boolean }) {
  return (
    <>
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

const DOWNS = [{ id: '1', label: '1st' }, { id: '2', label: '2nd' }, { id: '3', label: '3rd' }, { id: '4', label: '4th' }] as const
const TYPES: PlayKind[] = ['run', 'pass', 'rpo', 'screen', 'kick', 'other']

function TagPanel({ film, play, patch, onCalibrate, onSave }: { film: Film; play: FilmPlay; patch: (t: Partial<PlayTags>) => void; onCalibrate: () => void; onSave: () => void }) {
  const t = play.tags
  const s = play.suggestion
  const playbookQ = useLiveQuery(() => db.plays.toArray(), [])
  const playbook = useMemo(() => playbookQ ?? [], [playbookQ])
  const [formation, setFormation] = useState(t.formation ?? '')
  const formationNames = useMemo(() => [...new Set([...(s?.alternatives ?? []).map((a) => a.name), ...Object.keys(OFFENSE_FORMATIONS), ...playbook.filter((p) => p.side === 'O').map((p) => p.formation)])], [s, playbook])
  const own = (t.yardLine ?? 25) <= 50
  const yardShown = t.yardLine === undefined ? undefined : own ? t.yardLine : 100 - t.yardLine
  const setYard = (n: number | undefined, side: 'own' | 'opp') => patch({ yardLine: n === undefined ? undefined : side === 'own' ? Math.max(1, Math.min(50, n)) : 100 - Math.max(1, Math.min(49, n)) })
  const commitFormation = () => { const v = formation.trim(); if (v !== (t.formation ?? '')) patch({ formation: v || undefined }) }

  return (
    <section className="px-4 pb-16 pt-2 md:px-6" aria-label={`Tags for play ${play.index + 1}`} data-testid="tag-panel">
      <div className="flex flex-wrap items-end gap-x-4 gap-y-1 pt-4 pb-2">
        <h2 className="font-display text-4xl">Play {play.index + 1}</h2>
        <span className="pb-1 text-muted">Snap at {clock(play.segment.snapTime)}</span>
        {play.segment.confidence < 0.4 && <span className="pb-1 text-sm font-semibold text-secondary-text">Cut point is uncertain</span>}
      </div>
      {!film.calibration ? (
        <div className="mb-2 flex flex-wrap items-center gap-3 border-l-4 border-primary bg-surface px-4 py-3">
          <span className="flex-1">Set up the field to get suggested formation, hash and field position for every play.</span>
          <Button variant="line" onClick={onCalibrate}><Crosshair className="size-5" />Set up field</Button>
        </div>
      ) : film.analysis?.basic ? (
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
      <TagRow label="Play type" aside={s?.playType && (
        <Suggest value={PLAYTYPE_LABEL[s.playType.type]} detail={`${Math.round(50 + s.playType.confidence * 50)}% sure`} confirmed={t.playType === s.playType.type}
          onAccept={() => patch({ playType: s.playType!.type })} testId="suggest-type" />
      )}>
        <Segmented label="Play type" value={(t.playType ?? '') as PlayKind} options={TYPES.map((k) => ({ id: k, label: PLAYTYPE_LABEL[k] }))} onChange={(k) => patch({ playType: k })} />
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

      {/* reconstruction */}
      <div className="mt-8 grid gap-6 md:grid-cols-[minmax(0,1fr)_auto] md:items-center">
        <div className="min-w-0">
          <h3 className="font-display text-3xl">What the tracking saw</h3>
          {s?.play ? (
            <>
              <p className="mt-1 max-w-md text-muted">Player spots and paths rebuilt from the film. Save it to the playbook to animate it in 3D, clean up routes and teach from it.</p>
              <div className="mt-4 flex flex-wrap items-center gap-4">
                <Slab onClick={onSave} data-testid="save-to-playbook"><BookPlus className="size-5" />{play.savedPlayId ? 'Save again' : 'Save to playbook'}</Slab>
                {play.savedPlayId && <span className="text-sm font-semibold text-muted">Saved, tagged from-film</span>}
              </div>
            </>
          ) : (
            <p className="mt-1 max-w-md text-muted">{film.calibration ? 'Not enough players were tracked on this play to rebuild it.' : 'Set up the field and the play gets rebuilt as a diagram you can send to the playbook.'}</p>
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
