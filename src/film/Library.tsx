import { useLiveQuery } from 'dexie-react-hooks'
import { AnimatePresence, motion } from 'motion/react'
import { AlertTriangle, BarChart3, ChevronRight, Film as FilmIcon, Pencil, Plus, Upload, X } from 'lucide-react'
import { useCallback, useMemo, useRef, useState, type DragEvent } from 'react'
import { useApp } from '../app/store'
import { db } from '../data/db'
import type { Level } from '../data/types'
import { defaultLevel } from '../data/level'
import { Button, Field, HashRule, Segmented, Slab, inputCls, spring } from '../ui/kit'
import type { Go } from './FilmRoom'
import { importFiles, useImports, type Picked } from './importer'
import { jobLabel } from './jobs'
import { TYPE_LABEL, filmTitle, isTagged, type Film, type FilmType } from './model'
import { useRunner } from './runner'
import { bytes, canPickHandles, fromDrop, pickVideoHandles, VIDEO_ACCEPT } from './storage'
import { Sheet } from './ui'

export const LEVEL_LABEL: Record<Level, string> = { middle: 'Middle school', freshman: 'Freshman', jv: 'JV', varsity: 'Varsity' }

/** Pick videos (native picker with handles on Chrome/Edge, else the file input) and import them. */
export function useAddFilm() {
  const team = useApp((s) => s.team)
  const input = useRef<HTMLInputElement>(null)
  const level = defaultLevel(team?.levels.length ? team.levels : (['varsity'] as Level[]))
  const add = useCallback(async (picked: Picked[]) => {
    if (picked.length) await importFiles(picked, level)
  }, [level])
  const pick = useCallback(async () => {
    if (canPickHandles()) {
      const hs = await pickVideoHandles()
      if (hs === null) return input.current?.click()
      if (!hs.length) return
      await add(await Promise.all(hs.map(async (handle) => ({ handle, file: await handle.getFile() }))))
    } else input.current?.click()
  }, [add])
  const inputEl = (
    <input ref={input} type="file" accept={VIDEO_ACCEPT} multiple hidden data-testid="film-input"
      onChange={(e) => { const fs = [...(e.target.files ?? [])]; e.target.value = ''; void add(fs.map((file) => ({ file }))) }} />
  )
  return { pick, add, inputEl }
}

