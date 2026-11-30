import { AnimatePresence, motion } from 'motion/react'
import { useEffect, useMemo, useRef, useState } from 'react'
import { useNavigate } from 'react-router'
import { cloud } from '../sync/firebase'
import { Check, ChevronLeft, Plus, Trash2, Upload, Wand2 } from 'lucide-react'
import { db, uid } from '../data/db'
import { topLevel, type Level, type Player, type Staff, type StaffRole, type Team } from '../data/types'
import { useApp } from '../app/store'
import { buildTeamTheme } from '../theme/teamTheme'
import { Button, Chip, Field, FieldProgress, Group, inputCls, Jersey, Panel, Slab, Segmented, spring, Wipe } from '../ui/kit'
import { PRESETS } from './colorPresets'
import { DEFENSE_FRONTS, OFFENSE_FORMATIONS, SCHEMES, starterPlays } from '../playbook/formations'
import type { PlayPlayer } from '../playbook/model'
import { parseRoster } from '../roster/parseRoster'
import { autoDepth } from '../roster/autoDepth'

const LEVELS: { id: Level; label: string }[] = [
  { id: 'middle', label: 'Middle school' }, { id: 'freshman', label: 'Freshman' }, { id: 'jv', label: 'JV' }, { id: 'varsity', label: 'Varsity' },
]
const ROLES: { id: StaffRole; label: string }[] = [
  { id: 'head', label: 'Head coach' }, { id: 'oc', label: 'Offensive coordinator' }, { id: 'dc', label: 'Defensive coordinator' },
  { id: 'stc', label: 'Special teams coordinator' }, { id: 'position', label: 'Position coach' }, { id: 'assistant', label: 'Assistant / manager' },
]
const GOALS = ['Save time on film', 'Install plays faster', 'Teach players visually', 'Organize the depth chart', 'Scout opponents', 'Run the feeder program']

interface Draft {
  coachName: string; coachRole: StaffRole; school: string; mascot: string; state: string
  levels: Level[]; colors: string[]; mode: 'light' | 'dark'; offense: string; defense: string
  terminology: 'numbers' | 'words'; goals: string[]
  staff: { id: string; name: string; email: string; role: StaffRole }[]
  rosterText: string
}

const STEPS = ['You', 'Program', 'Colors', 'Schemes', 'Staff', 'Roster', 'Build'] as const

