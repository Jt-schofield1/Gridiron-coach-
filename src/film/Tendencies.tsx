import { useLiveQuery } from 'dexie-react-hooks'
import { AnimatePresence, motion, useReducedMotion } from 'motion/react'
import { ArrowLeft, BarChart3, Film as FilmIcon, Layers, Printer } from 'lucide-react'
import { createContext, useContext, useMemo, useState, type ReactNode } from 'react'
import { db } from '../data/db'
import { Button, HashRule, Jersey, Segmented, Slab, spring } from '../ui/kit'
import type { Go } from './FilmRoom'
import { downDistance, filmTitle, gainLabel, PLAYTYPE_LABEL, RESULT_LABEL, shortDate, type Film, type FilmPlay } from './model'
import { HashField } from './scout/HashField'
import { scout, type Breakdown, type ScoutingReport, type Split, type Tell } from './scout/patterns'
import ScoutPrint from './scout/ScoutPrint'
import { CONCEPT_LABEL, FIELD_ZONE_RANGE, PERSONNEL, type FieldZone } from './scout/vocab'

const pctTxt = (v: number) => `${Math.round(v * 100)}%`

/** Opponent scouting report: built from coach-confirmed tags only. */
export default function Tendencies({ opponent, tell: tellId, go }: { opponent: string | null; tell?: string | null; go: Go }) {
  const data = useLiveQuery(async () => {
    const all = (await db.films.toArray()).filter((f) => f.type !== 'practice' && f.opponent.trim())
    const opponents = [...new Set(all.map((f) => f.opponent.trim()))].sort()
    const opp = opponent && opponents.includes(opponent) ? opponent : opponents[0] ?? null
    const films = all.filter((f) => f.opponent.trim() === opp).sort((a, b) => a.date.localeCompare(b.date))
    const plays = films.length ? await db.filmPlays.where('filmId').anyOf(films.map((f) => f.id)).toArray() : []
    return { opponents, opp, films, plays }
  }, [opponent])

  const report = useMemo(() => scout(data?.plays ?? []), [data])
  const [showAll, setShowAll] = useState(false)
  if (!data) return null
  const { opponents, opp, plays, films } = data
  const filmsById = new Map(films.map((f) => [f.id, f]))
  const playsById = new Map(plays.map((p) => [p.id, p]))
  const selectTell = (id: string | null) => go({ view: 'tendencies', opp, tell: id })
  const extra = report.tells.filter((t) => !report.lookFor.includes(t))

  return (
    <div className="min-h-full" data-testid="tendencies">
      <div className="mx-auto max-w-6xl px-5 pb-24 pt-6 md:px-10 md:pt-10">
        <Button variant="ghost" onClick={() => go({})} className="-ml-3"><ArrowLeft className="size-5" />Film room</Button>
        <header className="mt-2 flex flex-wrap items-end gap-x-6 gap-y-4">
          <div className="relative -ml-3 min-w-0 max-w-full bg-primary py-4 pr-14 pl-6 text-on-primary [clip-path:polygon(0_0,100%_0,calc(100%-32px)_100%,0_100%)]">
            <p className="font-semibold">Scouting report</p>
            <h1 className="font-display text-5xl text-balance md:text-6xl">{opp ?? 'No opponent yet'}</h1>
          </div>
          <dl className="flex flex-wrap">
            {[['Tagged', report.total], ['On film', plays.length], ['Films', films.length], ['Tells', report.tells.length]].map(([k, v], i) => (
              <div key={k} className={`flex items-baseline gap-2 border-y border-line py-2 pr-6 pl-5 first:border-l last:border-r -skew-x-12 ${i % 2 ? 'bg-surface-2' : 'bg-surface'}`}>
                <dd className="skew-x-12 font-jersey text-3xl">{v}</dd><dt className="skew-x-12 font-semibold text-muted">{k}</dt>
              </div>
            ))}
          </dl>
          {opp && plays.length > 0 && <Button variant="line" onClick={() => go({ view: 'theirbook', opp })} className="ml-auto" data-testid="open-theirbook"><Layers className="size-5" />Their playbook</Button>}
          {report.total > 0 && <Slab onClick={() => window.print()} className={opp && plays.length > 0 ? '' : 'ml-auto'} data-testid="print-report"><Printer className="size-5" />Print report</Slab>}
        </header>
        {opponents.length > 1 && (
          <div className="mt-6"><Segmented label="Opponent" value={opp ?? ''} onChange={(o) => go({ view: 'tendencies', opp: o })} options={opponents.map((o) => ({ id: o, label: o }))} /></div>
        )}
        <p className="mt-4 max-w-3xl text-muted">
          Built from plays you tagged with down, distance and play type. AI suggestions only count once you confirm them.
          A tell has to beat what shuffled, patternless data produces by chance; anything from fewer than 5 plays is marked as an early read.
        </p>

        {report.total === 0 ? (
          <div className="cut mt-8 border-t-4 border-primary bg-surface px-8 py-10">
            <BarChart3 className="size-10 text-muted" />
            <h2 className="mt-3 font-display text-5xl">Tag a few plays to start the report</h2>
            <p className="mt-2 max-w-lg text-muted">{opp ? `Open ${opp} film, set down, distance and run or pass on each play, and the report fills in as you go. Personnel, motion, backfield and concept make the tells sharper.` : 'Add scouting film of an opponent and tag their plays.'}</p>
            {opp && <div className="mt-6"><Button variant="line" onClick={() => go({})}>Go to film</Button></div>}
          </div>
        ) : (
          <>
            <Coverage report={report} />

            <section className="mt-10" aria-label="What to look for" data-testid="look-for">
              <SectionHead title="What to look for" note="Ranked by how sure we can be, not just how lopsided. Tap one to see the plays." />
              {report.lookFor.length ? (
                <ol className="mt-2">
                  {report.lookFor.map((t, i) => (
                    <TellRow key={t.id} rank={i + 1} tell={t} open={tellId === t.id} onToggle={() => selectTell(tellId === t.id ? null : t.id)}
                      plays={t.playIds.map((id) => playsById.get(id)!).filter(Boolean)} filmsById={filmsById} go={go} testId={`tell-${i + 1}`} />
                  ))}
                </ol>
              ) : (
                <p className="mt-3 max-w-2xl border-l-4 border-line bg-surface px-4 py-3" data-testid="no-tells">
                  Nothing stands out from chance yet with {report.total} tagged {report.total === 1 ? 'play' : 'plays'}. Keep tagging: personnel, motion, backfield, concept and direction give the engine more to find.
                </p>
              )}
              {extra.length > 0 && (
                <div className="mt-3">
                  <Button variant="ghost" onClick={() => setShowAll((v) => !v)} aria-expanded={showAll} data-testid="more-tells">{showAll ? 'Hide' : 'Show'} {extra.length} more {extra.length === 1 ? 'tell' : 'tells'}</Button>
                  <AnimatePresence initial={false}>
                    {showAll && (
                      <motion.ol initial={{ height: 0 }} animate={{ height: 'auto' }} exit={{ height: 0 }} transition={spring} className="overflow-hidden">
                        {extra.map((t, i) => (
                          <TellRow key={t.id} rank={report.lookFor.length + i + 1} tell={t} open={tellId === t.id} onToggle={() => selectTell(tellId === t.id ? null : t.id)} compact
                            plays={t.playIds.map((id) => playsById.get(id)!).filter(Boolean)} filmsById={filmsById} go={go} />
                        ))}
                      </motion.ol>
                    )}
                  </AnimatePresence>
                </div>
              )}
            </section>

            <Sheet title="Down and distance" cols={['Situation', 'Plays', <RPHead />, 'Top concept', 'Favorite play']} testId="tend-dd">
              {report.byDownDistance.map((d) => {
                const fav = report.situations.find((s) => s.key === d.key)?.favorites[0]
                return <Row key={d.key} cells={[<b className="font-jersey text-xl">{d.label}</b>, <Num s={d.split} />, <RunPass s={d.split} />, <TopConcept s={d.split} />, <Fav name={fav?.name} n={fav?.n} />]} />
              })}
              <Row total cells={[<b className="font-jersey text-xl">All downs</b>, <Num s={report.overall} />, <RunPass s={report.overall} />, <TopConcept s={report.overall} />, <Fav name={report.byFormation[0]?.label} n={report.byFormation[0]?.split.n} />]} />
            </Sheet>

            <Sheet title="Field zone" cols={['Zone', 'Plays', <RPHead />, 'Top concept', 'Favorite play']} testId="tend-zone" empty={report.byZone.length ? undefined : 'Tag field position on plays to see how they call it backed up, in the red zone and on the goal line.'}>
              {report.byZone.map((z) => {
                const fav = report.situations.find((s) => s.key === `zone:${z.key}`)?.favorites[0] ?? favOf(z)
                const hot = z.key === 'red' || z.key === 'goal'
                return <Row key={z.key} hot={hot} cells={[<span><b className="font-semibold">{z.label}</b><span className="block text-sm text-muted">{FIELD_ZONE_RANGE[z.key as FieldZone]}</span></span>, <Num s={z.split} />, <RunPass s={z.split} />, <TopConcept s={z.split} />, <Fav name={fav?.name} n={fav?.n} />]} />
              })}
            </Sheet>

            <Sheet title="Formations" cols={['Formation', 'Plays', <RPHead />, 'Top concept', 'Strength to field']} testId="tend-formation">
              {report.formations.map((f) => (
                <Row key={f.formation} cells={[
                  <span><b className="font-semibold">{f.formation}</b>{f.personnel && <span className="block text-sm text-muted">{f.personnel} personnel</span>}</span>,
                  <Num s={f.split} />, <RunPass s={f.split} />, <TopConcept s={f.split} />, <StrengthCell field={f.strength.field} boundary={f.strength.boundary} />,
                ]} />
              ))}
              {report.coverage.formation < report.total && <p className="py-2 text-sm text-muted">{report.total - report.coverage.formation} tagged {report.total - report.coverage.formation === 1 ? 'play has' : 'plays have'} no formation yet.</p>}
            </Sheet>

            <div className="grid gap-x-10 lg:grid-cols-2">
              <MiniSheet title="Personnel" rows={[...report.byPersonnel].sort((a, b) => PERSONNEL.indexOf(a.key as never) - PERSONNEL.indexOf(b.key as never))} testId="tend-personnel" empty="Tag personnel to see what each group calls." />
              <MiniSheet title="Motion" rows={report.byMotion} testId="tend-motion" empty="Tag motion (or none) to compare." />
              <MiniSheet title="Backfield" rows={report.byBackfield} testId="tend-backfield" empty="Tag the backfield set to see what it gives away." />
              <MiniSheet title="Hash" rows={report.byHash} testId="tend-hash" empty="Tag the hash to see where they go from each one." />
            </div>

            <section className="mt-12" aria-label="Formation by hash" data-testid="tend-hash-field">
              <SectionHead title="By the hash" note="Where their runs go from each hash, and the formations they line up in there." />
              <div className="mt-3 grid gap-6 md:grid-cols-3">
                {report.hashColumns.map((c) => (
                  <div key={c.hash} className="min-w-0">
                    <div className="flex items-baseline gap-2">
                      <span className="font-display text-2xl">{c.hash === 'L' ? 'Left hash' : c.hash === 'R' ? 'Right hash' : 'Middle'}</span>
                      <span className="font-jersey text-lg text-muted">{c.n}</span><span className="text-sm text-muted">plays</span>
                      {c.n > 0 && c.n < 5 && <Early />}
                    </div>
                    <div className="mt-1 border border-line"><HashField col={c} /></div>
                    <ul className="mt-2">
                      {c.formations.map((f) => (
                        <li key={f.name} className="border-b border-line py-1.5 text-sm">
                          <span className="flex items-baseline gap-2"><b className="min-w-0 flex-1 truncate font-semibold">{f.name}</b><span className="font-jersey text-base">{f.n}</span></span>
                          {c.hash !== 'M' && (f.toField + f.toBoundary > 0) && <span className="block text-muted">Strength {f.toField >= f.toBoundary ? `to the field ${f.toField} of ${f.toField + f.toBoundary}` : `into the boundary ${f.toBoundary} of ${f.toField + f.toBoundary}`}</span>}
                        </li>
                      ))}
                      {!c.formations.length && <li className="py-1.5 text-sm text-muted">No formations tagged here.</li>}
                    </ul>
                  </div>
                ))}
              </div>
            </section>
          </>
        )}
      </div>
      {report.total > 0 && opp && <ScoutPrint opponent={opp} report={report} films={films} />}
    </div>
  )
}