export default function Library({ go }: { go: Go }) {
  const films = useLiveQuery(() => db.films.orderBy('date').reverse().toArray(), [])
  const counts = useLiveQuery(async () => {
    const all = await db.filmPlays.toArray()
    const m = new Map<string, { plays: number; tagged: number }>()
    for (const p of all) {
      const c = m.get(p.filmId) ?? { plays: 0, tagged: 0 }
      c.plays++
      if (isTagged(p.tags)) c.tagged++
      m.set(p.filmId, c)
    }
    return m
  }, [])
  const [filter, setFilter] = useState<'all' | FilmType>('all')
  const [dragging, setDragging] = useState(false)
  const [editing, setEditing] = useState<Film | null>(null)
  const { pick, add, inputEl } = useAddFilm()

  const list = useMemo(() => (films ?? []).filter((f) => filter === 'all' || f.type === filter), [films, filter])
  const opponents = useMemo(() => [...new Set((films ?? []).filter((f) => f.type !== 'practice' && f.opponent.trim()).map((f) => f.opponent.trim()))], [films])

  const onDrop = async (e: DragEvent) => {
    e.preventDefault()
    setDragging(false)
    const got = await fromDrop(e.dataTransfer)
    if (got.length) await add(got)
  }

  return (
    <div className="relative min-h-full" onDragOver={(e) => { if ([...e.dataTransfer.types].includes('Files')) { e.preventDefault(); setDragging(true) } }}
      onDragLeave={(e) => { if (e.currentTarget === e.target) setDragging(false) }} onDrop={onDrop}>
      {inputEl}

      <div className="mx-auto max-w-6xl px-5 pb-24 pt-6 md:px-10 md:pt-10">
        <div className="flex flex-wrap items-end gap-x-6 gap-y-4">
          <div className="mr-auto">
            <h1 className="font-display text-6xl md:text-7xl">Film room</h1>
            <p className="mt-2 flex items-baseline gap-2 text-muted">
              <span className="font-jersey text-2xl text-ink">{films?.length ?? 0}</span>
              <span className="font-semibold">{films?.length === 1 ? 'film' : 'films'}</span>
              <span>stored on this device only</span>
            </p>
          </div>
          <div className="flex items-center gap-5 pr-2">
            {opponents.length > 0 && (
              <Button variant="line" onClick={() => go({ view: 'tendencies', opp: opponents[0] })} data-testid="open-tendencies"><BarChart3 className="size-5" />Tendencies</Button>
            )}
            {/* The empty library has its own Add film; one primary action per screen. */}
            {!!films?.length && <Slab onClick={pick} data-testid="add-film"><Plus className="size-5" />Add film</Slab>}
          </div>
        </div>

        <ImportNotices onOpen={(id) => go({ film: id })} />

        {films && films.length === 0 ? (
          <EmptyLibrary onAdd={pick} />
        ) : (
          <>
            <div className="mt-8"><Segmented label="Film type" value={filter} onChange={setFilter}
              options={[{ id: 'all', label: 'All' }, { id: 'game', label: 'Games' }, { id: 'scout', label: 'Scouting' }, { id: 'practice', label: 'Practice' }]} /></div>
            <HashRule className="mt-6" />
            <ul data-testid="film-list">
              <AnimatePresence initial={false}>
                {list.map((f) => (
                  <motion.li key={f.id} layout transition={spring} exit={{ opacity: 0, x: -24 }} className="flex items-center gap-1 border-b border-line">
                    <FilmRow film={f} count={counts?.get(f.id)} onOpen={() => go({ film: f.id })} />
                    <Button aria-label={`Edit details of ${filmTitle(f)}`} onClick={() => setEditing(f)} className="shrink-0 px-3" data-testid="edit-film"><Pencil className="size-5" /></Button>
                  </motion.li>
                ))}
              </AnimatePresence>
            </ul>
            {films && list.length === 0 && <p className="mt-10 text-center text-muted">No {filter === 'scout' ? 'scouting' : filter} film yet.</p>}
            <p className="mt-6 hidden items-center gap-2 text-sm text-muted pointer-fine:flex"><Upload className="size-4" />Drag video files anywhere on this page. Each one is broken down on its own; you can keep working.</p>
          </>
        )}
      </div>

      <AnimatePresence>
        {dragging && (
          <motion.div initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }} className="pointer-events-none fixed inset-0 z-30 grid place-items-center bg-ink/55">
            <div className="cut border-t-4 border-primary bg-surface px-12 py-10 text-center">
              <FilmIcon className="mx-auto size-10 text-primary-text" />
              <p className="mt-3 font-display text-5xl">Drop to add film</p>
              <p className="mt-1 text-muted">Gridiron finds the field and the plays by itself. Nothing is uploaded.</p>
            </div>
          </motion.div>
        )}
      </AnimatePresence>
      <AnimatePresence>
        {editing && <FilmDetailsSheet film={editing} onClose={() => setEditing(null)} />}
      </AnimatePresence>
    </div>
  )
}

/** Files being copied in, and anything that couldn't be added (with what to do). */
function ImportNotices({ onOpen }: { onOpen: (id: string) => void }) {
  const { incoming, skipped, dismiss } = useImports()
  if (!incoming.length && !skipped.length) return null
  return (
    <div className="mt-6 grid gap-2" aria-live="polite">
      {incoming.map((i) => (
        <div key={i.key} className="flex flex-wrap items-center gap-x-4 gap-y-1 border-l-4 border-primary bg-surface px-4 py-3" data-testid="film-incoming">
          <FilmIcon className="size-5 shrink-0 text-primary-text" />
          <span className="min-w-0 flex-1 truncate font-semibold">{i.name}</span>
          <span className="text-sm text-muted">Saving a private copy, {bytes(i.size)}</span>
          <Bar value={i.progress} label={`Saving ${i.name}`} className="w-40" />
        </div>
      ))}
      {skipped.length > 0 && (
        <div className="border-l-4 border-secondary-text bg-surface px-4 py-3" role="alert" data-testid="film-skipped">
          <div className="flex items-start gap-3">
            <AlertTriangle className="mt-0.5 size-5 shrink-0 text-secondary-text" />
            <ul className="flex-1 space-y-2">
              {skipped.map((s) => (
                <li key={s.name + s.error}>
                  <p className="font-semibold">{s.error}</p>
                  <p className="text-sm text-muted">{s.hint}{s.duplicateOf && <> <button type="button" className="min-h-9 font-semibold text-primary-text underline" onClick={() => onOpen(s.duplicateOf!)}>Open it</button></>}</p>
                </li>
              ))}
            </ul>
            <Button aria-label="Dismiss" onClick={dismiss} className="-my-1 px-2"><X className="size-5" /></Button>
          </div>
        </div>
      )}
    </div>
  )
}

