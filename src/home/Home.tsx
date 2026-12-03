import { useLiveQuery } from 'dexie-react-hooks'
import { motion } from 'motion/react'
import { Link } from 'react-router'
import { AlertTriangle, ArrowUpRight, LayoutGrid } from 'lucide-react'
import { db } from '../data/db'
import { useApp } from '../app/store'
import { nameList } from '../data/labels'
import type { Play } from '../playbook/model'
import { SlabLink, spring } from '../ui/kit'
import { canRead, type Kind } from '../sync/roles'
import { useRole } from '../sync/useRole'

const MotionLink = motion.create(Link)

type Mod = { goal: string; to: string; title: string; body: string; art: 'play' | 'sim' | 'film' | 'depth' | 'roster' }
const NEEDS: Partial<Record<Mod['art'], Kind>> = { film: 'clip', roster: 'player' }
const MODS: Mod[] = [
  { goal: 'Install plays faster', to: '/playbook', title: 'Playbook', body: 'Draw a play once. Get the diagram, wristband card and 3D rep from it.', art: 'play' },
  { goal: 'Teach players visually', to: '/sim', title: '3D Sim', body: 'Run any play in 3D and watch it through any player’s eyes.', art: 'sim' },
  { goal: 'Save time on film', to: '/film', title: 'Film room', body: 'Drop in game film. It gets cut into plays and tagged for you to confirm.', art: 'film' },
  { goal: 'Organize the depth chart', to: '/depth', title: 'Depth chart', body: 'Drag to reorder. Injured starters get flagged.', art: 'depth' },
  { goal: 'Run the feeder program', to: '/roster', title: 'Roster', body: 'Add, import and update players. New players land on the depth chart.', art: 'roster' },
]

function greeting() {
  const h = new Date().getHours()
  return h < 12 ? 'Good morning' : h < 17 ? 'Good afternoon' : 'Good evening'
}