function favOf(b: Breakdown) {
  const f = b.split.formations[0]
  return f ? { name: f.name, n: f.n } : undefined
}

// ------------------------------------------------------------------ tells

function TellRow({ rank, tell, open, onToggle, plays, filmsById, go, compact, testId }: {
  rank: number; tell: Tell; open: boolean; onToggle: () => void; plays: FilmPlay[]; filmsById: Map<string, Film>; go: Go; compact?: boolean; testId?: string
}) {
  const reduce = useReducedMotion()
  const [cue] = tell.look.split(':')
  const byFilm = new Map<string, FilmPlay[]>()
  const dateOf = (id: string) => filmsById.get(id)?.date ?? ''
  for (const p of [...plays].sort((a, b) => dateOf(a.filmId).localeCompare(dateOf(b.filmId)) || a.index - b.index)) {
    if (!byFilm.has(p.filmId)) byFilm.set(p.filmId, [])
    byFilm.get(p.filmId)!.push(p)
  }
  const watch = (filmId: string, playId?: string) => {
    const ids = byFilm.get(filmId)!.map((p) => p.id)
    go({ film: filmId, play: playId ?? ids[0], only: ids.join(','), tell: tell.text })
  }
  const first = [...byFilm.keys()][0]
  return (
    <li className={`border-b border-line ${open ? 'bg-surface' : ''}`} data-testid={testId}>
      <button type="button" onClick={onToggle} aria-expanded={open}
        className={`relative grid w-full grid-cols-[auto_minmax(0,1fr)_auto] items-center gap-x-4 gap-y-1 py-3 pr-3 pl-1 text-left transition-colors hover:bg-surface-2 ${compact ? 'min-h-14' : 'min-h-20'}`}>
        {open && <span aria-hidden className="absolute inset-y-0 left-0 w-1.5 bg-primary" />}
        <span className="pl-2"><Jersey n={rank} size={compact ? 'sm' : 'md'} tone={tell.early ? 'quiet' : 'primary'} /></span>
        <span className="min-w-0">
          <span className={`block font-display ${compact ? 'text-xl' : 'text-2xl md:text-3xl'}`}>{cue}</span>
          <span className={`mt-0.5 block font-semibold ${compact ? '' : 'text-lg'}`}>{tell.text}</span>
          <RateBar rate={tell.rate} baseline={tell.baseline} direction={tell.family === 'direction'} />
        </span>
        <span className="flex flex-col items-end gap-1 text-right">
          <span className={`font-jersey leading-none ${compact ? 'text-2xl' : 'text-4xl'}`}>{pctTxt(tell.rate)}</span>
          <span className="text-sm whitespace-nowrap text-muted">{tell.k} of {tell.n}</span>
          {tell.early && <Early />}
        </span>
      </button>
      <AnimatePresence initial={false}>
        {open && (
          <motion.div initial={reduce ? { opacity: 0 } : { height: 0 }} animate={reduce ? { opacity: 1 } : { height: 'auto' }} exit={reduce ? { opacity: 0 } : { height: 0 }} transition={spring} className="overflow-hidden">
            <div className="pb-4 pl-4 md:pl-16" data-testid="tell-plays">
              <div className="flex flex-wrap items-center gap-x-5 gap-y-2 py-2">
                <span className="text-sm text-muted">The {tell.k} {tell.k === 1 ? 'play' : 'plays'} behind this, out of {tell.n}.{tell.family === 'direction' ? ' A coin flip would be 50%.' : ` Their usual rate is ${pctTxt(tell.baseline)}.`}</span>
                {first && <Slab onClick={() => watch(first)} data-testid="watch-tell"><FilmIcon className="size-5" />Watch on film</Slab>}
              </div>
              {[...byFilm].map(([filmId, ps]) => {
                const f = filmsById.get(filmId)
                return (
                  <div key={filmId} className="mt-2">
                    <p className="text-sm font-semibold text-muted">{f ? `${filmTitle(f)}, ${shortDate(f.date)}` : 'Film'}</p>
                    <ul>
                      {ps.map((p) => (
                        <li key={p.id}>
                          <button type="button" onClick={() => watch(filmId, p.id)} className="flex min-h-12 w-full items-center gap-3 border-b border-line py-1.5 pr-2 text-left hover:bg-surface-2" data-testid="tell-play">
                            <Jersey n={p.index + 1} size="sm" tone="quiet" />
                            <span className="w-28 shrink-0 font-jersey text-lg">{downDistance(p.tags) ?? '–'}</span>
                            <span className="min-w-0 flex-1 truncate text-sm">
                              {[p.tags.formation, p.tags.concept ? CONCEPT_LABEL[p.tags.concept] : p.tags.playType ? PLAYTYPE_LABEL[p.tags.playType] : null, p.tags.direction ? { L: 'left', M: 'middle', R: 'right' }[p.tags.direction] : null].filter(Boolean).join(', ')}
                            </span>
                            <span className="shrink-0 text-right font-jersey text-lg">{gainLabel(p.tags.gain) ?? (p.tags.result ? RESULT_LABEL[p.tags.result] : '')}</span>
                          </button>
                        </li>
                      ))}
                    </ul>
                  </div>
                )
              })}
            </div>
          </motion.div>
        )}
      </AnimatePresence>
    </li>
  )
}

