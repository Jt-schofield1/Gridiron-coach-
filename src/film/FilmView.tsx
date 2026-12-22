import { useLiveQuery } from 'dexie-react-hooks'
import { AnimatePresence, motion } from 'motion/react'
import { AlertTriangle, ArrowLeft, BarChart3, Check, Cpu, FileWarning, Info, Layers, Pencil, RotateCcw, Trash2, Upload } from 'lucide-react'
import { useEffect, useMemo, useState } from 'react'
import { db } from '../data/db'
import { Button, FieldProgress, Slab, spring } from '../ui/kit'
import { megabytes, TIERS } from './ai/models'
import DetectorPicker from './DetectorPicker'
import FieldAdjust from './FieldAdjust'
import type { Go } from './FilmRoom'
import { FilmDetailsSheet } from './Library'
import { TYPE_LABEL, clock, filmTitle, shortDate, type Film } from './model'
import Review from './Review'
import { useRunner, type Stage } from './runner'
import { canPickHandles, loadVideo, pickVideoHandles, removeVideo, storeVideo, VIDEO_ACCEPT } from './storage'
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

export default function FilmView({ film, adjust, go, focus }: { film: Film; adjust: string | null; go: Go; focus?: FilmFocus }) {
  const allPlays = useLiveQuery(() => db.filmPlays.where('[filmId+index]').between([film.id, -Infinity], [film.id, Infinity]).toArray(), [film.id])
  const only = focus?.only?.length ? focus.only : null
  const shown = useMemo(() => (allPlays && only ? allPlays.filter((p) => only.includes(p.id)) : allPlays), [allPlays, only])
  const plays = shown && shown.length ? shown : allPlays
  const runner = useRunner()
  const running = runner.filmId === film.id && runner.stage !== null
  const queued = !running && film.job?.state !== 'failed' && !!film.job
  const video = useVideoUrl(film)
  const [confirmDelete, setConfirmDelete] = useState(false)
  const [pickDetector, setPickDetector] = useState(false)
  const [editing, setEditing] = useState(false)

  const del = async () => {
    useRunner.getState().cancel(film.id)
    await db.transaction('rw', db.films, db.filmPlays, db.filmBlobs, async () => {
      await db.filmPlays.where('filmId').equals(film.id).delete()
      await db.films.delete(film.id)
    })
    await removeVideo(film.id, film.media)
    go({})
  }

  if (adjust !== null && video.url && allPlays?.length) {
    const target = allPlays.find((p) => p.id === adjust) ?? allPlays[0]
    return <FieldAdjust key={target.id} film={film} play={target} plays={allPlays} url={video.url} onDone={() => go({ film: film.id, play: target.id })} />
  }

  const busy = running || queued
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
            {film.analysis?.fieldFound !== undefined && film.analysis.plays > 0 && <span data-testid="field-found">field found on {film.analysis.fieldFound === film.analysis.plays ? 'every play' : `${film.analysis.fieldFound} of ${film.analysis.plays}`}</span>}
          </p>
        </div>
        <Button variant="ghost" onClick={() => setEditing(true)} data-testid="edit-details"><Pencil className="size-5" />Details</Button>
        {plays && plays.length > 0 && !busy && (
          <Button variant="ghost" onClick={() => go({ view: 'theirbook', film: film.id })} data-testid="open-theirbook"><Layers className="size-5" />{film.type === 'practice' ? 'Playbook from film' : 'Their playbook'}</Button>
        )}
        {film.opponent.trim() && film.type !== 'practice' && plays && plays.length > 0 && (
          <Button variant="ghost" onClick={() => go({ view: 'tendencies', opp: film.opponent.trim() })}><BarChart3 className="size-5" />Tendencies</Button>
        )}
        {plays && plays.length > 0 && !busy && (
          <>
            <Button variant="ghost" onClick={() => setPickDetector(true)} data-testid="detector-settings"><Cpu className="size-5" />Detector</Button>
            <Button variant="ghost" onClick={() => void runner.run(film)}><RotateCcw className="size-5" />Run again</Button>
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
      {!!film.notes?.length && !busy && (plays?.length ?? 0) > 0 && (
        <div className="flex items-start gap-3 border-b border-line bg-surface px-5 py-2.5 text-sm" data-testid="film-notes">
          <Info className="mt-0.5 size-4 shrink-0 text-muted" />
          <span className="text-muted">{film.notes.join(' ')}</span>
        </div>
      )}

      <div className="min-h-0 flex-1">
        {running ? (
          <Breakdown film={film} />
        ) : queued ? (
          <Waiting film={film} />
        ) : film.job?.state === 'failed' ? (
          <Failed film={film} onDelete={() => setConfirmDelete(true)} />
        ) : plays === undefined ? null : plays.length === 0 ? (
          <Start film={film} onRun={() => void runner.run(film)} />
        ) : video.url ? (
          <Review key={only ? only.join(',') : 'all'} film={film} plays={plays} url={video.url} onAdjust={(id) => go({ film: film.id, view: 'field', play: id })} startAt={focus?.play}
            filter={only && plays !== allPlays ? { label: focus?.label ?? 'scouting report', total: allPlays!.length, clear: () => go({ film: film.id, play: focus?.play ?? null }) } : undefined} />
        ) : null}
      </div>

      <AnimatePresence>
        {pickDetector && (
          <Sheet title="Player detector" onClose={() => setPickDetector(false)} footer={
            <><Button onClick={() => setPickDetector(false)}>Done</Button><Button variant="line" onClick={() => { setPickDetector(false); void runner.run(film) }} disabled={busy}><RotateCcw className="size-5" />Run again</Button></>
          }>
            <p className="mb-4 text-muted">Bigger models find more players in wide shots but take longer. The choice applies to the next breakdown.</p>
            <DetectorPicker />
          </Sheet>
        )}
      </AnimatePresence>
      <AnimatePresence>{editing && <FilmDetailsSheet film={film} onClose={() => setEditing(false)} />}</AnimatePresence>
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

/** Not broken down (an older film, or one the coach stopped). One button. */
function Start({ film, onRun }: { film: Film; onRun: () => void }) {
  return (
    <div className="mx-auto max-w-4xl px-5 py-8 md:px-10 md:py-12">
      <div className="cut border-t-4 border-primary bg-surface px-6 py-8 md:px-10" data-testid="breakdown-start">
        <h2 className="font-display text-5xl md:text-6xl">Break down this film</h2>
        <p className="mt-2 max-w-xl text-muted">Gridiron lines up the field on its own, finds every snap, cuts the film into plays and tracks the players. Formation, hash and run or pass come back as suggestions to confirm. It all runs on this device; you can keep working while it does.</p>
        <div className="mt-6"><Slab onClick={onRun} data-testid="break-down">Break down film</Slab></div>
        {film.calibration && <p className="mt-4 text-sm text-muted">Your earlier field setup is kept and used wherever the lines can’t be read.</p>}
        <details className="mt-8 border-t border-line pt-4">
          <summary className="min-h-11 cursor-pointer py-2 font-semibold">Player detector</summary>
          <div className="pt-2"><DetectorPicker /></div>
        </details>
      </div>
    </div>
  )
}

function Waiting({ film }: { film: Film }) {
  const { queue, filmId, cancel } = useRunner()
  const ahead = Math.max(0, queue.indexOf(film.id)) + (filmId ? 1 : 0)
  return (
    <div className="mx-auto max-w-4xl px-5 py-8 md:px-10 md:py-12">
      <div className="cut border-t-4 border-primary bg-surface px-6 py-8 md:px-10" data-testid="breakdown-waiting">
        <h2 className="font-display text-5xl">Waiting its turn</h2>
        <p className="mt-2 max-w-xl text-muted">{ahead > 0 ? `${ahead} ${ahead === 1 ? 'film is' : 'films are'} being broken down first.` : 'Starting now.'} Films are done one at a time so this device stays quick. You can leave this page.</p>
        <div className="mt-6"><Button variant="ghost" onClick={() => cancel(film.id)}>Don’t break it down</Button></div>
      </div>
    </div>
  )
}

/** A failed breakdown: what happened, and the one thing to do about it. */
function Failed({ film, onDelete }: { film: Film; onDelete: () => void }) {
  const job = film.job!
  const [busy, setBusy] = useState(false)
  const replace = async () => {
    // Pick the same game again (re-exported): the film keeps its tags and gets the new file.
    const pick = async (): Promise<{ file: File; handle?: FileSystemFileHandle } | null> => {
      if (canPickHandles()) {
        const hs = await pickVideoHandles()
        if (hs?.length) return { handle: hs[0], file: await hs[0].getFile() }
        if (hs !== null) return null
      }
      return new Promise((resolve) => {
        const el = document.createElement('input')
        el.type = 'file'
        el.accept = VIDEO_ACCEPT
        el.onchange = () => resolve(el.files?.[0] ? { file: el.files[0] } : null)
        el.click()
      })
    }
    const got = await pick()
    if (!got) return
    setBusy(true)
    try {
      await removeVideo(film.id, film.media)
      const media = await storeVideo(film.id, got.file, got.handle)
      await db.films.update(film.id, { media })
      await useRunner.getState().run({ ...film, media })
    } finally {
      setBusy(false)
    }
  }
  return (
    <div className="mx-auto max-w-4xl px-5 py-8 md:px-10 md:py-12">
      <div className="cut border-t-4 border-secondary bg-surface px-6 py-8 md:px-10" data-testid="breakdown-failed" role="alert">
        <div className="flex items-start gap-4">
          <AlertTriangle className="mt-2 size-7 shrink-0 text-secondary-text" />
          <div>
            <h2 className="font-display text-4xl">This film needs a hand</h2>
            <p className="mt-2 font-semibold">{job.error}</p>
            <p className="mt-1 text-muted">{job.hint}</p>
          </div>
        </div>
        <div className="mt-6 flex flex-wrap items-center gap-3">
          {job.fix === 'replace'
            ? <Slab onClick={replace} disabled={busy} data-testid="replace-video"><Upload className="size-5" />{busy ? 'Adding…' : 'Add the video again'}</Slab>
            : <Slab onClick={() => void useRunner.getState().run(film)} data-testid="retry-breakdown"><RotateCcw className="size-5" />Try again</Slab>}
          {job.fix === 'replace' && <Button variant="ghost" onClick={() => void useRunner.getState().run(film)}><RotateCcw className="size-5" />Try again anyway</Button>}
          <Button variant="ghost" onClick={onDelete}><Trash2 className="size-5" />Delete film</Button>
        </div>
      </div>
    </div>
  )
}

const STAGES: { id: Stage; label: string }[] = [
  { id: 'loading', label: 'Opening the video' },
  { id: 'model', label: 'Loading the player detector' },
  { id: 'motion', label: 'Finding the snaps' },
  { id: 'detect', label: 'Lining up the field and tracking players' },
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
  const elapsed = (now - startedAt) / 1000
  // Rough time left once tracking has run long enough to measure.
  const left = progress > 0.4 && elapsed > 20 ? (elapsed / progress) * (1 - progress) : null
  return (
    <div className="mx-auto max-w-4xl px-5 py-8 md:px-10 md:py-12" data-testid="breakdown-progress">
      <div className="cut border-t-4 border-primary bg-surface">
        <div className="flex flex-wrap items-stretch">
          <div className="relative -ml-px bg-primary py-4 pr-12 pl-6 text-on-primary [clip-path:polygon(0_0,100%_0,calc(100%-28px)_100%,0_100%)]">
            <p className="font-semibold">Breaking down</p>
            <p className="font-display text-4xl">{filmTitle(film)}</p>
          </div>
          <div className="ml-auto flex items-center gap-8 px-6 py-2">
            <div className="text-right"><div className="font-jersey text-4xl leading-none" aria-live="polite">{pct}%</div><div className="text-sm font-semibold text-muted">done</div></div>
            <div className="text-right"><div className="font-jersey text-4xl leading-none">{clock(left ?? elapsed)}</div><div className="text-sm font-semibold text-muted">{left !== null ? 'about left' : 'elapsed'}</div></div>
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
        <div className="flex flex-wrap items-center justify-between gap-3 border-t border-line px-6 py-3">
          <p className="text-sm text-muted">Keeps going while you use the rest of the app. Keep this tab open.</p>
          <Button variant="ghost" onClick={() => cancel()}>Stop</Button>
        </div>
      </div>
    </div>
  )
}
