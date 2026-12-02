import { useLiveQuery } from 'dexie-react-hooks'
import { AnimatePresence, motion } from 'motion/react'
import { BarChart3, ChevronRight, Film as FilmIcon, Plus, Upload } from 'lucide-react'
import { useCallback, useMemo, useRef, useState, type DragEvent } from 'react'
import { useApp } from '../app/store'
import { db, uid } from '../data/db'
import type { Level } from '../data/types'
import { defaultLevel } from '../data/level'
import { Button, Field, HashRule, Segmented, Slab, inputCls, spring } from '../ui/kit'
import type { Go } from './FilmRoom'
import { TYPE_LABEL, filmTitle, isTagged, isoDate, type Film, type FilmType } from './model'
import { bytes, canPickHandles, fromDrop, isVideo, pickVideoHandles, probeVideo, storeVideo, VIDEO_ACCEPT } from './storage'
import { Sheet } from './ui'

const LEVEL_LABEL: Record<Level, string> = { middle: 'Middle school', freshman: 'Freshman', jv: 'JV', varsity: 'Varsity' }
type Picked = { file: File; handle?: FileSystemFileHandle }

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
  const [picked, setPicked] = useState<Picked[] | null>(null)
  const [dragging, setDragging] = useState(false)
  const input = useRef<HTMLInputElement>(null)

  const list = useMemo(() => (films ?? []).filter((f) => filter === 'all' || f.type === filter), [films, filter])
  const opponents = useMemo(() => [...new Set((films ?? []).filter((f) => f.type !== 'practice' && f.opponent.trim()).map((f) => f.opponent.trim()))], [films])

  const add = async () => {
    if (canPickHandles()) {
      const hs = await pickVideoHandles()
      if (hs === null) return input.current?.click()
      if (!hs.length) return
      setPicked(await Promise.all(hs.map(async (handle) => ({ handle, file: await handle.getFile() }))))
    } else input.current?.click()
  }
  const onDrop = async (e: DragEvent) => {
    e.preventDefault()
    setDragging(false)
    const got = await fromDrop(e.dataTransfer)
    if (got.length) setPicked(got)
  }

  return (
    <div className="relative min-h-full" onDragOver={(e) => { if ([...e.dataTransfer.types].includes('Files')) { e.preventDefault(); setDragging(true) } }}
      onDragLeave={(e) => { if (e.currentTarget === e.target) setDragging(false) }} onDrop={onDrop}>
      <input ref={input} type="file" accept={VIDEO_ACCEPT} multiple hidden data-testid="film-input"
        onChange={(e) => { const fs = [...(e.target.files ?? [])].filter(isVideo); e.target.value = ''; if (fs.length) setPicked(fs.map((file) => ({ file }))) }} />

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
            {!!films?.length && <Slab onClick={add} data-testid="add-film"><Plus className="size-5" />Add film</Slab>}
          </div>
        </div>

        {films && films.length === 0 ? (
          <EmptyLibrary onAdd={add} />
        ) : (
          <>
            <div className="mt-8"><Segmented label="Film type" value={filter} onChange={setFilter}
              options={[{ id: 'all', label: 'All' }, { id: 'game', label: 'Games' }, { id: 'scout', label: 'Scouting' }, { id: 'practice', label: 'Practice' }]} /></div>
            <HashRule className="mt-6" />
            <ul data-testid="film-list">
              <AnimatePresence initial={false}>
                {list.map((f) => (
                  <motion.li key={f.id} layout transition={spring} exit={{ opacity: 0, x: -24 }} className="border-b border-line">
                    <FilmRow film={f} count={counts?.get(f.id)} onOpen={() => go({ film: f.id })} />
                  </motion.li>
                ))}
              </AnimatePresence>
            </ul>
            {films && list.length === 0 && <p className="mt-10 text-center text-muted">No {filter === 'scout' ? 'scouting' : filter} film yet.</p>}
            <p className="mt-6 hidden items-center gap-2 text-sm text-muted pointer-fine:flex"><Upload className="size-4" />Drag video files anywhere on this page to add them.</p>
          </>
        )}
      </div>

      <AnimatePresence>
        {dragging && (
          <motion.div initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }} className="pointer-events-none fixed inset-0 z-30 grid place-items-center bg-ink/55">
            <div className="cut border-t-4 border-primary bg-surface px-12 py-10 text-center">
              <FilmIcon className="mx-auto size-10 text-primary-text" />
              <p className="mt-3 font-display text-5xl">Drop to add film</p>
              <p className="mt-1 text-muted">It stays on this computer. Nothing is uploaded.</p>
            </div>
          </motion.div>
        )}
      </AnimatePresence>
      <AnimatePresence>
        {picked && <AddFilmSheet picked={picked} onClose={() => setPicked(null)} onAdded={(id) => { setPicked(null); go({ film: id }) }} />}
      </AnimatePresence>
    </div>
  )
}