export default function Onboarding() {
  const nav = useNavigate()
  const { setTeam, previewColors } = useApp()
  const [step, setStep] = useState(0)
  const [dir, setDir] = useState(1)
  const [d, setD] = useState<Draft>({
    coachName: '', coachRole: 'head', school: '', mascot: '', state: '', levels: ['varsity'], colors: ['#1D4ED8', '#FFFFFF'],
    mode: 'light', offense: 'spread', defense: '43', terminology: 'words', goals: [], staff: [], rosterText: '',
  })
  const up = (patch: Partial<Draft>) => setD((x) => ({ ...x, ...patch }))

  useEffect(() => { previewColors(d.colors, d.mode) }, [d.colors, d.mode, previewColors])

  const roster = useMemo(() => parseRoster(d.rosterText), [d.rosterText])
  const canNext = [
    d.coachName.trim().length > 1,
    d.school.trim().length > 1 && d.levels.length > 0,
    d.colors.length > 0,
    true, true, true, true,
  ][step]

  const go = (n: number) => { setDir(n > step ? 1 : -1); setStep(n) }

  const finish = async () => {
    const teamId = uid()
    const team: Team = {
      id: teamId, school: d.school.trim(), mascot: d.mascot.trim(), state: d.state.trim(), levels: d.levels, colors: d.colors,
      mode: d.mode, offense: d.offense, defense: d.defense, terminology: d.terminology, coachName: d.coachName.trim(),
      coachRole: d.coachRole, goals: d.goals, createdAt: Date.now(),
    }
    const staff: Staff[] = [
      { id: uid(), name: team.coachName, role: d.coachRole, invited: false },
      ...d.staff.filter((s) => s.name.trim()).map((s) => ({ id: s.id, name: s.name.trim(), email: s.email.trim() || undefined, role: s.role, invited: !!s.email.trim() })),
    ]
    const players: Player[] = roster.map((p) => ({ ...p, id: uid(), level: d.levels.includes(p.level) ? p.level : topLevel(d.levels) }))
    const now = Date.now()
    const plays = starterPlays(d.offense, d.defense).map((p) => ({ ...p, id: uid(), createdAt: now, updatedAt: now }))
    const depth = d.levels.flatMap((lv) => autoDepth(players, lv))
    await db.transaction('rw', [db.team, db.staff, db.players, db.plays, db.depth], async () => {
      await Promise.all([db.team.clear(), db.staff.clear(), db.players.clear(), db.plays.clear(), db.depth.clear()])
      await db.staff.bulkPut(staff); await db.players.bulkPut(players); await db.plays.bulkPut(plays); await db.depth.bulkPut(depth)
    })
    await setTeam(team)
    return { staff: staff.length, players: players.length, plays: plays.length, depth: depth.length }
  }

  const [leaving, setLeaving] = useState(false)
  const enter = () => { setLeaving(true); setTimeout(() => nav('/'), 420) }
  return (
    <div className="min-h-full bg-bg">
      {leaving && <Wipe k="enter" />}
      <div className="mx-auto max-w-7xl px-5 pt-6 lg:px-10">
        <FieldProgress step={step} total={STEPS.length} endzone={d.mascot || d.school || 'Endzone'} />
        <p className="mt-2 text-sm font-semibold text-muted">Step {step + 1} of {STEPS.length}: {STEPS[step]}</p>
      </div>
      <div className="mx-auto grid max-w-7xl gap-10 px-5 pt-8 pb-12 lg:grid-cols-[1fr_400px] lg:px-10">
        <div className="flex flex-col">
          <div className="relative flex-1">
            <AnimatePresence mode="popLayout" custom={dir} initial={false}>
              <motion.div key={step} custom={dir}
                initial={{ clipPath: dir > 0 ? 'polygon(0 0, 0 0, -12% 100%, 0 100%)' : 'polygon(100% 0, 112% 0, 100% 100%, 100% 100%)', x: dir * 24 }}
                animate={{ clipPath: 'polygon(0 0, 112% 0, 100% 100%, -12% 100%)', x: 0 }}
                exit={{ opacity: 0, x: dir * -24, transition: { duration: 0.15 } }}
                transition={{ duration: 0.45, ease: [0.7, 0, 0.2, 1] }}>
                {step === 0 && <StepYou d={d} up={up} />}
                {step === 1 && <StepProgram d={d} up={up} />}
                {step === 2 && <StepColors d={d} up={up} />}
                {step === 3 && <StepSchemes d={d} up={up} />}
                {step === 4 && <StepStaff d={d} up={up} />}
                {step === 5 && <StepRoster d={d} up={up} count={roster.length} preview={roster.slice(0, 6)} />}
                {step === 6 && <StepBuild d={d} run={finish} onDone={enter} />}
              </motion.div>
            </AnimatePresence>
          </div>
          {step < 6 && (
            <div className="mt-10 flex items-center justify-between gap-3">
              <Button onClick={() => go(step - 1)} disabled={step === 0}><ChevronLeft size={18} />Back</Button>
              <div className="flex items-center gap-4">
                {(step === 4 || step === 5) && <Button onClick={() => go(step + 1)}>Skip for now</Button>}
                <Slab onClick={() => go(step + 1)} disabled={!canNext} data-testid="next">
                  {step === 5 ? 'Build my program' : 'Continue'}
                </Slab>
              </div>
            </div>
          )}
        </div>
        <aside className="hidden lg:block"><LivePreview d={d} rosterCount={roster.length} /></aside>
      </div>
    </div>
  )
}