/** Rate as a slanted bar, with a tick where "no tendency" would be. */
function RateBar({ rate, baseline, direction }: { rate: number; baseline: number; direction: boolean }) {
  return (
    <span className="mt-2 flex max-w-md items-center gap-2" aria-hidden>
      <span className="relative h-2.5 flex-1 -skew-x-12 bg-surface-2">
        <span className="absolute inset-y-0 left-0 bg-primary" style={{ width: `${rate * 100}%` }} />
        <span className="absolute -inset-y-1 w-0.5 bg-ink" style={{ left: `${baseline * 100}%` }} />
      </span>
      <span className="w-24 text-xs text-muted">{direction ? 'coin flip 50%' : `usual ${pctTxt(baseline)}`}</span>
    </span>
  )
}

export const Early = () => <span className="inline-block -skew-x-12 border border-secondary-text px-1.5 text-xs font-semibold whitespace-nowrap text-secondary-text"><span className="inline-block skew-x-12">Early read</span></span>

// ------------------------------------------------------------------ coverage

function Coverage({ report }: { report: ScoutingReport }) {
  const items: [string, number][] = [
    ['Formation', report.coverage.formation], ['Personnel', report.coverage.personnel], ['Motion', report.coverage.motion], ['Backfield', report.coverage.backfield],
    ['Concept', report.coverage.concept], ['Direction', report.coverage.direction], ['Hash', report.coverage.hash], ['Field position', report.coverage.yardLine],
  ]
  const thin = items.filter(([, v]) => v / report.total < 0.5).map(([k]) => k.toLowerCase())
  return (
    <section className="mt-6" aria-label="What's tagged" data-testid="coverage">
      <div className="flex flex-wrap gap-x-5 gap-y-2">
        {items.map(([k, v]) => (
          <span key={k} className="flex items-center gap-2 text-sm">
            <span className="font-semibold">{k}</span>
            <span className="relative h-2 w-12 -skew-x-12 bg-surface-2"><span className="absolute inset-y-0 left-0 bg-ink" style={{ width: `${(v / report.total) * 100}%` }} /></span>
            <span className="font-jersey text-muted">{v}</span>
          </span>
        ))}
      </div>
      {thin.length > 0 && <p className="mt-2 text-sm text-muted">Tag {thin.join(', ')} on more plays to unlock tells about them.</p>}
    </section>
  )
}