export default function Home() {
  const team = useApp((s) => s.team)!
  const playersQ = useLiveQuery(() => db.players.toArray(), [])
  const playsQ = useLiveQuery(() => db.plays.toArray(), [])
  const players = playersQ ?? [], plays = playsQ ?? []
  const loaded = playersQ !== undefined && playsQ !== undefined
  const staff = useLiveQuery(() => db.staff.count(), []) ?? 0
  const hurt = players.filter((p) => p.status !== 'active')
  const { role, can } = useRole()
  // Next step only nags people who can act on it: a player can't add the roster or draw plays.
  const needRoster = players.length === 0 && can('player')
  const needPlays = plays.length === 0 && ((['O', 'D', 'ST'] as const).some((side) => can('play', side)))
  const multi = team.levels.length > 1
  const mods = MODS.map((m) => (m.art === 'roster' && multi ? { ...m, body: 'Every level in one program, each with its own depth chart.' } : m)).filter((m) => !NEEDS[m.art] || canRead(role, NEEDS[m.art]!))
  const priority = mods.filter((m) => team.goals.includes(m.goal))
  // Always two featured screens: the coach's picks first, topped up in order so the row never has a hole.
  const featured = [...priority, ...mods.filter((m) => !priority.includes(m))].slice(0, 2)
  const rest = mods.filter((m) => !featured.includes(m))
  const stats: [string, number][] = role === 'player'
    ? [['Plays', plays.length]]
    : [['Players', players.length], ['Plays', plays.length], ['Coaches', staff], ['Not 100%', hurt.length]]
  const last = team.coachName.split(' ').slice(-1)[0]
  const samplePlay = plays.find((p) => p.side === 'O' && p.type === 'pass') ?? plays[0]

  return (
    <div className="mx-auto max-w-6xl px-5 py-6 md:px-10 md:py-10">
      {/* Broadcast score bug */}
      <header className="flex flex-wrap items-stretch">
        <div className="relative -ml-3 bg-primary py-5 pr-12 pl-8 text-on-primary [clip-path:polygon(0_0,100%_0,calc(100%-36px)_100%,0_100%)]">
          <p className="font-semibold">{team.school}{team.mascot ? ` ${team.mascot}` : ''}</p>
          <h1 className="mt-1 font-display text-5xl md:text-7xl">{greeting()}, {role === 'player' ? team.coachName.split(' ')[0] : `Coach ${last}`}.</h1>
        </div>
      </header>
      {/* 2x2 below lg (no lone item wrapping onto its own row), one broadcast strip from lg up. */}
      <dl className="mt-3 ml-2 grid max-w-md grid-cols-2 gap-x-4 gap-y-2 lg:ml-0 lg:flex lg:max-w-none lg:gap-0">
        {stats.map(([k, v], i) => (
          <div key={k} className={`flex items-baseline gap-2 py-2 pr-7 pl-5 ${i % 2 ? 'bg-surface-2' : 'bg-surface'} -skew-x-12 border border-line lg:border-x-0 lg:first:border-l lg:last:border-r`}>
            <dd className="skew-x-12 font-jersey text-3xl">{v}</dd><dt className="skew-x-12 font-semibold text-muted">{k}</dt>
          </div>
        ))}
      </dl>

      {hurt.length > 0 && (
        <Link to="/depth" className="mt-6 flex min-h-14 items-center gap-3 border-l-8 border-primary bg-ink py-3 pr-4 pl-4 text-bg">
          <AlertTriangle className="shrink-0" />
          <span className="flex-1"><b>{nameList(hurt.map((p) => `${p.first} ${p.last}`))}</b> {hurt.length > 1 ? 'are' : 'is'} not fully available. Check the depth chart.</span>
          <ArrowUpRight className="shrink-0" />
        </Link>
      )}

      {loaded && (needRoster || needPlays) && <NextStep roster={needRoster} plays={needPlays} />}

      <section className="mt-10 grid gap-6 lg:grid-cols-2" aria-label="Your priorities">
        {featured.map((m) => (
          <MotionLink key={m.to} to={m.to} whileTap={{ scale: 0.985 }} transition={spring} className="group block">
            <article className="cut relative border-t-4 border-primary bg-surface">
              <div className="h-52 overflow-hidden border-b border-line bg-surface-2"><Art kind={m.art} play={samplePlay} /></div>
              <div className="flex items-start gap-4 p-6">
                <div className="flex-1">
                  <h2 className="font-display text-4xl">{m.title}</h2>
                  <p className="mt-1 max-w-md text-muted">{m.body}</p>
                </div>
                <ArrowUpRight className="mt-1 text-primary-text transition-transform group-hover:translate-x-0.5 group-hover:-translate-y-0.5" />
              </div>
            </article>
          </MotionLink>
        ))}
      </section>

      <section className="mt-8" aria-label="Everything else">
        <div className="hash-rule" />
        {rest.map((m) => (
          <Link key={m.to} to={m.to} className="group flex min-h-16 items-center gap-5 border-b border-line py-4">
            <h2 className="w-44 shrink-0 font-display text-3xl group-hover:text-primary-text">{m.title}</h2>
            <p className="flex-1 text-muted">{m.body}</p>
            <ArrowUpRight className="text-muted group-hover:text-primary-text" />
          </Link>
        ))}
      </section>
    </div>
  )
}

/** No dead ends: when the program is missing players or plays, the next step is the first thing on Home. */
function NextStep({ roster, plays }: { roster: boolean; plays: boolean }) {
  return (
    <section aria-labelledby="next-step" className="cut mt-8 flex flex-wrap items-center gap-x-10 gap-y-5 border-t-4 border-primary bg-surface p-6 md:p-8">
      <div className="min-w-0 flex-1 basis-80">
        <h2 id="next-step" className="font-display text-4xl md:text-5xl">{roster ? 'Get your roster in' : 'Draw your first play'}</h2>
        <p className="mt-2 max-w-lg text-muted">{roster
          ? 'Paste it from a spreadsheet or add players one at a time. Depth charts build themselves from it.'
          : 'Sketch it once on the whiteboard. The wristband card, call sheet and 3D rep all come from that drawing.'}</p>
      </div>
      <div className="flex flex-wrap items-center gap-x-6 gap-y-3">
        <SlabLink to={roster ? '/roster' : '/playbook'}>{roster ? 'Add your roster' : 'Open the playbook'}</SlabLink>
        {roster && plays && (
          <Link to="/playbook" className="inline-flex min-h-11 items-center gap-2 font-semibold text-primary-text underline-offset-4 hover:underline">
            <LayoutGrid size={18} />Or draw a play first
          </Link>
        )}
      </div>
    </section>
  )
}