type StepProps = { d: Draft; up: (p: Partial<Draft>) => void }

function H({ title, sub }: { title: string; sub: string }) {
  return (
    <div className="mb-9">
      <h1 className="font-display text-6xl text-balance md:text-7xl">{title}</h1>
      <p className="mt-4 max-w-xl text-lg text-muted">{sub}</p>
    </div>
  )
}

function StepYou({ d, up }: StepProps) {
  return (
    <div>
      <H title="Welcome, Coach." sub="Ten minutes now and your whole program is set up: colors, staff, roster, depth chart and a starter playbook." />
      {cloud && (
        <p className="-mt-5 mb-8 text-muted">Already on a staff, or set up on another device? <a href="/signin?next=/" className="inline-flex min-h-11 items-center font-semibold text-primary-text underline">Sign in instead</a></p>
      )}
      <div className="grid max-w-xl gap-5">
        <Field label="Your name"><input autoFocus className={inputCls} value={d.coachName} onChange={(e) => up({ coachName: e.target.value })} placeholder="Coach Miller" /></Field>
        <Group label="Your role"><Segmented label="Your role" value={d.coachRole} onChange={(v) => up({ coachRole: v })} options={ROLES.slice(0, 4).map((r) => ({ id: r.id, label: r.label }))} /></Group>
        <Group label="What matters most this season?" hint="Pick any. Your home screen is arranged around these.">
<div className="flex flex-wrap gap-2">{GOALS.map((g) => (
            <Chip key={g} on={d.goals.includes(g)} onClick={() => up({ goals: d.goals.includes(g) ? d.goals.filter((x) => x !== g) : [...d.goals, g] })}>{g}</Chip>
          ))}</div>
</Group>
      </div>
    </div>
  )
}

function StepProgram({ d, up }: StepProps) {
  return (
    <div>
      <H title="Your program" sub="One playbook and terminology from middle school to varsity, with each level's roster kept separate." />
      <div className="grid max-w-xl gap-5">
        <Field label="School"><input className={inputCls} value={d.school} onChange={(e) => up({ school: e.target.value })} placeholder="Lincoln High School" /></Field>
        <div className="grid grid-cols-2 gap-4">
          <Field label="Mascot"><input className={inputCls} value={d.mascot} onChange={(e) => up({ mascot: e.target.value })} placeholder="Eagles" /></Field>
          <Field label="State"><input className={inputCls} value={d.state} onChange={(e) => up({ state: e.target.value })} placeholder="OH" maxLength={20} /></Field>
        </div>
        <Group label="Levels you coach" hint="Pick every level that shares this playbook.">
<div className="flex flex-wrap gap-2">{LEVELS.map((l) => (
            <Chip key={l.id} on={d.levels.includes(l.id)} onClick={() => up({ levels: d.levels.includes(l.id) ? d.levels.filter((x) => x !== l.id) : [...d.levels, l.id] })}>{l.label}</Chip>
          ))}</div>
</Group>
      </div>
    </div>
  )
}