// ------------------------------------------------------------------ tables

function SectionHead({ title, note }: { title: string; note?: string }) {
  return (
    <div className="flex flex-wrap items-end gap-x-4 gap-y-1">
      <h2 className="relative px-5 py-1.5 font-display text-3xl text-on-primary"><span aria-hidden className="absolute inset-0 -skew-x-12 bg-primary" /><span className="relative">{title}</span></h2>
      {note && <p className="pb-1 text-sm text-muted">{note}</p>}
    </div>
  )
}

/**
 * A broadcast stat table: team-color header slab, hash-rule under it, rows split by lines.
 * Laptop: every column side by side. iPad and narrower: the first three columns, with the
 * rest tucked under each row, labelled, so nothing scrolls sideways.
 */
const SheetCols = createContext<ReactNode[]>([])

function Sheet({ title, cols, children, testId, empty }: { title: string; cols: ReactNode[]; children: ReactNode; testId: string; empty?: string }) {
  const lg = `minmax(8rem,1.3fr) 3.5rem minmax(9rem,2fr) ${cols.slice(3).map(() => 'minmax(6rem,1fr)').join(' ')}`
  return (
    <section className="mt-12" aria-label={title} data-testid={testId}>
      <SectionHead title={title} />
      {empty ? <p className="mt-3 text-muted">{empty}</p> : (
        <div className="mt-2" role="table" aria-label={title} style={{ ['--cols-lg' as string]: lg }}>
          <div role="row" className="grid grid-cols-[minmax(7rem,1fr)_3.5rem_minmax(10rem,1.6fr)] items-end gap-3 px-2 pb-1 text-sm font-semibold text-muted lg:grid-cols-[var(--cols-lg)]">
            {cols.map((c, i) => <span role="columnheader" key={i} className={i >= 3 ? 'hidden lg:block' : ''}>{c}</span>)}
          </div>
          <HashRule />
          <SheetCols.Provider value={cols}>{children}</SheetCols.Provider>
        </div>
      )}
    </section>
  )
}

