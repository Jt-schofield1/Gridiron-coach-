import { useLiveQuery } from 'dexie-react-hooks'
import { AnimatePresence, motion } from 'motion/react'
import { ArrowLeft, BarChart3, Check, Cpu, Crosshair, FileWarning, RotateCcw, Trash2 } from 'lucide-react'
import { useEffect, useMemo, useState } from 'react'
import { db } from '../data/db'
import { Button, FieldProgress, Slab, spring } from '../ui/kit'
import { megabytes, TIERS } from './ai/models'
import Calibrate from './Calibrate'
import DetectorPicker from './DetectorPicker'
import type { Go } from './FilmRoom'
import { TYPE_LABEL, clock, filmTitle, shortDate, type Film } from './model'
import Review from './Review'
import { useRunner, type Stage } from './runner'
import { loadVideo, removeVideo } from './storage'
import { Sheet } from './ui'

/** Loads the stored video into an object URL. Handles need a tap to re-grant access after a reload. */
function useVideoUrl(film: Film) {
  const [state, setState] = useState<{ url?: string; error?: string; needsTap?: boolean }>({})
  const [attempt, setAttempt] = useState(0)
  useEffect(() => {
    let url: string | undefined
    let cancelled = false
    loadVideo(film.id, film.media, attempt > 0).then((r) => {
      if (cancelled) return
      if (r.ok) {
        url = URL.createObjectURL(r.file)
        setState({ url })
      } else setState({ error: r.message, needsTap: r.reason === 'permission' })
    })
    return () => {
      cancelled = true
      if (url) URL.revokeObjectURL(url)
    }
  }, [film.id, film.media, attempt])
  return { ...state, retry: () => setAttempt((a) => a + 1) }
}

/** Opened from the scouting report: start on a play, and optionally show only the plays behind a tell. */
export interface FilmFocus { play: string | null; only: string[] | null; label: string | null }

export default function FilmView({ film, calibrating, go, focus }: { film: Film; calibrating: boolean; go: Go; focus?: FilmFocus }) {
  const allPlays = useLiveQuery(() => db.filmPlays.where('[filmId+index]').between([film.id, -Infinity], [film.id, Infinity]).toArray(), [film.id])
  const only = focus?.only?.length ? focus.only : null
  const shown = useMemo(() => (allPlays && only ? allPlays.filter((p) => only.includes(p.id)) : allPlays), [allPlays, only])
  const plays = shown && shown.length ? shown : allPlays
  const runner = useRunner()
  const running = runner.filmId === film.id && runner.stage !== null
  const failed = runner.filmId === film.id && runner.error
  const video = useVideoUrl(film)
  const [confirmDelete, setConfirmDelete] = useState(false)
  const [pickDetector, setPickDetector] = useState(false)

  const del = async () => {
    await db.transaction('rw', db.films, db.filmPlays, db.filmBlobs, async () => {
      await db.filmPlays.where('filmId').equals(film.id).delete()
      await db.films.delete(film.id)
    })
    await removeVideo(film.id, film.media)
    go({})
  }

  if (calibrating && video.url) {
    return <Calibrate film={film} url={video.url} snapTimes={(allPlays ?? []).map((p) => p.segment.snapTime)} onDone={() => go({ film: film.id })} />
  }

  return (
    <div className="flex h-full min-h-0 flex-col">
      <header className="flex flex-wrap items-center gap-x-4 gap-y-2 border-b border-line bg-surface px-4 py-3 md:px-6">
        <Button variant="ghost" onClick={() => go({})} aria-label="Back to film room" className="-ml-2 px-2"><ArrowLeft className="size-5" /></Button>
        <div className="mr-auto min-w-0">
          <h1 className="truncate font-display text-4xl" data-testid="film-title">{filmTitle(film)}</h1>
          <p className="flex flex-wrap gap-x-4 text-sm text-muted">
            <span className="font-semibold text-ink">{TYPE_LABEL[film.type]}</span>
            <span>{shortDate(film.date)}</span>
            {film.duration ? <span>{clock(film.duration)} long</span> : null}
            {film.analysis && <span>{film.analysis.plays} plays found</span>}
          </p>
        </div>
        {film.opponent.trim() && film.type !== 'practice' && plays && plays.length > 0 && (
          <Button variant="ghost" onClick={() => go({ view: 'tendencies', opp: film.opponent.trim() })}><BarChart3 className="size-5" />Tendencies</Button>
        )}
        {plays && plays.length > 0 && !running && (
          <>
            <Button variant="ghost" onClick={() => go({ film: film.id, view: 'calibrate' })} disabled={!video.url}><Crosshair className="size-5" />{film.calibration ? 'Field setup' : 'Set up field'}</Button>
            <Button variant="ghost" onClick={() => setPickDetector(true)} data-testid="detector-settings"><Cpu className="size-5" />Detector</Button>
            <Button variant="ghost" onClick={() => void runner.run(film)} disabled={!!runner.stage}><RotateCcw className="size-5" />Run again</Button>
          </>
        )}
        <Button variant="ghost" aria-label="Delete film" onClick={() => setConfirmDelete(true)} className="px-3"><Trash2 className="size-5" /></Button>
      </header>

      {video.error && (
        <div className="flex flex-wrap items-center gap-3 border-l-4 border-secondary-text bg-surface px-5 py-3" role="alert">
          <FileWarning className="text-secondary-text" />
          <span className="flex-1">{video.error}</span>
          {video.needsTap && <Button variant="line" onClick={video.retry}>Allow access</Button>}
        </div>
      )}

      <div className="min-h-0 flex-1">
        {running ? (
          <Breakdown film={film} />
        ) : plays === undefined ? null : plays.length === 0 ? (
          <Start film={film} error={failed ? runner.error : null} canCalibrate={!!video.url} onCalibrate={() => go({ film: film.id, view: 'calibrate' })} onRun={() => void runner.run(film)} />
        ) : video.url ? (
          <Review key={only ? only.join(',') : 'all'} film={film} plays={plays} url={video.url} onCalibrate={() => go({ film: film.id, view: 'calibrate' })} startAt={focus?.play}
            filter={only && plays !== allPlays ? { label: focus?.label ?? 'scouting report', total: allPlays!.length, clear: () => go({ film: film.id, play: focus?.play ?? null }) } : undefined} />
        ) : null}
      </div>

      <AnimatePresence>
        {pickDetector && (
          <Sheet title="Player detector" onClose={() => setPickDetector(false)} footer={
            <><Button onClick={() => setPickDetector(false)}>Done</Button><Button variant="line" onClick={() => { setPickDetector(false); void runner.run(film) }} disabled={!!runner.stage}><RotateCcw className="size-5" />Run again</Button></>
          }>
            <p className="mb-4 text-muted">Bigger models find more players in wide shots but take longer. The choice applies to the next breakdown.</p>
            <DetectorPicker />
          </Sheet>
        )}
      </AnimatePresence>
      <AnimatePresence>
        {confirmDelete && (
          <Sheet title="Delete this film?" onClose={() => setConfirmDelete(false)} footer={
            <><Button onClick={() => setConfirmDelete(false)}>Keep it</Button><Button variant="line" onClick={del}><Trash2 className="size-5" />Delete film and tags</Button></>
          }>
            <p className="text-muted">Removes {filmTitle(film)}, its {allPlays?.length ?? 0} plays and every tag and drawing. {film.media.kind === 'handle' ? 'The video file on your computer is not touched.' : 'The copy stored in this browser is deleted.'} Plays already saved to the playbook stay there.</p>
          </Sheet>
        )}
      </AnimatePresence>
    </div>
  )
}

