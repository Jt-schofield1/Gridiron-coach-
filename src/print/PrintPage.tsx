/**
 * Game-day print sheets: depth chart, roster and call list, at /print/:kind. The page on screen is
 * the paper: black ink on white, no fills a printer would waste toner on, injuries as words rather
 * than color. A toolbar (screen only) picks the level or plays and opens the browser's print dialog,
 * which on an iPad is also "Save to Files" as a PDF. Works offline: everything comes from the device.
 */
import { useLiveQuery } from 'dexie-react-hooks'
import { ChevronLeft, Printer } from 'lucide-react'
import { useEffect, useState, type ReactNode } from 'react'
import { Navigate, useNavigate, useParams, useSearchParams } from 'react-router'
import { useApp } from '../app/store'
import { useDocumentTitle } from '../app/useDocumentTitle'
import { db } from '../data/db'
import { LEVELS, teamName } from '../data/labels'
import { defaultLevel } from '../data/level'
import { LEVEL_ORDER, type Level, type Player } from '../data/types'
import { Button, Segmented, Slab } from '../ui/kit'
import { allTags } from '../playbook/plays'
import { STATUS_MARK, callGroups, depthSections, rosterRows, type RosterSort } from './sheets'

type Kind = 'depth' | 'roster' | 'calls'
const TITLE: Record<Kind, string> = { depth: 'Depth chart', roster: 'Roster', calls: 'Call sheet' }
const BACK: Record<Kind, string> = { depth: '/depth', roster: '/roster', calls: '/playbook' }
const LV = (l: Level) => LEVELS.find((x) => x.id === l)!.label