/** Small illustrations drawn from the subject itself, using real team data where possible. */
function Art({ kind, play }: { kind: Mod['art']; play?: Play }) {
  if (kind === 'play') return play ? <PlaySketch play={play} /> : <BlankBoard />
  if (kind === 'sim') return (
    <svg viewBox="0 0 400 200" className="size-full" aria-hidden>
      {Array.from({ length: 11 }, (_, i) => {
        const t = i / 10, xL = 40 + t * 90, xR = 360 - t * 90, y = 190 - t * 160
        return <line key={i} x1={xL} x2={xR} y1={y} y2={y} stroke="var(--border)" strokeWidth={i % 5 ? 1 : 2.5} />
      })}
      <path d="M40 190 L130 30 M360 190 L270 30" stroke="var(--border)" strokeWidth="2.5" fill="none" />
      <path d="M160 140 Q190 80 250 70" stroke="var(--primary-text)" strokeWidth="3" fill="none" strokeDasharray="6 5" />
      {[[160, 140], [200, 120], [230, 128], [250, 70]].map(([x, y], i) => <g key={i}><ellipse cx={x} cy={y + 9} rx="9" ry="3" fill="rgb(0 0 0/.15)" /><rect x={x - 5} y={y - 14} width="10" height="22" fill={i === 3 ? 'var(--secondary)' : 'var(--primary)'} /><circle cx={x} cy={y - 18} r="6" fill={i === 3 ? 'var(--secondary)' : 'var(--primary)'} /></g>)}
    </svg>
  )
  if (kind === 'film') return (
    <svg viewBox="0 0 400 200" className="size-full" aria-hidden>
      {[0, 1, 2, 3].map((i) => (
        <g key={i} transform={`translate(${20 + i * 95} 40)`}>
          <rect width="85" height="120" fill="var(--surface)" stroke="var(--border)" strokeWidth="2" />
          {[0, 1, 2, 3, 4, 5].map((j) => <rect key={j} x="4" y={6 + j * 19} width="6" height="9" fill="var(--border)" />)}
          {[0, 1, 2, 3].map((j) => <rect key={j} x={22 + (j % 2) * 26 + i * 3} y={30 + j * 18 - i * 2} width="14" height="12" fill="none" stroke="var(--primary-text)" strokeWidth="2" />)}
        </g>
      ))}
    </svg>
  )
  if (kind === 'depth') return (
    // Three slots, starters in team color, backups quiet: the depth chart in miniature.
    <svg viewBox="0 0 400 200" className="size-full" aria-hidden>
      {['QB', 'RB', 'WR'].map((slot, c) => (
        <g key={slot} transform={`translate(${30 + c * 125} 28)`}>
          <text x="0" y="18" fontFamily="Archivo Variable" fontStretch="62%" fontWeight="800" fontSize="24" fill="var(--text)">{slot}</text>
          <line x1="0" x2="105" y1="26" y2="26" stroke="var(--text)" strokeWidth="2.5" />
          {[0, 1, 2].map((r) => (
            <g key={r} transform={`translate(0 ${38 + r * 40})`}>
              <path d="M0 0h22l6 6v22H0z" fill={r === 0 ? 'var(--primary)' : 'var(--border)'} />
              <rect x="38" y="10" width={r === 0 ? 60 : 48 - r * 8} height="9" fill={r === 0 ? 'var(--text)' : 'var(--muted)'} opacity={r === 0 ? 0.85 : 0.45} />
            </g>
          ))}
        </g>
      ))}
    </svg>
  )
  return (
    // Roster: a rack of jersey numbers.
    <svg viewBox="0 0 400 200" className="size-full" aria-hidden>
      {[2, 7, 12, 21, 33, 44, 50, 55, 62, 75, 80, 88].map((n, i) => (
        <g key={n} transform={`translate(${34 + (i % 6) * 58} ${40 + Math.floor(i / 6) * 66})`}>
          <path d="M0 0h38l8 8v40H0z" fill={i % 5 === 0 ? 'var(--primary)' : 'var(--surface)'} stroke="var(--border)" strokeWidth="2" />
          <text x="22" y="34" textAnchor="middle" fontFamily="Archivo Variable" fontStretch="75%" fontWeight="900" fontSize="22" fill={i % 5 === 0 ? 'var(--on-primary)' : 'var(--text)'}>{n}</text>
        </g>
      ))}
    </svg>
  )
}