function Start({ film, error, canCalibrate, onCalibrate, onRun }: { film: Film; error: string | null; canCalibrate: boolean; onCalibrate: () => void; onRun: () => void }) {
  const calibrated = !!film.calibration
  return (
    <div className="mx-auto max-w-4xl px-5 py-8 md:px-10 md:py-12">
      <div className="cut border-t-4 border-primary bg-surface px-6 py-8 md:px-10" data-testid="breakdown-start">
        <h2 className="font-display text-5xl md:text-6xl">Break down this film</h2>
        <p className="mt-2 max-w-xl text-muted">Gridiron finds every snap, cuts the film into plays and tracks the players. Formation, hash and run or pass come back as suggestions for you to confirm. It all runs on this device.</p>
        <ol className="mt-8">
          <StepRow n={1} done={calibrated} title="Set up the field" testId="step-calibrate"
            body={calibrated ? 'Field map saved. You can redo it any time.' : 'Tap four spots where yard lines cross the hashes. Takes 20 seconds and powers the formation and hash suggestions.'}
            action={<Button variant={calibrated ? 'ghost' : 'line'} onClick={onCalibrate} disabled={!canCalibrate} data-testid="calibrate">{calibrated ? 'Redo' : 'Set up field'}</Button>} />
          <StepRow n={2} done={false} title="Find the plays" testId="step-run"
            body={calibrated ? 'Ready. A full game takes a few minutes; you can keep working elsewhere in the app.' : 'You can run it now and set up the field afterwards; suggestions fill in then.'}
            action={<Slab onClick={onRun} data-testid="break-down">Break down film</Slab>} />
          <StepRow n={3} done={false} title="Review and tag" body="Step through each play with J and K, confirm the suggestions, add down, distance and result." />
        </ol>
        <section className="mt-4 border-t border-line pt-5" aria-labelledby="detector-heading">
          <h3 id="detector-heading" className="mb-2 font-display text-3xl">Player detector</h3>
          <DetectorPicker />
        </section>
        {error && <p className="mt-6 border-l-4 border-secondary-text pl-3 font-semibold text-secondary-text" role="alert">Breakdown stopped: {error}</p>}
      </div>
    </div>
  )
}