export default function PrintPage() {
  const kind = (useParams().kind ?? 'depth') as Kind
  const team = useApp((s) => s.team)!
  const nav = useNavigate()
  const [q, setQ] = useSearchParams()
  const set = (k: string, v: string) => setQ((p) => { const n = new URLSearchParams(p); n.set(k, v); return n }, { replace: true })
  const levels = LEVEL_ORDER.filter((l) => team.levels.includes(l))
  const lvParam = q.get('level') as Level | 'all' | null
  const level: Level | 'all' = lvParam === 'all' && kind === 'roster' ? 'all' : lvParam && levels.includes(lvParam as Level) ? lvParam as Level : defaultLevel(team.levels)
  const tag = q.get('tag') ?? 'all'
  const sort = (q.get('sort') ?? 'number') as RosterSort
  const [date] = useState(() => new Date().toLocaleDateString(undefined, { weekday: 'short', month: 'short', day: 'numeric', year: 'numeric' }))
  const players = useLiveQuery(() => db.players.toArray(), [])
  const charts = useLiveQuery(() => db.depth.toArray(), [])
  const plays = useLiveQuery(() => db.plays.toArray(), [])
  useDocumentTitle(`${TITLE[kind] ?? 'Print'}${level !== 'all' && kind !== 'calls' && levels.length > 1 ? `, ${LV(level)}` : ''}`)
  // ?auto=1 (from a "Print" button) opens the print dialog once the sheet is drawn
  const ready = !!players && !!charts && !!plays
  useEffect(() => {
    if (!ready || q.get('auto') !== '1') return
    set('auto', '0')
    const t = setTimeout(() => window.print(), 300)
    return () => clearTimeout(t)
  }, [ready]) // eslint-disable-line react-hooks/exhaustive-deps

  // an old or mistyped link (/print/playbook) lands on a real sheet instead of a blank page
  if (!(kind in TITLE)) return <Navigate to={/play|call/.test(kind) ? '/print/calls' : '/print/depth'} replace />
  if (!ready) return null
  const tags = allTags(plays)
  const shown = kind === 'calls' && tag !== 'all' ? plays.filter((p) => p.tags.includes(tag)) : plays
  const sub = [kind !== 'calls' && level !== 'all' && levels.length > 1 ? LV(level) : kind === 'roster' && levels.length > 1 ? 'All levels' : null, kind === 'calls' && tag !== 'all' ? `Tag: ${tag}` : null, date].filter(Boolean).join(', ')

  return (
    <div className="min-h-full bg-surface-2 print:bg-transparent">
      <header className="sticky top-0 z-10 flex flex-wrap items-center gap-x-4 gap-y-2 border-b border-line bg-surface px-3 py-2 print:hidden sm:px-5">
        <Button onClick={() => (window.history.state?.idx > 0 ? nav(-1) : nav(BACK[kind]))} aria-label="Back"><ChevronLeft size={20} />Back</Button>
        <h1 className="mr-auto font-display text-3xl">Print {TITLE[kind].toLowerCase()}</h1>
        {kind !== 'calls' && (levels.length > 1 || kind === 'roster') && (
          <Segmented label="Level" value={level} onChange={(v) => set('level', v)}
            options={[...levels.map((l) => ({ id: l as Level | 'all', label: LV(l) })), ...(kind === 'roster' && levels.length > 1 ? [{ id: 'all' as const, label: 'All' }] : [])]} />
        )}
        {kind === 'roster' && (
          <Segmented label="Sort by" value={sort} onChange={(v) => set('sort', v)} options={[{ id: 'number', label: 'Number' }, { id: 'name', label: 'Name' }, { id: 'position', label: 'Position' }]} />
        )}
        {kind === 'calls' && tags.length > 0 && (
          <label className="flex items-center gap-2 font-semibold">
            Plays
            <select value={tag} onChange={(e) => set('tag', e.target.value)} className="min-h-11 border-b-2 border-line bg-transparent px-1 font-semibold">
              <option value="all">Every play</option>
              {tags.map((t) => <option key={t} value={t}>Tagged {t}</option>)}
            </select>
          </label>
        )}
        <Slab onClick={() => window.print()} data-testid="print-now"><Printer size={18} />Print</Slab>
      </header>

      {/* the sheet: .paper swaps the theme for the print palette (white paper, black ink), on screen and on paper */}
      <main className="paper mx-auto my-6 w-full max-w-[8.5in] bg-bg p-[0.45in] text-ink slab-shadow print:my-0 print:max-w-none print:p-0 print:shadow-none" data-testid="print-sheet" data-kind={kind}>
        <div className="flex items-end justify-between gap-4 border-b-2 border-ink pb-1.5">
          <div className="min-w-0">
            <p className="text-[11pt] font-semibold">{teamName(team)}</p>
            <h2 className="font-display text-[26pt] leading-none">{TITLE[kind]}</h2>
          </div>
          <p className="shrink-0 text-right text-[9pt]">{sub}</p>
        </div>
        {kind === 'depth' && level !== 'all' && <Depth level={level} players={players} charts={charts} />}
        {kind === 'roster' && <Roster players={rosterRows(players, level, sort)} multi={level === 'all'} />}
        {kind === 'calls' && <Calls groups={callGroups(shown)} />}
      </main>
    </div>
  )
}

function Empty({ children }: { children: ReactNode }) {
  return <p className="mt-6 text-[11pt]">{children}</p>
}