function Row({ cells, total, hot }: { cells: ReactNode[]; total?: boolean; hot?: boolean }) {
  const cols = useContext(SheetCols)
  return (
    <div role="row" className={`relative grid min-h-13 grid-cols-[minmax(7rem,1fr)_3.5rem_minmax(10rem,1.6fr)] items-center gap-x-3 gap-y-1 border-b border-line px-2 py-2 lg:grid-cols-[var(--cols-lg)] ${total ? 'bg-surface-2' : ''}`}>
      {hot && <span aria-hidden className="absolute inset-y-0 left-0 w-1 bg-secondary" />}
      {cells.slice(0, 3).map((c, i) => <div role="cell" key={i} className="min-w-0">{c}</div>)}
      <div className="col-span-3 flex flex-wrap gap-x-6 gap-y-1 lg:contents">
        {cells.slice(3).map((c, i) => (
          <div role="cell" key={i} className="flex min-w-0 items-baseline gap-2">
            <span className="text-sm text-muted lg:hidden">{cols[i + 3]}</span>{c}
          </div>
        ))}
      </div>
    </div>
  )
}

/** Compact table for one dimension: label, plays, run/pass, top concept. */
function MiniSheet({ title, rows, testId, empty }: { title: string; rows: Breakdown[]; testId: string; empty: string }) {
  return (
    <section className="mt-12 min-w-0" aria-label={title} data-testid={testId}>
      <SectionHead title={title} />
      {rows.length === 0 ? <p className="mt-3 text-muted">{empty}</p> : (
        <div className="mt-2" role="table" aria-label={title}>
          <div role="row" className="grid grid-cols-[minmax(6rem,1.2fr)_3rem_minmax(7rem,1.6fr)_minmax(5rem,1fr)] items-end gap-3 px-2 pb-1 text-sm font-semibold text-muted">
            <span role="columnheader">{title}</span><span role="columnheader">Plays</span><span role="columnheader"><RPHead /></span><span role="columnheader">Top concept</span>
          </div>
          <HashRule />
          {rows.map((r) => (
            <div key={r.key} role="row" className="grid min-h-12 grid-cols-[minmax(6rem,1.2fr)_3rem_minmax(7rem,1.6fr)_minmax(5rem,1fr)] items-center gap-3 border-b border-line px-2 py-1.5">
              <b role="cell" className="min-w-0 font-semibold">{r.label}</b>
              <span role="cell"><Num s={r.split} /></span>
              <span role="cell"><RunPass s={r.split} /></span>
              <span role="cell" className="min-w-0"><TopConcept s={r.split} /></span>
            </div>
          ))}
        </div>
      )}
    </section>
  )
}

