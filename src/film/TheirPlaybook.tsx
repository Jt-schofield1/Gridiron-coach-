import { useLiveQuery } from 'dexie-react-hooks'
import { AnimatePresence, motion, useReducedMotion } from 'motion/react'
import { ArrowLeft, BookPlus, Box, Check, Film as FilmIcon, Layers } from 'lucide-react'
import { useEffect, useMemo, useRef, useState } from 'react'
import { useNavigate } from 'react-router'
import { db, uid } from '../data/db'
import { PlayDiagram } from '../playbook/PlayDiagram'
import { Button, Segmented, Slab, spring, Toast, type ToastMsg } from '../ui/kit'
import type { Go } from './FilmRoom'
import { filmTitle, readWord, type Film } from './model'
import { refreshSuggestions } from './runner'
import { familyToPlays, theirBook, type Family, type Rep } from './scout/theirBook'

/**
 * "Their playbook": every play of an opponent's film rebuilt and grouped into families, ready to
 * drop into the playbook (and so into the 3D sim) as scout-team looks. Opened per opponent from
 * the scouting report, or per film from the film view.
 */
export default function TheirPlaybook({ opponent, filmId, go }: { opponent: string | null; filmId: string | null; go: Go }) {
  const data = useLiveQuery(async () => {
    const all = await db.films.toArray()
    const one = filmId ? all.find((f) => f.id === filmId) : undefined
    const opp = (opponent ?? one?.opponent ?? '').trim()
    const films = one && !opponent ? [one] : all.filter((f) => f.type !== 'practice' && f.opponent.trim() === opp && opp)
    const plays = films.length ? await db.filmPlays.where('filmId').anyOf(films.map((f) => f.id)).toArray() : []
    const opponents = [...new Set(all.filter((f) => f.type !== 'practice' && f.opponent.trim()).map((f) => f.opponent.trim()))].sort()
    const saved = (await db.plays.toArray()).filter((p) => p.tags.includes('from-film'))
    return { films, plays, opp, opponents, one, saved }
  }, [opponent, filmId])
  const book = useMemo(() => theirBook(data?.plays ?? []), [data])
  const [filter, setFilter] = useState<'all' | 'run' | 'pass'>('all')
  const [toast, setToast] = useState<ToastMsg | null>(null)
  const navigate = useNavigate()
  // Film broken down before route reading existed: re-read it once from the stored tracking (tags are kept).
  const stale = useMemo(() => [...new Set((data?.plays ?? []).filter((p) => p.trace && p.suggestion?.play && !p.suggestion.concept).map((p) => p.filmId))], [data])
  const refreshed = useRef(new Set<string>())
  useEffect(() => {
    for (const id of stale) {
      if (refreshed.current.has(id)) continue
      refreshed.current.add(id)
      void refreshSuggestions(id)
    }
  }, [stale])
  if (!data) return null
  const { films, opp, opponents, one, saved } = data
  const filmsById = new Map(films.map((f) => [f.id, f]))
  const who = opp || (one ? filmTitle(one) : '')
  const shown = book.families.filter((f) => filter === 'all' || (filter === 'run' ? f.kind === 'run' : f.kind !== 'run'))
  const repeats = shown.filter((f) => f.reps.length > 1)
  const oneOffs = shown.filter((f) => f.reps.length === 1)
  const savedNames = new Set(saved.map((p) => p.name))

  const add = async (fams: Family[]) => {
    const out = fams.flatMap((f) => familyToPlays(f, opp, uid))
    await db.plays.bulkPut(out)
    const first = out[0]
    setToast({
      text: fams.length === 1 ? `Added ${first.name}${out.length > 1 ? ` + ${out.length - 1} spin-off${out.length > 2 ? 's' : ''}` : ''} to the playbook` : `Added ${out.length} plays to the playbook`,
      action: { label: 'Run it in 3D', run: () => navigate(`/sim?play=${first.id}`) },
    })
  }
  const openRep = (r: Rep) => go({ film: r.filmId, play: data.plays.find((p) => p.id === r.id)?.id ?? null })

  return (
    <div className="min-h-full" data-testid="their-playbook">
      <div className="mx-auto max-w-6xl px-5 pb-24 pt-6 md:px-10 md:pt-10">
        <Button variant="ghost" onClick={() => (one && !opponent ? go({ film: one.id }) : go({ view: 'tendencies', opp }))} className="-ml-3"><ArrowLeft className="size-5" />{one && !opponent ? 'Back to film' : 'Scouting report'}</Button>
        <header className="mt-2 flex flex-wrap items-end gap-x-6 gap-y-4">
          <div className="relative -ml-3 min-w-0 max-w-full bg-ink py-4 pr-14 pl-6 text-surface [clip-path:polygon(0_0,100%_0,calc(100%-32px)_100%,0_100%)]">
            <p className="font-semibold opacity-80">Their playbook</p>
            <h1 className="font-display text-5xl text-balance md:text-6xl">{who || 'No film yet'}</h1>
          </div>
          <dl className="flex flex-wrap">
            {[['Plays on film', book.total], ['Rebuilt', book.rebuilt], ['Families', book.families.length], ['Run 2+', book.families.filter((f) => f.reps.length > 1).length]].map(([k, v], i) => (
              <div key={k} className={`flex items-baseline gap-2 border-y border-line py-2 pr-6 pl-5 first:border-l last:border-r -skew-x-12 ${i % 2 ? 'bg-surface-2' : 'bg-surface'}`}>
                <dd className="skew-x-12 font-jersey text-3xl">{v}</dd><dt className="skew-x-12 font-semibold text-muted">{k}</dt>
              </div>
            ))}
          </dl>
          {repeats.length > 0 && <Slab onClick={() => void add(repeats)} className="ml-auto" data-testid="add-all-families"><BookPlus className="size-5" />Add {repeats.length} to playbook</Slab>}
        </header>
        {opponents.length > 1 && !one && (
          <div className="mt-6"><Segmented label="Opponent" value={opp} onChange={(o) => go({ view: 'theirbook', opp: o })} options={opponents.map((o) => ({ id: o, label: o }))} /></div>
        )}
        <p className="mt-4 max-w-3xl text-muted">
          Every play on {films.length === 1 ? 'this film' : `${films.length} films`} rebuilt from the tracking: formation, each receiver’s route and the concept,
          grouped by what they ran. Mirror images count as the same play. These are reads, not facts: open a rep to check it against the film before you teach it.
        </p>

        <div className="mt-6 flex flex-wrap items-center gap-4">
          <Segmented label="Show" value={filter} onChange={setFilter} options={[{ id: 'all', label: 'Everything' }, { id: 'run', label: 'Runs' }, { id: 'pass', label: 'Passes' }]} />
          {films.length > 1 && <span className="text-sm text-muted">From {films.map((f) => filmTitle(f)).join(', ')}</span>}
        </div>

        {book.families.length === 0 ? (
          <div className="cut mt-8 border-t-4 border-primary bg-surface px-8 py-10" data-testid="theirbook-empty">
            <Layers className="size-10 text-muted" />
            <h2 className="mt-3 font-display text-5xl">Nothing rebuilt yet</h2>
            <p className="mt-2 max-w-lg text-muted">Drop in {who ? `${who} ` : ''}film and let the breakdown finish. Plays show up here once the field could be mapped on them.</p>
            <div className="mt-6"><Button variant="line" onClick={() => go({})}><FilmIcon className="size-5" />Go to film</Button></div>
          </div>
        ) : (
          <>
            <section className="mt-8" aria-label="Plays they run" data-testid="families">
              <ol className="grid gap-5 md:grid-cols-2">
                {repeats.map((f, i) => <FamilyCard key={f.key} f={f} rank={i + 1} saved={savedNames.has(`${opp ? `${opp} ` : ''}${f.base.formation.replace(/ \(flipped\)$/, '') || f.formation} ${f.concept}`)} onAdd={() => void add([f])} onRep={openRep} filmsById={filmsById} testId={`family-${i + 1}`} />)}
              </ol>
            </section>
            {oneOffs.length > 0 && (
              <section className="mt-12" aria-label="Seen once" data-testid="one-offs">
                <h2 className="font-display text-3xl">Seen once</h2>
                <p className="mt-1 max-w-2xl text-sm text-muted">One rep is not a tendency, and a single misread lands here too. Worth a look, not a game plan.</p>
                <ol className="mt-4 grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
                  {oneOffs.map((f) => <FamilyCard key={f.key} f={f} compact saved={savedNames.has(`${opp ? `${opp} ` : ''}${f.base.formation.replace(/ \(flipped\)$/, '') || f.formation} ${f.concept}`)} onAdd={() => void add([f])} onRep={openRep} filmsById={filmsById} />)}
                </ol>
              </section>
            )}
          </>
        )}
        {book.skipped.length > 0 && (
          <p className="mt-10 border-l-4 border-line bg-surface px-4 py-3 text-sm text-muted" data-testid="skipped">
            {book.skipped.length} {book.skipped.length === 1 ? 'play wasn’t' : 'plays weren’t'} rebuilt ({[...new Set(book.skipped.map((s) => s.reason))].slice(0, 2).join('; ')}).
            Line up the field on {book.skipped.length === 1 ? 'it' : 'them'} in the film view and {book.skipped.length === 1 ? 'it joins' : 'they join'} the playbook.
          </p>
        )}
      </div>
      <Toast msg={toast} onDone={() => setToast(null)} testId="theirbook-toast" />
    </div>
  )
}