function Depth({ level, players, charts }: { level: Level; players: Player[]; charts: Parameters<typeof depthSections>[0] }) {
  const sections = depthSections(charts, players, level)
  if (!sections.some((s) => s.lines.some((l) => l.players.length))) return <Empty>Nobody is on the depth chart at this level yet.</Empty>
  return (
    <div className="mt-3 grid gap-y-4">
      {sections.map((s) => (
        <section key={s.side} className="break-inside-avoid">
          <h3 className="font-display text-[15pt]">{s.title}</h3>
          <table className="w-full table-fixed border-collapse text-[10pt] leading-tight">
            <colgroup><col className="w-[0.75in]" />{Array.from({ length: s.deepest }, (_, i) => <col key={i} />)}</colgroup>
            <thead>
              <tr className="border-b border-ink text-left text-[8pt]">
                <th className="py-0.5 font-semibold">Spot</th>
                {Array.from({ length: s.deepest }, (_, i) => <th key={i} className="py-0.5 pl-1 font-semibold">{['1st', '2nd', '3rd'][i] ?? `${i + 1}th`}</th>)}
              </tr>
            </thead>
            <tbody>
              {s.lines.map((l) => (
                <tr key={l.slot} className="border-b border-ink/40">
                  <th scope="row" className="py-1 text-left font-bold">{l.slot}</th>
                  {Array.from({ length: s.deepest }, (_, i) => {
                    const c = l.players[i]
                    return (
                      <td key={i} className={`py-1 pl-1 align-top ${i === 0 ? 'font-bold' : ''}`}>
                        {c && <span className="block">
                          {c.number !== undefined && <span className="font-jersey">{c.number} </span>}{c.name}
                          {STATUS_MARK[c.status] && <span className="ml-1 border border-ink px-0.5 text-[7pt] font-bold uppercase">{STATUS_MARK[c.status]}</span>}
                        </span>}
                      </td>
                    )
                  })}
                </tr>
              ))}
            </tbody>
          </table>
        </section>
      ))}
    </div>
  )
}

function Roster({ players, multi }: { players: Player[]; multi: boolean }) {
  if (!players.length) return <Empty>Nobody on the roster at this level yet.</Empty>
  const hasHW = players.some((p) => p.height || p.weight)
  return (
    <table className="mt-3 w-full border-collapse text-[10pt] leading-tight">
      <thead>
        <tr className="border-b border-ink text-left text-[8.5pt]">
          <th className="w-[0.45in] py-1 pr-2 text-right font-semibold">No.</th>
          <th className="py-1 font-semibold">Name</th>
          <th className="py-1 font-semibold">Positions</th>
          <th className="w-[0.55in] py-1 font-semibold">Grade</th>
          {multi && <th className="py-1 font-semibold">Level</th>}
          {hasHW && <th className="py-1 font-semibold">Ht / Wt</th>}
          <th className="py-1 font-semibold">Status</th>
        </tr>
      </thead>
      <tbody>
        {players.map((p) => (
          <tr key={p.id} className="break-inside-avoid border-b border-ink/30">
            <td className="py-[3px] pr-2 text-right font-jersey text-[11pt]">{p.number ?? ''}</td>
            <td className="py-[3px] font-semibold">{p.last}, {p.first}</td>
            <td className="py-[3px]">{p.positions.join(', ')}</td>
            <td className="py-[3px]">{p.grade ?? ''}</td>
            {multi && <td className="py-[3px]">{LV(p.level)}</td>}
            {hasHW && <td className="py-[3px]">{[p.height, p.weight ? `${p.weight}` : ''].filter(Boolean).join(' / ')}</td>}
            <td className="py-[3px] font-bold">{STATUS_MARK[p.status]}</td>
          </tr>
        ))}
      </tbody>
    </table>
  )
}

function Calls({ groups }: { groups: ReturnType<typeof callGroups> }) {
  if (!groups.length) return <Empty>No plays to list.</Empty>
  return (
    <div className="mt-3 columns-2 gap-[0.3in] print:columns-2">
      {groups.map((g) => (
        <section key={g.key} className="mb-3 break-inside-avoid-column">
          <h3 className="border-b border-ink font-display text-[14pt]">{g.title}</h3>
          <ol className="text-[10pt] leading-tight">
            {g.calls.map((c) => (
              <li key={c.n} className="flex break-inside-avoid items-baseline gap-2 border-b border-ink/25 py-[3px]">
                <span className="w-[0.38in] shrink-0 text-right font-jersey text-[12pt]">{c.n}</span>
                <span className="min-w-0 flex-1 font-semibold">{c.name}</span>
                <span aria-hidden className="w-[0.45in] shrink-0 border-b border-dotted border-ink/50" />
              </li>
            ))}
          </ol>
        </section>
      ))}
      <p className="break-inside-avoid pt-1 text-[8pt]">Numbers match the wristband. The blank after each call is for a tally of times called.</p>
    </div>
  )
}
