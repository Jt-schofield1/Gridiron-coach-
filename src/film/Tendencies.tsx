import { useLiveQuery } from 'dexie-react-hooks'
import { ArrowLeft, BarChart3 } from 'lucide-react'
import { useMemo, type ReactNode } from 'react'
import { db } from '../data/db'
import { Button, HashRule, Jersey, Segmented } from '../ui/kit'
import { tendencies, type Split } from './ai/tendencies'
import { toTagged, topFormationBySituation } from './analysis'
import type { Go } from './FilmRoom'
import { HASH_LABEL } from './model'

const RP_HEAD = (
  <span className="flex items-center gap-3">
    <span className="flex items-center gap-1.5"><span className="size-3 -skew-x-12 bg-primary" />Run</span>
    <span className="flex items-center gap-1.5"><span className="size-3 -skew-x-12 bg-ink" />Pass</span>
  </span>
)
const pctTxt = (v: number) => `${Math.round(v * 100)}%`

/** Opponent scouting report: a broadcast stat sheet built from coach-confirmed tags only. */
export default function Tendencies({ opponent, go }: { opponent: string | null; go: Go }) {
  const data = useLiveQuery(async () => {
    const films = (await db.films.toArray()).filter((f) => f.type !== 'practice' && f.opponent.trim())
    const opponents = [...new Set(films.map((f) => f.opponent.trim()))].sort()
    const opp = opponent && opponents.includes(opponent) ? opponent : opponents[0] ?? null
    const ids = films.filter((f) => f.opponent.trim() === opp).map((f) => f.id)
    const plays = ids.length ? await db.filmPlays.where('filmId').anyOf(ids).toArray() : []
    return { opponents, opp, films: ids.length, plays }
  }, [opponent])

  const tagged = useMemo(() => toTagged(data?.plays ?? []), [data])
  const report = useMemo(() => tendencies(tagged, 3), [tagged])
  const topByDD = useMemo(() => topFormationBySituation(tagged), [tagged])
  if (!data) return null
  const { opponents, opp, plays } = data

  return (
    <div className="min-h-full" data-testid="tendencies">
      <div className="mx-auto max-w-6xl px-5 pb-24 pt-6 md:px-10 md:pt-10">
        <Button variant="ghost" onClick={() => go({})} className="-ml-3"><ArrowLeft className="size-5" />Film room</Button>
        <header className="mt-2 flex flex-wrap items-end gap-x-6 gap-y-4">
          <div className="relative -ml-3 bg-primary py-4 pr-14 pl-6 text-on-primary [clip-path:polygon(0_0,100%_0,calc(100%-32px)_100%,0_100%)]">
            <p className="font-semibold">Tendencies</p>
            <h1 className="font-display text-5xl md:text-6xl">{opp ?? 'No opponent yet'}</h1>
          </div>
          <dl className="flex flex-wrap">
            {[['Tagged', report.total], ['Plays on film', plays.length], ['Films', data.films]].map(([k, v], i) => (
              <div key={k} className={`flex items-baseline gap-2 border-y border-line py-2 pr-6 pl-5 first:border-l last:border-r -skew-x-12 ${i % 2 ? 'bg-surface-2' : 'bg-surface'}`}>
                <dd className="skew-x-12 font-jersey text-3xl">{v}</dd><dt className="skew-x-12 font-semibold text-muted">{k}</dt>
              </div>
            ))}
          </dl>
        </header>
        {opponents.length > 1 && (
          <div className="mt-6"><Segmented label="Opponent" value={opp ?? ''} onChange={(o) => go({ view: 'tendencies', opp: o })} options={opponents.map((o) => ({ id: o, label: o }))} /></div>
        )}
        <p className="mt-4 max-w-2xl text-muted">Built from plays you tagged with down, distance and play type. AI suggestions only count once you confirm them.</p>

        {report.total === 0 ? (
          <div className="cut mt-8 border-t-4 border-primary bg-surface px-8 py-10">
            <BarChart3 className="size-10 text-muted" />
            <h2 className="mt-3 font-display text-5xl">Tag a few plays to start the sheet</h2>
            <p className="mt-2 max-w-lg text-muted">{opp ? `Open ${opp} film, set down, distance and run or pass on each play, and the tendencies fill in here as you go.` : 'Add scouting film of an opponent and tag their plays.'}</p>
            {opp && <div className="mt-6"><Button variant="line" onClick={() => go({})}>Go to film</Button></div>}
          </div>
        ) : (
          <>
            {report.callouts.length > 0 && (
              <section className="mt-10" aria-label="Key tendencies">
                <h2 className="font-display text-4xl">What jumps out</h2>
                <ol className="mt-3">
                  {report.callouts.slice(0, 5).map((c, i) => (
                    <li key={c} className="flex min-h-14 items-center gap-4 border-b border-line py-2">
                      <Jersey n={i + 1} size="sm" />
                      <span className="text-lg font-semibold">{c}</span>
                    </li>
                  ))}
                </ol>
              </section>
            )}

            <Sheet title="Down and distance" cols={['Situation', 'Plays', RP_HEAD, 'Avg gain', 'Top formation']} testId="tend-dd">
              {report.byDownDistance.map((d) => (
                <Row key={d.key} cells={[<b className="font-jersey text-xl">{d.key}</b>, <Num v={d.split.n} />, <RunPass s={d.split} />, <Gain s={d.split} />, <span>{topByDD.get(d.key) ?? '–'}</span>]} />
              ))}
              <Row total cells={[<b className="font-jersey text-xl">All downs</b>, <Num v={report.overall.n} />, <RunPass s={report.overall} />, <Gain s={report.overall} />, <span>{report.byFormation[0]?.formation ?? '–'}</span>]} />
            </Sheet>

            <Sheet title="Formations" cols={['Formation', 'Plays', RP_HEAD, 'Share', 'Avg gain']} testId="tend-formation">
              {report.byFormation.map((f) => (
                <Row key={f.formation} cells={[<b className="font-semibold">{f.formation}</b>, <Num v={f.n} />, <RunPass s={f.split} />, <Share v={f.pct} />, <Gain s={f.split} />]} />
              ))}
              {tagged.some((t) => !t.formation) && <p className="py-2 text-sm text-muted">{tagged.filter((t) => !t.formation).length} tagged {tagged.filter((t) => !t.formation).length === 1 ? 'play has' : 'plays have'} no formation yet.</p>}
            </Sheet>

            <Sheet title="Hash" cols={['Ball on', 'Plays', RP_HEAD, 'Went left', 'Middle', 'Went right']} testId="tend-hash">
              {report.byHash.map((h) => (
                <Row key={h.hash} cells={[<b className="font-semibold">{HASH_LABEL[h.hash]}</b>, <Num v={h.split.n} />, <RunPass s={h.split} />,
                  ...(['L', 'M', 'R'] as const).map((k) => <span className="font-jersey text-xl">{h.directionPct ? pctTxt(h.directionPct[k]) : '–'}</span>)]} />
              ))}
              {report.byHash.length === 0 && <p className="py-3 text-muted">Tag the hash on plays to see where they go from each one.</p>}
            </Sheet>
          </>
        )}
      </div>
    </div>
  )
}