function FamilyCard({ f, rank, compact, saved, onAdd, onRep, filmsById, testId }: {
  f: Family; rank?: number; compact?: boolean; saved: boolean; onAdd: () => void; onRep: (r: Rep) => void; filmsById: Map<string, Film>; testId?: string
}) {
  const [open, setOpen] = useState(false)
  const reduce = useReducedMotion()
  const many = filmsById.size > 1
  return (
    <motion.li layout={!reduce} transition={spring} className="relative flex flex-col border border-line bg-surface" data-testid={testId}>
      <div className="flex items-stretch">
        {rank !== undefined && <span className="grid w-12 shrink-0 place-items-center bg-primary font-jersey text-3xl text-on-primary">{rank}</span>}
        <div className="min-w-0 flex-1 px-4 py-3">
          <p className="text-sm font-semibold text-muted">{f.base.formation.replace(/ \(flipped\)$/, '') || f.formation}</p>
          <h3 className={`font-display leading-none ${compact ? 'text-3xl' : 'text-4xl'}`}>{f.concept}</h3>
        </div>
        <div className="flex flex-col items-end justify-center px-4">
          <span className="font-jersey text-3xl leading-none" aria-label={`seen ${f.reps.length} times`}>×{f.reps.length}</span>
          <span className="text-xs font-semibold text-muted">{readWord(f.confidence)}</span>
        </div>
      </div>
      <div className="border-y border-line bg-surface-2">
        <PlayDiagram play={f.base} view="fit" aspect={compact ? 1.5 : 1.75} labels={!compact} className="block w-full" title={`${f.formation} ${f.concept}`} />
      </div>
      {!compact && f.why && <p className="px-4 pt-3 text-sm text-muted">Read: {f.why}.</p>}
      <div className="flex flex-wrap items-center gap-2 px-4 py-3">
        {f.reps.slice(0, compact ? 3 : 8).map((r) => (
          <button key={r.id} type="button" onClick={() => onRep(r)} className="min-h-11 -skew-x-12 border border-line bg-bg px-3 text-sm font-semibold hover:border-ink/40" data-testid="family-rep">
            <span className="inline-block skew-x-12">{many ? `${shortFilm(filmsById.get(r.filmId))} ` : ''}#{r.index + 1}{r.hand === 'L' ? ' (flip)' : ''}</span>
          </button>
        ))}
        {f.reps.length > (compact ? 3 : 8) && <span className="text-sm text-muted">+{f.reps.length - (compact ? 3 : 8)}</span>}
      </div>
      {f.variants.length > 0 && (
        <div className="border-t border-line px-4 py-2">
          <Button variant="ghost" onClick={() => setOpen((o) => !o)} aria-expanded={open} className="-ml-3 text-sm">{open ? 'Hide' : 'Show'} {f.variants.length} variation{f.variants.length > 1 ? 's' : ''}</Button>
          <AnimatePresence initial={false}>
            {open && (
              <motion.ul initial={{ height: 0 }} animate={{ height: 'auto' }} exit={{ height: 0 }} transition={spring} className="overflow-hidden">
                {f.variants.map((v) => (
                  <li key={v.signature} className="flex items-center gap-3 py-2">
                    <div className="w-28 shrink-0 border border-line bg-surface-2"><PlayDiagram play={v.play} view="fit" aspect={1.5} labels={false} className="block w-full" title={v.diff} /></div>
                    <span className="text-sm"><b>{v.diff}</b><span className="block text-muted">×{v.reps.length} · {v.reps.map((r) => `#${r.index + 1}`).join(', ')}</span></span>
                  </li>
                ))}
              </motion.ul>
            )}
          </AnimatePresence>
        </div>
      )}
      <div className="mt-auto flex flex-wrap items-center gap-2 border-t border-line px-4 py-3">
        <Button variant={saved ? 'ghost' : 'line'} onClick={onAdd} data-testid="add-family">
          {saved ? <><Check className="size-5" />In playbook · add again</> : <><BookPlus className="size-5" />Add to playbook{f.variants.length ? ` (+${f.variants.length} spin-off${f.variants.length > 1 ? 's' : ''})` : ''}</>}
        </Button>
        <span className="ml-auto flex items-center gap-1 text-xs text-muted"><Box className="size-4" />then run it in 3D</span>
      </div>
    </motion.li>
  )
}

const shortFilm = (f?: Film) => (f ? f.date.slice(5).replace('-', '/') : '')