function FilmRow({ film, count, onOpen }: { film: Film; count?: { plays: number; tagged: number }; onOpen: () => void }) {
  const status = !film.analysis ? 'Not broken down yet' : !film.calibration ? 'Field not set up' : count && count.plays && count.tagged === count.plays ? 'All plays tagged' : `${count?.tagged ?? 0} of ${count?.plays ?? 0} tagged`
  return (
    <button type="button" onClick={onOpen} className="group flex min-h-20 w-full items-center gap-5 py-4 text-left">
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
          <span>{film.media.name}</span>
        </span>
      </span>
      <span className="hidden text-right sm:block">
        <span className="block font-jersey text-3xl leading-none">{count?.plays ?? 0}</span>
        <span className="text-sm font-semibold text-muted">plays</span>
      </span>
      <span className={`hidden w-40 text-sm font-semibold lg:block ${film.analysis ? 'text-muted' : 'text-primary-text'}`}>{status}</span>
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
      <p className="mt-2 max-w-lg text-muted">Pick a game, practice or scouting video. It gets cut into plays and the AI suggests formation, hash and run or pass for you to confirm. The video never leaves this device.</p>
      <div className="mt-6 flex flex-wrap items-center gap-4">
        <Slab onClick={onAdd} data-testid="add-film"><Plus className="size-5" />Add film</Slab>
        <span className="hidden text-muted pointer-fine:inline">or drag a video file here</span>
      </div>
    </div>
  )
}

function AddFilmSheet({ picked, onClose, onAdded }: { picked: Picked[]; onClose: () => void; onAdded: (id: string) => void }) {
  const team = useApp((s) => s.team)
  const levels = team?.levels.length ? team.levels : (['varsity'] as Level[])
  const [opponent, setOpponent] = useState('')
  const [date, setDate] = useState(isoDate(picked[0].file.lastModified || Date.now()))
  const [type, setType] = useState<FilmType>('game')
  const [level, setLevel] = useState<Level>(() => defaultLevel(levels))
  const [busy, setBusy] = useState<number | null>(null)
  const [error, setError] = useState<string | null>(null)

  const save = useCallback(async () => {
    setBusy(0)
    setError(null)
    try {
      let first = ''
      for (const [i, p] of picked.entries()) {
        const id = uid()
        first ||= id
        const meta = await probeVideo(p.file)
        const media = await storeVideo(id, p.file, p.handle, (x) => setBusy((i + x) / picked.length))
        await db.films.put({
          id, opponent: opponent.trim(), date, type, level, media,
          duration: meta.duration || undefined, width: meta.width || undefined, height: meta.height || undefined, createdAt: Date.now(),
        })
      }
      onAdded(first)
    } catch (e) {
      setError(`Couldn't store the video on this device: ${e instanceof Error ? e.message : String(e)}`)
      setBusy(null)
    }
  }, [picked, opponent, date, type, level, onAdded])

  const total = picked.reduce((s, p) => s + p.file.size, 0)
  return (
    <Sheet title="Add film" onClose={onClose} footer={
      <>
        <Button variant="ghost" onClick={onClose}>Cancel</Button>
        <Slab onClick={save} disabled={busy !== null} data-testid="save-film">{busy !== null ? `Saving ${Math.round(busy * 100)}%` : 'Add to film room'}</Slab>
      </>
    }>
      <div className="mb-5 flex items-baseline gap-3 border-b border-line pb-4">
        <FilmIcon className="size-5 shrink-0 translate-y-0.5 text-primary-text" />
        <span className="min-w-0 flex-1 truncate font-semibold">{picked.length === 1 ? picked[0].file.name : `${picked.length} videos`}</span>
        <span className="font-jersey text-lg text-muted">{bytes(total)}</span>
      </div>
      <div className="grid gap-6">
        <Segmented label="Film type" value={type} onChange={setType} options={[{ id: 'game', label: 'Game' }, { id: 'scout', label: 'Scouting' }, { id: 'practice', label: 'Practice' }]} />
        <Field label={type === 'practice' ? 'Name (optional)' : 'Opponent'} hint={type === 'scout' ? 'Tag their plays here and the Tendencies sheet builds itself.' : undefined}>
          <input className={inputCls} value={opponent} onChange={(e) => setOpponent(e.target.value)} placeholder={type === 'practice' ? 'Tuesday team period' : 'Central Catholic'} autoFocus />
        </Field>
        <div className="grid gap-6 sm:grid-cols-2">
          <Field label="Date"><input type="date" className={inputCls} value={date} onChange={(e) => setDate(e.target.value)} /></Field>
          <Field label="Level">
            <select className={`${inputCls} cursor-pointer appearance-none`} value={level} onChange={(e) => setLevel(e.target.value as Level)}>
              {(['varsity', 'jv', 'freshman', 'middle'] as Level[]).filter((l) => levels.includes(l)).map((l) => <option key={l} value={l}>{LEVEL_LABEL[l]}</option>)}
            </select>
          </Field>
        </div>
        <p className="text-sm text-muted">{picked.some((p) => p.handle) ? 'Gridiron keeps a link to the file on this computer. Don’t move or rename it.' : 'A private copy is kept in this browser’s storage on this device. Nothing is uploaded.'}</p>
        {error && <p className="border-l-4 border-secondary-text pl-3 font-semibold text-secondary-text" role="alert">{error}</p>}
      </div>
    </Sheet>
  )
}