function StepColors({ d, up }: StepProps) {
  const theme = useMemo(() => buildTeamTheme(d.colors, d.mode), [d.colors, d.mode])
  const allPass = theme.checks.every((c) => c.ratio >= c.min)
  const setColor = (i: number, v: string) => { const c = [...d.colors]; c[i] = v; up({ colors: c }) }
  return (
    <div>
      <H title="Team colors" sub="Pick up to three. The whole app repaints in your colors and stays readable whatever you choose." />
      <div className="max-w-xl">
        <div className="flex flex-wrap items-end gap-5">
          {d.colors.map((c, i) => (
            <motion.div key={i} layout transition={spring} className="flex flex-col items-start gap-1.5">
              <label className="relative h-28 w-20 -skew-x-12 cursor-pointer border-2 border-ink/10 shadow-[6px_6px_0_var(--border)]" style={{ background: c }}>
                <input type="color" aria-label={`${['Primary', 'Secondary', 'Trim'][i]} color`} value={c} onChange={(e) => setColor(i, e.target.value)} className="absolute inset-0 size-full cursor-pointer opacity-0" />
              </label>
              <div className="flex items-center gap-1">
                <span className="text-sm font-semibold">{['Primary', 'Secondary', 'Trim'][i]}</span>
                {d.colors.length > 1 && (
                  <button aria-label={`Remove ${['primary', 'secondary', 'trim'][i]} color`} className="grid size-11 place-items-center text-muted hover:text-ink" onClick={() => up({ colors: d.colors.filter((_, j) => j !== i) })}><Trash2 size={16} /></button>
                )}
              </div>
            </motion.div>
          ))}
          {d.colors.length < 3 && (
            <button className="mb-12 grid h-28 w-20 -skew-x-12 place-items-center border-2 border-dashed border-line text-muted hover:border-ink hover:text-ink" aria-label="Add a color" onClick={() => up({ colors: [...d.colors, '#888888'] })}><Plus className="skew-x-12" /></button>
          )}
        </div>
        <p className="mt-2 flex items-center gap-2 font-semibold text-primary-text">
          <Check size={18} />{allPass ? 'Every screen stays readable in these colors.' : 'Adjusting shades so every screen stays readable.'}
        </p>
        <h2 className="mt-9 mb-3 font-semibold">Or start from a classic combo</h2>
        <div className="grid grid-cols-2 gap-x-4 gap-y-1 sm:grid-cols-3">
          {PRESETS.map((p) => (
            <button key={p.name} onClick={() => up({ colors: p.colors })} className="group flex min-h-12 items-center gap-3 text-left font-medium">
              <span className="flex h-7 w-12 -skew-x-12 overflow-hidden border border-line transition-transform group-hover:-translate-y-0.5">{p.colors.map((c) => <span key={c} className="flex-1" style={{ background: c }} />)}</span>
              <span className="group-hover:underline">{p.name}</span>
            </button>
          ))}
        </div>
        <div className="mt-8"><Segmented label="Appearance" value={d.mode} onChange={(v) => up({ mode: v })} options={[{ id: 'light', label: 'Light' }, { id: 'dark', label: 'Dark, for night games' }]} /></div>
      </div>
    </div>
  )
}

function StepSchemes({ d, up }: StepProps) {
  return (
    <div>
      <H title="How you play" sub="We'll load base formations and starter plays so your playbook isn't empty on day one." />
      <h2 className="mb-3 text-sm font-semibold">Offense</h2>
      <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3">
        {SCHEMES.offense.map((s) => <SchemeCard key={s.id} on={d.offense === s.id} name={s.name} blurb={s.blurb} onClick={() => up({ offense: s.id })} players={OFFENSE_FORMATIONS[s.formations[0]]()} />)}
      </div>
      <h2 className="mt-7 mb-3 text-sm font-semibold">Defense</h2>
      <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3">
        {SCHEMES.defense.map((s) => <SchemeCard key={s.id} on={d.defense === s.id} name={s.name} blurb={s.blurb} onClick={() => up({ defense: s.id })} players={DEFENSE_FRONTS[s.front]()} />)}
      </div>
      <h2 className="mt-7 mb-3 text-sm font-semibold">Play calls</h2>
      <Segmented label="Play calls" value={d.terminology} onChange={(v) => up({ terminology: v })} options={[{ id: 'words', label: 'Words, like Trips Right Mesh' }, { id: 'numbers', label: 'Numbers, like 34 Power' }]} />
    </div>
  )
}

function SchemeCard({ on, name, blurb, onClick, players }: { on: boolean; name: string; blurb: string; onClick: () => void; players: PlayPlayer[] }) {
  return (
    <motion.button whileTap={{ scale: 0.97 }} transition={spring} onClick={onClick} aria-pressed={on}
      className={`relative overflow-hidden text-left transition-colors ${on ? 'cut bg-primary text-on-primary' : 'rounded-sm border border-line bg-surface hover:border-ink'}`}>
      <FormationSketch players={players} on={on} />
      <div className="px-4 pt-1 pb-4">
        <div className="font-display text-3xl">{name}</div>
        <div className={`text-sm ${on ? '' : 'text-muted'}`}>{blurb}</div>
      </div>
    </motion.button>
  )
}