export function Bar({ value, label, className = '' }: { value: number; label: string; className?: string }) {
  const pct = Math.max(0, Math.min(100, Math.round(value * 100)))
  return (
    <div className={`h-2 bg-surface-2 ${className}`} role="progressbar" aria-label={label} aria-valuemin={0} aria-valuemax={100} aria-valuenow={pct}>
      <div className="h-full bg-primary transition-[width] duration-500" style={{ width: `${pct}%` }} />
    </div>
  )
}

function FilmRow({ film, count, onOpen }: { film: Film; count?: { plays: number; tagged: number }; onOpen: () => void }) {
  const liveStage = useRunner((s) => (s.filmId === film.id ? s.stage : null))
  const liveProgress = useRunner((s) => (s.filmId === film.id ? s.progress : null))
  const job = film.job && liveStage ? { ...film.job, state: 'running' as const, stage: liveStage, progress: liveProgress ?? film.job.progress } : film.job
  const fieldNote = film.analysis && film.analysis.fieldFound !== undefined && film.analysis.plays
    ? film.analysis.fieldFound === film.analysis.plays ? 'Field found on every play' : `Field found on ${film.analysis.fieldFound} of ${film.analysis.plays}`
    : null
  const status = job ? jobLabel(job)
    : !film.analysis ? 'Not broken down yet'
    : count && count.plays && count.tagged === count.plays ? 'All plays tagged' : `${count?.tagged ?? 0} of ${count?.plays ?? 0} tagged`
  return (
    <button type="button" onClick={onOpen} className="group flex min-h-20 min-w-0 flex-1 items-center gap-5 py-4 text-left" data-testid="film-row">
      <span className="w-16 shrink-0 text-center leading-none" aria-hidden>
        <span className="block font-jersey text-4xl">{dayOf(film.date)}</span>
        <span className="block text-sm font-semibold text-muted">{monthOf(film.date)}</span>
      </span>
      <span className="min-w-0 flex-1">
        <span className="block truncate font-display text-3xl">{filmTitle(film)}</span>
        <span className="mt-1 flex flex-wrap gap-x-4 text-sm text-muted">
          <span className="font-semibold text-ink">{TYPE_LABEL[film.type]}</span>
          <span>{yearOf(film.date)}</span>
          <span>{LEVEL_LABEL[film.level]}</span>
          <span className="max-w-60 truncate">{film.media.name}</span>
        </span>
        {/* status under the title on narrow screens */}
        <span className={`mt-1 block text-sm font-semibold lg:hidden ${job?.state === 'failed' ? 'text-secondary-text' : job ? 'text-primary-text' : 'text-muted'}`}>{status}</span>
        {job?.state === 'running' && <Bar value={job.progress ?? 0} label={`Breaking down ${filmTitle(film)}`} className="mt-2 max-w-md lg:hidden" />}
      </span>
      <span className="hidden text-right sm:block">
        <span className="block font-jersey text-3xl leading-none">{job ? '–' : count?.plays ?? 0}</span>
        <span className="text-sm font-semibold text-muted">plays</span>
      </span>
      <span className="hidden w-52 lg:block" data-testid="film-status">
        <span className={`block text-sm font-semibold ${job?.state === 'failed' ? 'text-secondary-text' : job ? 'text-primary-text' : 'text-muted'}`}>{status}</span>
        {job?.state === 'running' && <Bar value={job.progress ?? 0} label={`Breaking down ${filmTitle(film)}`} className="mt-1.5" />}
        {!job && fieldNote && <span className="block text-sm text-muted">{fieldNote}</span>}
      </span>
      <ChevronRight className="shrink-0 text-muted transition-transform group-hover:translate-x-0.5" />
    </button>
  )
}

const yearOf = (iso: string) => iso.split('-')[0]
const dayOf = (iso: string) => Number(iso.split('-')[2]) || ''
const monthOf = (iso: string) => {
  const [y, m] = iso.split('-').map(Number)
  return y && m ? new Date(y, m - 1, 1).toLocaleDateString(undefined, { month: 'short' }) : ''
}