const RPHead = () => (
  <span className="flex items-center gap-3">
    <span className="flex items-center gap-1.5"><span className="size-3 -skew-x-12 bg-primary" />Run</span>
    <span className="flex items-center gap-1.5"><span className="size-3 -skew-x-12 bg-ink" />Pass</span>
  </span>
)

const Num = ({ s }: { s: Split }) => (
  <span className="flex flex-col items-start">
    <span className="font-jersey text-2xl leading-none">{s.n}</span>
    {s.early && <span className="text-[11px] font-semibold text-secondary-text">early</span>}
  </span>
)

const TopConcept = ({ s }: { s: Split }) => {
  const c = s.concepts[0]
  if (!c) return <span className="text-muted">–</span>
  return <span className="text-sm whitespace-nowrap" title={`${c.n} of ${s.n}`}><b className="font-semibold">{CONCEPT_LABEL[c.concept]}</b> <span className="font-jersey text-muted">{c.n}</span></span>
}

const Fav = ({ name, n }: { name?: string; n?: number }) => (name ? <span className="text-sm"><b className="font-semibold">{name}</b> <span className="text-muted">{n}</span></span> : <span className="text-muted">–</span>)

function StrengthCell({ field, boundary }: { field: number; boundary: number }) {
  const n = field + boundary
  if (!n) return <span className="text-muted">–</span>
  return <span className="text-sm"><b className="font-jersey text-xl">{pctTxt(field / n)}</b> <span className="text-muted">{field} of {n}</span></span>
}

/** Run share vs pass share as one slanted bar, numbers on each end. RPOs sit in the gap. */
export function RunPass({ s }: { s: Split }) {
  if (!s.n) return <span className="text-muted">–</span>
  return (
    <div className="flex items-center gap-2" aria-label={`${pctTxt(s.runPct)} run, ${pctTxt(s.passPct)} pass${s.rpo ? `, ${s.rpo} RPO` : ''}`}>
      <span className="w-10 text-right font-jersey text-lg">{pctTxt(s.runPct)}</span>
      <span className="flex h-4 flex-1 -skew-x-12 overflow-hidden bg-surface-2">
        <span className="h-full bg-primary" style={{ width: `${s.runPct * 100}%` }} />
        <span className="ml-auto h-full bg-ink" style={{ width: `${s.passPct * 100}%` }} />
      </span>
      <span className="w-10 font-jersey text-lg">{pctTxt(s.passPct)}</span>
    </div>
  )
}