/** Whiteboard-style formation: O's for offense (square center), X's for defense. */
function FormationSketch({ players, on }: { players: PlayPlayer[]; on: boolean }) {
  const W = 44, H = 16
  const off = players[0]?.team === 'O'
  return (
    <svg viewBox={`${-W / 2} ${off ? -8 : -2} ${W} ${H}`} className="block h-28 w-full" aria-hidden>
      <line x1={-W / 2} x2={W / 2} y1={0} y2={0} stroke="currentColor" strokeOpacity=".25" strokeWidth=".25" strokeDasharray="1 .8" />
      {players.map((p) => {
        const x = Math.max(-W / 2 + 1, Math.min(W / 2 - 1, p.at.x)), y = off ? -p.at.y : p.at.y
        const c = on ? 'currentColor' : 'var(--primary-text)'
        if (!off) return <g key={p.id} stroke={c} strokeWidth=".35" strokeLinecap="round"><line x1={x - .7} y1={y - .7} x2={x + .7} y2={y + .7} /><line x1={x - .7} y1={y + .7} x2={x + .7} y2={y - .7} /></g>
        return p.pos === 'C'
          ? <rect key={p.id} x={x - .75} y={y - .75} width={1.5} height={1.5} fill="none" stroke={c} strokeWidth=".35" />
          : <circle key={p.id} cx={x} cy={y} r={.8} fill="none" stroke={c} strokeWidth=".35" />
      })}
    </svg>
  )
}

function StepStaff({ d, up }: StepProps) {
  const add = () => up({ staff: [...d.staff, { id: uid(), name: '', email: '', role: 'oc' }] })
  const set = (id: string, patch: Partial<Draft['staff'][number]>) => up({ staff: d.staff.map((s) => (s.id === id ? { ...s, ...patch } : s)) })
  return (
    <div>
      <H title="Your staff" sub="Coordinators edit their side of the ball. Position coaches and assistants keep the roster and film. After setup, send each one an invite link from Staff." />
      <div className="grid max-w-2xl gap-3">
        <AnimatePresence initial={false}>
          {d.staff.map((s) => (
            <motion.div key={s.id} layout initial={{ opacity: 0, y: -8 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0, height: 0 }} transition={spring}
              className="grid items-end gap-x-4 gap-y-2 border-b border-dashed border-line pb-3 sm:grid-cols-[1fr_1fr_auto_auto]">
              <input aria-label="Name" className={inputCls} placeholder="Name" value={s.name} onChange={(e) => set(s.id, { name: e.target.value })} />
              <input aria-label="Email" className={inputCls} placeholder="Email (to invite)" type="email" value={s.email} onChange={(e) => set(s.id, { email: e.target.value })} />
              <select aria-label="Role" className={inputCls} value={s.role} onChange={(e) => set(s.id, { role: e.target.value as StaffRole })}>
                {ROLES.slice(1).map((r) => <option key={r.id} value={r.id}>{r.label}</option>)}
              </select>
              <button aria-label="Remove" className="grid size-11 place-items-center rounded-xl text-muted hover:bg-surface-2" onClick={() => up({ staff: d.staff.filter((x) => x.id !== s.id) })}><Trash2 size={18} /></button>
            </motion.div>
          ))}
        </AnimatePresence>
        <Button variant="line" onClick={add} className="justify-self-start"><Plus size={18} />Add a coach</Button>
      </div>
    </div>
  )
}