/** No plays yet: a clean whiteboard with just the line of scrimmage and an offensive front waiting for routes. */
function BlankBoard() {
  const xs = [-2, -1, 0, 1, 2].map((i) => 200 + i * 26)
  return (
    <svg viewBox="0 0 400 200" className="size-full" role="img" aria-label="Empty play diagram">
      <line x1="0" x2="400" y1="104" y2="104" stroke="var(--border)" strokeWidth="2" strokeDasharray="8 6" />
      {xs.map((x, i) => i === 2
        ? <rect key={x} x={x - 7} y={111} width="14" height="14" fill="var(--surface)" stroke="var(--muted)" strokeWidth="2.5" />
        : <circle key={x} cx={x} cy={118} r="7.5" fill="var(--surface)" stroke="var(--muted)" strokeWidth="2.5" />)}
      <circle cx="200" cy="150" r="7.5" fill="var(--surface)" stroke="var(--muted)" strokeWidth="2.5" />
      <path d="M200 140 L200 60" stroke="var(--primary-text)" strokeWidth="2.5" strokeDasharray="5 6" fill="none" />
      <text x="16" y="186" fontFamily="Archivo Variable" fontWeight="700" fontSize="15" fill="var(--muted)">Your first play goes here</text>
    </svg>
  )
}

function PlaySketch({ play }: { play: Play }) {
  const sx = (x: number) => 200 + x * 8.5, sy = (y: number) => 125 - y * 8.5
  return (
    <svg viewBox="0 0 400 200" className="size-full" aria-label={`Diagram of ${play.name}`}>
      <line x1="0" x2="400" y1={sy(0) + 4} y2={sy(0) + 4} stroke="var(--border)" strokeWidth="2" strokeDasharray="8 6" />
      {play.players.map((p) => p.actions.map((a, i) => {
        const pts = [p.at, ...a.path].map((v) => `${sx(v.x)},${sy(v.y)}`).join(' ')
        return <polyline key={p.id + i} points={pts} fill="none" stroke={a.kind === 'block' ? 'var(--muted)' : 'var(--primary-text)'} strokeWidth="2.5" strokeLinejoin="round" markerEnd={a.kind === 'block' ? undefined : 'url(#arrow)'} />
      }))}
      <defs><marker id="arrow" viewBox="0 0 10 10" refX="8" refY="5" markerWidth="5" markerHeight="5" orient="auto"><path d="M0 0L10 5L0 10z" fill="var(--primary-text)" /></marker></defs>
      {play.players.map((p) => p.pos === 'C'
        ? <rect key={p.id} x={sx(p.at.x) - 6} y={sy(p.at.y) - 6} width="12" height="12" fill="var(--surface)" stroke="var(--text)" strokeWidth="2.5" />
        : <circle key={p.id} cx={sx(p.at.x)} cy={sy(p.at.y)} r="6.5" fill="var(--surface)" stroke="var(--text)" strokeWidth="2.5" />)}
      <text x="16" y="186" fontFamily="Archivo Variable" fontWeight="700" fontSize="15" fill="var(--muted)">{play.name}</text>
    </svg>
  )
}