function StepRow({ n, title, body, done, action, testId }: { n: number; title: string; body: string; done: boolean; action?: React.ReactNode; testId?: string }) {
  return (
    <li className="flex flex-wrap items-center gap-x-5 gap-y-3 border-b border-line py-5 last:border-b-0" data-testid={testId}>
      <span className={`cut-sm grid h-12 w-13 shrink-0 place-items-center font-jersey text-2xl ${done ? 'bg-primary text-on-primary' : 'bg-surface-2 text-ink'}`}>{done ? <Check className="size-6" /> : n}</span>
      <div className="min-w-48 flex-1">
        <h3 className="font-display text-3xl">{title}</h3>
        <p className="text-muted">{body}</p>
      </div>
      {action}
    </li>
  )
}

const STAGES: { id: Stage; label: string }[] = [
  { id: 'loading', label: 'Opening the video' },
  { id: 'model', label: 'Loading the player detector' },
  { id: 'motion', label: 'Finding the snaps' },
  { id: 'detect', label: 'Tracking players' },
  { id: 'saving', label: 'Cutting plays' },
]

/** Scoreboard-style progress: a broadcast bar, the drive down the field, and the stage list. */
function Breakdown({ film }: { film: Film }) {
  const { stage, progress, detector, basicReason, tier, modelName, tierNote, download, startedAt, cancel } = useRunner()
  const [now, setNow] = useState(Date.now())
  useEffect(() => {
    const t = setInterval(() => setNow(Date.now()), 500)
    return () => clearInterval(t)
  }, [])
  const idx = STAGES.findIndex((s) => s.id === stage)
  const pct = Math.round(progress * 100)
  return (
    <div className="mx-auto max-w-4xl px-5 py-8 md:px-10 md:py-12" data-testid="breakdown-progress">
      <div className="cut border-t-4 border-primary bg-surface">
        <div className="flex items-stretch">
          <div className="relative -ml-px bg-primary py-4 pr-12 pl-6 text-on-primary [clip-path:polygon(0_0,100%_0,calc(100%-28px)_100%,0_100%)]">
            <p className="font-semibold">Breaking down</p>
            <p className="font-display text-4xl">{filmTitle(film)}</p>
          </div>
          <div className="ml-auto flex items-center gap-8 px-6">
            <div className="text-right"><div className="font-jersey text-4xl leading-none" aria-live="polite">{pct}%</div><div className="text-sm font-semibold text-muted">done</div></div>
            <div className="text-right"><div className="font-jersey text-4xl leading-none">{clock((now - startedAt) / 1000)}</div><div className="text-sm font-semibold text-muted">elapsed</div></div>
          </div>
        </div>
        <FieldProgress step={Math.round(progress * 99)} total={100} endzone="Plays" />
        <ol className="px-6 py-4">
          {STAGES.map((s, i) => (
            <li key={s.id} className={`flex min-h-11 items-center gap-3 font-semibold ${i < idx ? 'text-muted' : i === idx ? 'text-ink' : 'text-muted/60'}`}>
              <span className="grid size-6 place-items-center">
                {i < idx ? <Check className="size-5 text-primary-text" /> : i === idx ? <motion.span className="block size-3 -skew-x-12 bg-primary" animate={{ opacity: [1, 0.3, 1] }} transition={{ repeat: Infinity, duration: 1.1 }} /> : <span className="block size-2 bg-line" />}
              </span>
              {s.label}
            </li>
          ))}
        </ol>
        {detector === 'model' && tier && (
          <div className="mx-6 mb-4 flex flex-col gap-2" data-testid="model-status">
            <p className="text-sm font-semibold text-muted">Detector: <span className="text-ink">{TIERS[tier].label}</span> ({modelName ?? TIERS[tier].model})</p>
            {stage === 'model' && download && download.loaded < download.total && (
              <div data-testid="model-download">
                <p className="text-sm text-muted" aria-live="polite">Downloading {megabytes(download.loaded)} of {megabytes(download.total)} MB. Only the first time; after that it works offline.</p>
                <div className="mt-1 h-2 bg-surface-2" role="progressbar" aria-label="Model download" aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.round((100 * download.loaded) / download.total)}>
                  <div className="h-full bg-primary transition-[width]" style={{ width: `${(100 * download.loaded) / download.total}%` }} />
                </div>
              </div>
            )}
            {tierNote && <p className="border-l-4 border-secondary-text bg-surface-2 px-4 py-2 text-sm">{tierNote}</p>}
          </div>
        )}
        <AnimatePresence>
          {detector === 'basic' && (
            <motion.div initial={{ height: 0, opacity: 0 }} animate={{ height: 'auto', opacity: 1 }} transition={spring} className="overflow-hidden" data-testid="basic-detector">
              <div className="mx-6 mb-5 border-l-4 border-secondary-text bg-surface-2 px-4 py-3">
                <p className="font-semibold">Using the basic detector</p>
                <p className="text-sm text-muted">{basicReason} Gridiron switched to its built-in detector: snaps and plays are still found, but player tracking is rougher, so expect more suggestions you'll need to correct.</p>
              </div>
            </motion.div>
          )}
        </AnimatePresence>
        <div className="flex justify-end border-t border-line px-6 py-3">
          <Button variant="ghost" onClick={cancel}>Stop</Button>
        </div>
      </div>
    </div>
  )
}
