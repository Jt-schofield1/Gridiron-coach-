import { useLayoutEffect, useRef, type ReactNode } from 'react'
import { createPortal } from 'react-dom'
import { useApp } from '../../app/store'
import { applyTheme, buildTeamTheme } from '../../theme/teamTheme'
import { filmTitle, isoDate, shortDate, type Film } from '../model'
import { HashField } from './HashField'
import type { Breakdown, ScoutingReport, Split } from './patterns'
import './print.css'
import { CONCEPT_LABEL, FIELD_ZONE_RANGE, PERSONNEL, type FieldZone } from './vocab'

const pct = (v: number) => `${Math.round(v * 100)}%`

/**
 * The hand-out: a two-page scouting sheet that only exists in print
 * (window.print). Always printed on the light palette of the team's colors,
 * so a dark-mode screen still prints on paper.
 */
export default function ScoutPrint({ opponent, report, films }: { opponent: string; report: ScoutingReport; films: Film[] }) {
  const ref = useRef<HTMLDivElement>(null)
  const team = useApp((s) => s.team)
  useLayoutEffect(() => {
    if (ref.current && team) applyTheme(buildTeamTheme(team.colors, 'light'), ref.current)
  }, [team])
  const fav = (key: string) => report.situations.find((s) => s.key === key)?.favorites[0]

  return createPortal(
    <div ref={ref} className="scout-print" data-testid="scout-print">
      {/* page 1 */}
      <header className="flex items-stretch">
        <div className="bg-primary py-2 pr-10 pl-4 text-on-primary [clip-path:polygon(0_0,100%_0,calc(100%-18px)_100%,0_100%)]">
          <p className="text-[9pt] font-semibold">Scouting report{team ? `: ${team.school}` : ''}</p>
          <h1 className="font-display text-[30pt]">{opponent}</h1>
        </div>
        <div className="ml-auto flex flex-col justify-end text-right text-[8.5pt]">
          <span><b className="font-jersey text-[13pt]">{report.total}</b> tagged plays from {films.length} {films.length === 1 ? 'film' : 'films'}</span>
          <span className="text-muted">{films.map((f) => shortDate(f.date)).join(', ')}</span>
          <span className="text-muted">Printed {shortDate(isoDate(Date.now()))}</span>
        </div>
      </header>
      <div className="hash-rule mt-1" />

      <section className="sp-keep mt-3">
        <H>What to look for</H>
        {report.lookFor.length ? (
          <ol className="mt-1 grid grid-cols-2 gap-x-5">
            {report.lookFor.map((t, i) => (
              <li key={t.id} className="sp-keep flex gap-2 border-b border-line py-1.5">
                <span className={`cut-sm grid h-6 w-7 shrink-0 place-items-center font-jersey text-[11pt] ${t.early ? 'bg-surface-2 text-ink' : 'bg-primary text-on-primary'}`}>{i + 1}</span>
                <span className="min-w-0">
                  <b className="block font-semibold">{t.look.split(':')[0]}</b>
                  <span>{t.text}</span>
                  <span className="text-muted"> ({t.family === 'direction' ? 'coin flip 50%' : `usual ${pct(t.baseline)}`}){t.early ? ', early read' : ''}</span>
                </span>
              </li>
            ))}
          </ol>
        ) : <p className="mt-1 text-muted">Nothing stands out from chance yet. Tag more plays.</p>}
      </section>

      <section className="sp-keep mt-3">
        <H>Down and distance</H>
        <T head={['Situation', 'Plays', 'Run', 'Pass', 'Top concept', 'Favorite play']} widths="1.1fr .5fr .5fr .5fr 1.3fr 2fr">
          {report.byDownDistance.map((d) => (
            <TR key={d.key} cells={[<b className="font-jersey text-[10.5pt]">{d.label}</b>, <N s={d.split} />, pct(d.split.runPct), pct(d.split.passPct), <C s={d.split} />, fav(d.key) ? `${fav(d.key)!.name} (${fav(d.key)!.n})` : '–']} />
          ))}
          <TR total cells={[<b>All downs</b>, <N s={report.overall} />, pct(report.overall.runPct), pct(report.overall.passPct), <C s={report.overall} />, '']} />
        </T>
      </section>

      {report.byZone.length > 0 && (
        <section className="sp-keep mt-3">
          <H>Field zone</H>
          <T head={['Zone', 'Plays', 'Run', 'Pass', 'Top concept', 'Favorite play']} widths="1.6fr .5fr .5fr .5fr 1.3fr 2fr">
            {report.byZone.map((z) => {
              const f = fav(`zone:${z.key}`) ?? (z.split.formations[0] ? { name: z.split.formations[0].name, n: z.split.formations[0].n } : undefined)
              return <TR key={z.key} cells={[<span><b>{z.label}</b> <span className="text-muted">{FIELD_ZONE_RANGE[z.key as FieldZone]}</span></span>, <N s={z.split} />, pct(z.split.runPct), pct(z.split.passPct), <C s={z.split} />, f ? `${f.name} (${f.n})` : '–']} />
            })}
          </T>
        </section>
      )}

      {/* page 2 */}
      <div className="sp-page-break" />
      <section className="sp-keep">
        <H>Formations</H>
        <T head={['Formation', 'Plays', 'Pers.', 'Run', 'Pass', 'Top concept', 'Strength to field']} widths="1.6fr .5fr .5fr .5fr .5fr 1.4fr 1.1fr">
          {report.formations.map((f) => {
            const sn = f.strength.field + f.strength.boundary
            return <TR key={f.formation} cells={[<b>{f.formation}</b>, <N s={f.split} />, f.personnel ?? '–', pct(f.split.runPct), pct(f.split.passPct), <C s={f.split} />, sn ? `${f.strength.field} of ${sn}` : '–']} />
          })}
        </T>
      </section>

      <div className="mt-3 grid grid-cols-3 gap-x-4">
        <Mini title="Personnel" rows={[...report.byPersonnel].sort((a, b) => PERSONNEL.indexOf(a.key as never) - PERSONNEL.indexOf(b.key as never))} />
        <Mini title="Motion" rows={report.byMotion} />
        <Mini title="Backfield" rows={report.byBackfield} />
      </div>

      <section className="sp-keep mt-3">
        <H>By the hash</H>
        <div className="mt-1 grid grid-cols-3 gap-x-4">
          {report.hashColumns.map((c) => (
            <div key={c.hash} className="min-w-0">
              <p className="font-semibold">{c.hash === 'L' ? 'Left hash' : c.hash === 'R' ? 'Right hash' : 'Middle'} <span className="font-jersey">{c.n}</span> <span className="text-muted">plays, run {pct(c.split.runPct)}</span></p>
              <div className="mt-0.5 border border-line"><HashField col={c} compact /></div>
              {c.formations.slice(0, 2).map((f) => (
                <p key={f.name} className="truncate text-[8pt]"><b>{f.name}</b> {f.n}{c.hash !== 'M' && f.toField + f.toBoundary > 0 ? <span className="text-muted">, strength to field {f.toField} of {f.toField + f.toBoundary}</span> : null}</p>
              ))}
            </div>
          ))}
        </div>
      </section>

      <p className="mt-3 border-t border-line pt-1 text-[7.5pt] text-muted">
        Built only from plays the staff tagged and confirmed ({films.map((f) => filmTitle(f)).filter((v, i, a) => a.indexOf(v) === i).join(', ')}). Percentages are of tagged plays; RPOs count as neither run nor pass.
        A tell must beat what shuffled, patternless data produces by chance. Early read means fewer than 5 plays.
      </p>
    </div>,
    document.body,
  )
}