function StepRoster({ d, up, count, preview }: StepProps & { count: number; preview: ReturnType<typeof parseRoster> }) {
  const onFile = async (f?: File) => { if (f) up({ rosterText: await f.text() }) }
  return (
    <div>
      <H title="Your roster" sub="Paste straight from Excel, Google Sheets or a Hudl export. We figure out the columns and build your depth chart from it." />
      <div className="grid max-w-2xl gap-3">
        <textarea aria-label="Roster" className={`${inputCls} min-h-44 py-3 font-mono text-sm`} value={d.rosterText} onChange={(e) => up({ rosterText: e.target.value })}
          placeholder={'#\tFirst\tLast\tPos\tGrade\n7\tMarcus\tHill\tQB/S\t11\n55\tDre\tJones\tOL\t12'} />
        <div className="flex flex-wrap gap-2">
          <label className="inline-flex min-h-11 cursor-pointer items-center gap-2 border-2 border-ink px-4 font-semibold hover:bg-ink hover:text-bg">
            <Upload size={18} />Upload CSV<input type="file" accept=".csv,.txt,.tsv" className="hidden" onChange={(e) => onFile(e.target.files?.[0])} />
          </label>
          <Button variant="ghost" onClick={() => up({ rosterText: SAMPLE })}><Wand2 size={18} />Try a sample roster</Button>
        </div>
        {count > 0 && (
          <Panel cut className="p-5" initial={{ opacity: 0, y: 8 }} animate={{ opacity: 1, y: 0 }}>
            <p className="mb-2 font-semibold">{count} players found</p>
            <ul className="divide-y divide-line">
              {preview.map((p, i) => (
                <li key={i} className="flex items-center gap-3 py-2">
                  <Jersey n={p.number} size="sm" />
                  <span className="flex-1 font-medium">{p.first} {p.last}</span>
                  <span className="text-muted">{p.positions.join(' / ')}</span>
                  {p.grade && <span className="text-muted">Gr {p.grade}</span>}
                </li>
              ))}
            </ul>
          </Panel>
        )}
      </div>
    </div>
  )
}

function StepBuild({ d, run, onDone }: { d: Draft; run: () => Promise<{ staff: number; players: number; plays: number; depth: number }>; onDone: () => void }) {
  const [res, setRes] = useState<Awaited<ReturnType<typeof run>> | null>(null)
  const [shown, setShown] = useState(0)
  // Build exactly once. React StrictMode runs effects twice in dev; a second run would wipe and
  // re-create every record with new ids after the coach has already entered the app.
  const once = useRef<ReturnType<typeof run> | null>(null)
  useEffect(() => { once.current ??= run(); once.current.then(setRes) }, []) // eslint-disable-line react-hooks/exhaustive-deps
  const items = res ? [
    `Painted the app in ${d.school}${d.mascot ? ' ' + d.mascot : ''} colors`,
    `Added ${res.staff} coach${res.staff === 1 ? '' : 'es'} with their permissions`,
    `Loaded ${res.players} players`,
    `Built ${res.depth} depth charts`,
    `Created ${res.plays} starter plays`,
    'Your program is ready',
  ] : []
  useEffect(() => {
    if (!res || shown >= items.length) return
    const t = setTimeout(() => setShown((s) => s + 1), 380)
    return () => clearTimeout(t)
  }, [res, shown, items.length])
  return (
    <div>
      <H title={`Setting up ${d.school || 'your program'}…`} sub="This takes a few seconds." />
      <ul className="grid max-w-xl gap-3">
        {items.slice(0, shown).map((t) => (
          <motion.li key={t} initial={{ opacity: 0, x: -12 }} animate={{ opacity: 1, x: 0 }} transition={spring} className="flex items-center gap-3 text-lg font-medium">
            <motion.span initial={{ scale: 0 }} animate={{ scale: 1 }} transition={spring} className="grid h-8 w-10 -skew-x-12 place-items-center bg-primary text-on-primary"><Check size={18} className="skew-x-12" /></motion.span>{t}
          </motion.li>
        ))}
      </ul>
      {res && shown >= items.length && (
        <motion.div initial={{ opacity: 0, y: 10 }} animate={{ opacity: 1, y: 0 }} transition={spring} className="mt-8">
          <Slab onClick={onDone} data-testid="enter">Take the field</Slab>
        </motion.div>
      )}
    </div>
  )
}