function EmptyLibrary({ onAdd }: { onAdd: () => void }) {
  return (
    <div className="cut mt-10 border-t-4 border-primary bg-surface px-8 py-10" data-testid="film-empty">
      <svg viewBox="0 0 160 64" className="h-20 text-muted" aria-hidden="true">
        <g fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round">
          <rect x="6" y="10" width="96" height="48" rx="2" />
          <path d="M6 20h96M6 48h96" strokeDasharray="5 6" />
          <path d="M45 26l18 8-18 8z" />
          <path d="M116 34h34M140 26l10 8-10 8" />
        </g>
      </svg>
      <h2 className="mt-4 font-display text-5xl">Add your first film</h2>
      <p className="mt-2 max-w-xl text-muted">Pick a game, practice or scouting video, or several at once. Gridiron lines up the field, cuts the film into plays and suggests formation, hash and run or pass for you to confirm. No setup, and the video never leaves this device.</p>
      <div className="mt-6 flex flex-wrap items-center gap-4">
        <Slab onClick={onAdd} data-testid="add-film"><Plus className="size-5" />Add film</Slab>
        <span className="hidden text-muted pointer-fine:inline">or drag video files here</span>
      </div>
    </div>
  )
}

/** Name, type, date and level. Everything is guessed on import; this is for fixing the guess. */
export function FilmDetailsSheet({ film, onClose }: { film: Film; onClose: () => void }) {
  const team = useApp((s) => s.team)
  const levels = team?.levels.length ? team.levels : (['varsity'] as Level[])
  const [opponent, setOpponent] = useState(film.opponent)
  const [date, setDate] = useState(film.date)
  const [type, setType] = useState<FilmType>(film.type)
  const [level, setLevel] = useState<Level>(levels.includes(film.level) ? film.level : defaultLevel(levels))
  const save = async () => {
    await db.films.update(film.id, { opponent: opponent.trim(), date: date || film.date, type, level })
    onClose()
  }
  return (
    <Sheet title="Film details" onClose={onClose} footer={
      <>
        <Button variant="ghost" onClick={onClose}>Cancel</Button>
        <Slab onClick={save} data-testid="save-details">Save</Slab>
      </>
    }>
      <div className="mb-5 flex items-baseline gap-3 border-b border-line pb-4">
        <FilmIcon className="size-5 shrink-0 translate-y-0.5 text-primary-text" />
        <span className="min-w-0 flex-1 truncate font-semibold">{film.media.name}</span>
        <span className="font-jersey text-lg text-muted">{bytes(film.media.size)}</span>
      </div>
      <div className="grid gap-6">
        <Segmented label="Film type" value={type} onChange={setType} options={[{ id: 'game', label: 'Game' }, { id: 'scout', label: 'Scouting' }, { id: 'practice', label: 'Practice' }]} />
        <Field label={type === 'practice' ? 'Name (optional)' : 'Opponent'} hint={type === 'scout' ? 'Tag their plays here and the Tendencies sheet builds itself.' : undefined}>
          <input className={inputCls} value={opponent} onChange={(e) => setOpponent(e.target.value)} placeholder={type === 'practice' ? 'Tuesday team period' : 'Central Catholic'} autoFocus
            onKeyDown={(e) => { if (e.key === 'Enter') void save() }} />
        </Field>
        <div className="grid gap-6 sm:grid-cols-2">
          <Field label="Date"><input type="date" className={inputCls} value={date} onChange={(e) => setDate(e.target.value)} /></Field>
          <Field label="Level">
            <select className={`${inputCls} cursor-pointer appearance-none`} value={level} onChange={(e) => setLevel(e.target.value as Level)}>
              {(['varsity', 'jv', 'freshman', 'middle'] as Level[]).filter((l) => levels.includes(l)).map((l) => <option key={l} value={l}>{LEVEL_LABEL[l]}</option>)}
            </select>
          </Field>
        </div>
        <p className="text-sm text-muted">{film.media.kind === 'handle' ? 'Gridiron keeps a link to the file on this computer. Don’t move or rename it.' : 'A private copy is kept in this browser’s storage on this device. Nothing is uploaded.'}</p>
      </div>
    </Sheet>
  )
}