const H = ({ children }: { children: ReactNode }) => (
  <h2 className="relative inline-block px-3 py-0.5 font-display text-[15pt] text-on-primary"><span aria-hidden className="absolute inset-0 -skew-x-12 bg-primary" /><span className="relative">{children}</span></h2>
)

function T({ head, widths, children }: { head: string[]; widths: string; children: ReactNode }) {
  return (
    <div className="mt-1" style={{ ['--cols' as string]: widths }}>
      <div className="grid gap-2 border-b-2 border-ink px-1 pb-0.5 text-[8pt] font-semibold text-muted" style={{ gridTemplateColumns: 'var(--cols)' }}>
        {head.map((h) => <span key={h}>{h}</span>)}
      </div>
      {children}
    </div>
  )
}

function TR({ cells, total }: { cells: ReactNode[]; total?: boolean }) {
  return (
    <div className={`grid items-baseline gap-2 border-b border-line px-1 py-[3px] ${total ? 'bg-surface-2' : ''}`} style={{ gridTemplateColumns: 'var(--cols)' }}>
      {cells.map((c, i) => <span key={i} className="min-w-0 truncate">{c}</span>)}
    </div>
  )
}

const N = ({ s }: { s: Split }) => <span><b className="font-jersey">{s.n}</b>{s.early && <span className="text-[7pt] text-secondary-text"> early</span>}</span>
const C = ({ s }: { s: Split }) => (s.concepts[0] ? <span>{CONCEPT_LABEL[s.concepts[0].concept]} <span className="text-muted">{s.concepts[0].n}</span></span> : <span className="text-muted">–</span>)

function Mini({ title, rows }: { title: string; rows: Breakdown[] }) {
  return (
    <section className="sp-keep min-w-0">
      <H>{title}</H>
      <T head={['', 'Plays', 'Run', 'Pass']} widths="1.6fr .6fr .6fr .6fr">
        {rows.length ? rows.map((r) => <TR key={r.key} cells={[<b>{r.label}</b>, <N s={r.split} />, pct(r.split.runPct), pct(r.split.passPct)]} />) : <p className="py-1 text-muted">Not tagged</p>}
      </T>
    </section>
  )
}