function LivePreview({ d, rosterCount }: { d: Draft; rosterCount: number }) {
  const name = d.school || 'Your school'
  const last = d.coachName.trim().split(' ').slice(-1)[0] || 'Coach'
  return (
    <div className="sticky top-8">
      <JerseyArt num={rosterCount || 1} name={last} />
      <div className="mt-5 -skew-x-12 bg-primary px-5 py-3 text-on-primary">
        <div className="skew-x-12">
          <div className="font-display text-3xl leading-none">{name}</div>
          <div className="text-sm">{d.mascot ? `${d.mascot} football` : 'Football'}{d.levels.length ? `, ${d.levels.length} level${d.levels.length > 1 ? 's' : ''}` : ''}</div>
        </div>
      </div>
      <div className="ml-4 inline-flex -skew-x-12 bg-secondary px-4 py-1.5 text-on-secondary">
        <span className="skew-x-12 font-semibold">{rosterCount} players, {d.staff.length + 1} coach{d.staff.length ? 'es' : ''}</span>
      </div>
    </div>
  )
}

/** Home jersey rendered in the chosen colors: body primary, numerals secondary with tertiary outline. */
function JerseyArt({ num, name }: { num: number; name: string }) {
  return (
    <motion.svg viewBox="0 0 300 300" className="w-full drop-shadow-[0_18px_30px_rgb(0_0_0/.18)]" aria-label="Jersey preview" layout>
      <path d="M95 30 Q150 55 205 30 L265 60 L290 130 L245 145 L240 280 L60 280 L55 145 L10 130 L35 60 Z" fill="var(--raw-1)" stroke="var(--raw-3)" strokeWidth="3" />
      <path d="M95 30 Q150 70 205 30" fill="none" stroke="var(--raw-2)" strokeWidth="10" />
      <path d="M35 60 L10 130 L55 145 Z M265 60 L290 130 L245 145 Z" fill="var(--raw-2)" opacity=".9" />
      <path d="M22 100 L52 112 M278 100 L248 112" stroke="var(--raw-3)" strokeWidth="6" />
      <text x="150" y="112" textAnchor="middle" fontFamily="Archivo Variable" fontStretch="62%" fontWeight="800" fontSize="22" fill="var(--raw-2)" letterSpacing="2">{name.toUpperCase().slice(0, 14)}</text>
      <text x="150" y="238" textAnchor="middle" fontFamily="Graduate" fontSize="118" fill="var(--raw-2)" stroke="var(--raw-3)" strokeWidth="5" paintOrder="stroke">{num}</text>
    </motion.svg>
  )
}

const SAMPLE = `#\tFirst\tLast\tPos\tGrade
1\tJaylen\tBrooks\tWR/CB\t12
2\tMarcus\tHill\tQB\t11
4\tTyler\tSmith\tRB/LB\t12
5\tEli\tWard\tWR/FS\t10
7\tNoah\tPrice\tQB/SS\t10
9\tCaleb\tReed\tWR/CB\t11
11\tIsaiah\tCole\tWR\t9
12\tLuca\tMoreno\tK/P\t11
21\tDevin\tYoung\tRB/CB\t10
22\tOwen\tFoster\tFB/LB\t11
33\tMason\tGray\tLB\t12
44\tAiden\tKing\tLB/TE\t11
50\tCarter\tBell\tC/DT\t12
52\tLogan\tHayes\tOL/DT\t11
55\tDre\tJones\tOL/DE\t12
62\tJack\tMurphy\tOL\t10
66\tWyatt\tRoss\tOL/DE\t11
75\tHenry\tPerry\tOL/DT\t12
80\tLiam\tCook\tTE/DE\t12
88\tBen\tWatson\tWR/SS\t9`