/** A broadcast stat table: team-color header slab, hash-rule under it, rows split by lines. */
function Sheet({ title, cols, children, testId }: { title: string; cols: ReactNode[]; children: ReactNode; testId: string }) {
  const grid = { gridTemplateColumns: `minmax(9rem,1.3fr) 4.5rem minmax(10rem,2fr) ${cols.slice(3).map(() => 'minmax(5.5rem,1fr)').join(' ')}` }
  return (
    <section className="mt-12" aria-label={title} data-testid={testId}>
      <div className="flex items-end gap-4">
        <h2 className="relative px-5 py-1.5 font-display text-3xl text-on-primary"><span aria-hidden className="absolute inset-0 -skew-x-12 bg-primary" /><span className="relative">{title}</span></h2>
      </div>
      <div className="mt-2 overflow-x-auto">
        <div className="min-w-[44rem]" role="table" aria-label={title}>
          <div role="row" className="grid items-end gap-4 px-2 pb-1 text-sm font-semibold text-muted" style={grid}>
            {cols.map((c, i) => <span role="columnheader" key={i}>{c}</span>)}
          </div>
          <HashRule />
          <div style={{ ['--cols' as string]: grid.gridTemplateColumns }}>{children}</div>
        </div>
      </div>
    </section>
  )
}

function Row({ cells, total }: { cells: ReactNode[]; total?: boolean }) {
  return (
    <div role="row" className={`grid min-h-13 items-center gap-4 border-b border-line px-2 py-2 ${total ? 'bg-surface-2' : ''}`} style={{ gridTemplateColumns: 'var(--cols)' }}>
      {cells.map((c, i) => <div role="cell" key={i} className="min-w-0">{c}</div>)}
    </div>
  )
}

const Num = ({ v }: { v: number }) => <span className="font-jersey text-2xl">{v}</span>
const Share = ({ v }: { v: number }) => <span className="font-jersey text-xl">{pctTxt(v)}</span>
const Gain = ({ s }: { s: Split }) => <span className="font-jersey text-xl">{s.avgGain === null ? '–' : s.avgGain > 0 ? `+${s.avgGain}` : s.avgGain}</span>

/** Run share vs pass share as one slanted bar, numbers on each end. */
function RunPass({ s }: { s: Split }) {
  if (!s.run && !s.pass) return <span className="text-muted">–</span>
  return (
    <div className="flex items-center gap-2" aria-label={`${pctTxt(s.runPct)} run, ${pctTxt(s.passPct)} pass`}>
      <span className="w-11 text-right font-jersey text-lg">{pctTxt(s.runPct)}</span>
      <span className="flex h-4 flex-1 -skew-x-12 overflow-hidden bg-surface-2">
        <span className="h-full bg-primary" style={{ width: `${s.runPct * 100}%` }} />
        <span className="h-full bg-ink" style={{ width: `${s.passPct * 100}%` }} />
      </span>
      <span className="w-11 font-jersey text-lg">{pctTxt(s.passPct)}</span>
    </div>
  )
}
