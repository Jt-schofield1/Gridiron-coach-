import { AnimatePresence, motion } from 'motion/react'
import { useEffect, useMemo, useState } from 'react'
import { useNavigate } from 'react-router'
import { Check, ChevronLeft, ChevronRight, Plus, Trash2, Upload, Wand2 } from 'lucide-react'
import { db, uid } from '../data/db'
import { topLevel, type Level, type Player, type Staff, type StaffRole, type Team } from '../data/types'
import { useApp } from '../app/store'
import { buildTeamTheme } from '../theme/teamTheme'
import { Button, Card, Chip, Field, Group, inputCls, spring } from '../ui/kit'
import { PRESETS } from './colorPresets'
import { SCHEMES, starterPlays } from '../playbook/formations'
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

  return (
    <div className="min-h-full bg-bg">
      <div className="mx-auto grid min-h-full max-w-6xl gap-8 px-5 py-8 lg:grid-cols-[1fr_380px] lg:py-14">
        <div className="flex flex-col">
          <Progress step={step} />
          <div className="relative mt-8 flex-1">
            <AnimatePresence mode="popLayout" custom={dir} initial={false}>
              <motion.div key={step} custom={dir}
                initial={{ opacity: 0, x: dir * 40, filter: 'blur(4px)' }} animate={{ opacity: 1, x: 0, filter: 'blur(0px)' }}
                exit={{ opacity: 0, x: dir * -40, filter: 'blur(4px)' }} transition={spring}>
                {step === 0 && <StepYou d={d} up={up} />}
                {step === 1 && <StepProgram d={d} up={up} />}
                {step === 2 && <StepColors d={d} up={up} />}
                {step === 3 && <StepSchemes d={d} up={up} />}
                {step === 4 && <StepStaff d={d} up={up} />}
                {step === 5 && <StepRoster d={d} up={up} count={roster.length} preview={roster.slice(0, 6)} />}
                {step === 6 && <StepBuild d={d} run={finish} onDone={() => nav('/')} />}
              </motion.div>
            </AnimatePresence>
          </div>
          {step < 6 && (
            <div className="mt-8 flex items-center justify-between">
              <Button variant="ghost" onClick={() => go(step - 1)} disabled={step === 0}><ChevronLeft size={18} />Back</Button>
              <div className="flex gap-2">
                {(step === 4 || step === 5) && <Button variant="ghost" onClick={() => go(step + 1)}>Skip for now</Button>}
                <Button onClick={() => go(step + 1)} disabled={!canNext} data-testid="next">
                  {step === 5 ? 'Build my program' : 'Continue'}<ChevronRight size={18} />
                </Button>
              </div>
            </div>
          )}
        </div>
        <aside className="hidden lg:block"><LivePreview d={d} rosterCount={roster.length} /></aside>
      </div>
    </div>
  )
}

function Progress({ step }: { step: number }) {
  return (
    <div>
      <div className="flex gap-1.5" role="progressbar" aria-valuemin={1} aria-valuemax={STEPS.length} aria-valuenow={step + 1}>
        {STEPS.map((s, i) => (
          <div key={s} className="h-1.5 flex-1 overflow-hidden rounded-full bg-surface-2">
            <motion.div className="h-full bg-primary" initial={false} animate={{ width: i <= step ? '100%' : '0%' }} transition={spring} />
          </div>
        ))}
      </div>
      <p className="mt-3 text-sm font-semibold text-muted">Step {step + 1} of {STEPS.length} · {STEPS[step]}</p>
    </div>
  )
}

type StepProps = { d: Draft; up: (p: Partial<Draft>) => void }

function H({ title, sub }: { title: string; sub: string }) {
  return (
    <div className="mb-7">
      <h1 className="font-display text-4xl font-bold tracking-tight md:text-5xl">{title}</h1>
      <p className="mt-2 max-w-xl text-lg text-muted">{sub}</p>
    </div>
  )
}

function StepYou({ d, up }: StepProps) {
  return (
    <div>
      <H title="Welcome, Coach." sub="Ten minutes now and your whole program is set up: colors, staff, roster, depth chart and a starter playbook." />
      <div className="grid max-w-xl gap-5">
        <Field label="Your name"><input autoFocus className={inputCls} value={d.coachName} onChange={(e) => up({ coachName: e.target.value })} placeholder="Coach Miller" /></Field>
        <Group label="Your role">
<div className="flex flex-wrap gap-2">{ROLES.slice(0, 4).map((r) => <Chip key={r.id} on={d.coachRole === r.id} onClick={() => up({ coachRole: r.id })}>{r.label}</Chip>)}</div>
</Group>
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
        <div className="flex flex-wrap items-center gap-4">
          {d.colors.map((c, i) => (
            <motion.div key={i} layout transition={spring} className="flex items-center gap-2">
              <label className="relative size-16 cursor-pointer overflow-hidden rounded-2xl border border-line shadow-sm" style={{ background: c }}>
                <input type="color" aria-label={`Color ${i + 1}`} value={c} onChange={(e) => setColor(i, e.target.value)} className="absolute inset-0 size-full cursor-pointer opacity-0" />
              </label>
              {d.colors.length > 1 && (
                <button aria-label={`Remove color ${i + 1}`} className="grid size-11 place-items-center rounded-xl text-muted hover:bg-surface-2" onClick={() => up({ colors: d.colors.filter((_, j) => j !== i) })}><Trash2 size={18} /></button>
              )}
            </motion.div>
          ))}
          {d.colors.length < 3 && (
            <button className="grid size-16 place-items-center rounded-2xl border-2 border-dashed border-line text-muted hover:bg-surface-2" aria-label="Add color" onClick={() => up({ colors: [...d.colors, '#888888'] })}><Plus /></button>
          )}
        </div>
        <p className={`mt-3 inline-flex items-center gap-1.5 rounded-full px-3 py-1 text-sm font-semibold ${allPass ? 'bg-primary-soft text-on-primary-soft' : 'bg-surface-2 text-muted'}`}>
          <Check size={16} />{allPass ? 'Readable for everyone (meets WCAG AA contrast)' : 'Adjusting for readability'}
        </p>
        <h2 className="mt-8 mb-3 text-sm font-semibold">Popular combos</h2>
        <div className="grid grid-cols-2 gap-2 sm:grid-cols-3">
          {PRESETS.map((p) => (
            <button key={p.name} onClick={() => up({ colors: p.colors })} className="flex min-h-11 items-center gap-2 rounded-xl border border-line bg-surface p-2 text-left text-sm font-medium hover:bg-surface-2">
              <span className="flex">{p.colors.map((c) => <span key={c} className="-ml-1 size-6 rounded-full border-2 border-surface first:ml-0" style={{ background: c }} />)}</span>{p.name}
            </button>
          ))}
        </div>
        <div className="mt-8 flex gap-2">
          <Chip on={d.mode === 'light'} onClick={() => up({ mode: 'light' })}>Light</Chip>
          <Chip on={d.mode === 'dark'} onClick={() => up({ mode: 'dark' })}>Dark (great at night games)</Chip>
        </div>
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
        {SCHEMES.offense.map((s) => <SchemeCard key={s.id} on={d.offense === s.id} name={s.name} blurb={s.blurb} onClick={() => up({ offense: s.id })} />)}
      </div>
      <h2 className="mt-7 mb-3 text-sm font-semibold">Defense</h2>
      <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3">
        {SCHEMES.defense.map((s) => <SchemeCard key={s.id} on={d.defense === s.id} name={s.name} blurb={s.blurb} onClick={() => up({ defense: s.id })} />)}
      </div>
      <h2 className="mt-7 mb-3 text-sm font-semibold">Play calls</h2>
      <div className="flex flex-wrap gap-2">
        <Chip on={d.terminology === 'words'} onClick={() => up({ terminology: 'words' })}>Words (e.g. "Trips Right Mesh")</Chip>
        <Chip on={d.terminology === 'numbers'} onClick={() => up({ terminology: 'numbers' })}>Numbers (e.g. "34 Power")</Chip>
      </div>
    </div>
  )
}

function SchemeCard({ on, name, blurb, onClick }: { on: boolean; name: string; blurb: string; onClick: () => void }) {
  return (
    <motion.button whileTap={{ scale: 0.97 }} transition={spring} onClick={onClick} aria-pressed={on}
      className={`relative rounded-2xl border p-4 text-left transition-colors ${on ? 'border-primary-ui bg-primary-soft' : 'border-line bg-surface hover:bg-surface-2'}`}>
      <div className={`font-display text-2xl font-bold ${on ? 'text-on-primary-soft' : ''}`}>{name}</div>
      <div className={`text-sm ${on ? 'text-on-primary-soft' : 'text-muted'}`}>{blurb}</div>
      {on && <motion.span layoutId="scheme-check" className="absolute top-3 right-3 grid size-7 place-items-center rounded-full bg-primary text-on-primary"><Check size={16} /></motion.span>}
    </motion.button>
  )
}

function StepStaff({ d, up }: StepProps) {
  const add = () => up({ staff: [...d.staff, { id: uid(), name: '', email: '', role: 'oc' }] })
  const set = (id: string, patch: Partial<Draft['staff'][number]>) => up({ staff: d.staff.map((s) => (s.id === id ? { ...s, ...patch } : s)) })
  return (
    <div>
      <H title="Your staff" sub="Coordinators can edit their side of the ball. Position coaches see everything and edit their group. Players get view-only access later." />
      <div className="grid max-w-2xl gap-3">
        <AnimatePresence initial={false}>
          {d.staff.map((s) => (
            <motion.div key={s.id} layout initial={{ opacity: 0, y: -8 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0, height: 0 }} transition={spring}
              className="grid gap-2 rounded-2xl border border-line bg-surface p-3 sm:grid-cols-[1fr_1fr_auto_auto]">
              <input aria-label="Name" className={inputCls} placeholder="Name" value={s.name} onChange={(e) => set(s.id, { name: e.target.value })} />
              <input aria-label="Email" className={inputCls} placeholder="Email (to invite)" type="email" value={s.email} onChange={(e) => set(s.id, { email: e.target.value })} />
              <select aria-label="Role" className={inputCls} value={s.role} onChange={(e) => set(s.id, { role: e.target.value as StaffRole })}>
                {ROLES.slice(1).map((r) => <option key={r.id} value={r.id}>{r.label}</option>)}
              </select>
              <button aria-label="Remove" className="grid size-11 place-items-center rounded-xl text-muted hover:bg-surface-2" onClick={() => up({ staff: d.staff.filter((x) => x.id !== s.id) })}><Trash2 size={18} /></button>
            </motion.div>
          ))}
        </AnimatePresence>
        <Button variant="soft" onClick={add} className="justify-self-start"><Plus size={18} />Add a coach</Button>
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
          <label className="inline-flex min-h-11 cursor-pointer items-center gap-2 rounded-xl bg-primary-soft px-5 font-semibold text-on-primary-soft">
            <Upload size={18} />Upload CSV<input type="file" accept=".csv,.txt,.tsv" className="hidden" onChange={(e) => onFile(e.target.files?.[0])} />
          </label>
          <Button variant="ghost" onClick={() => up({ rosterText: SAMPLE })}><Wand2 size={18} />Try a sample roster</Button>
        </div>
        {count > 0 && (
          <Card initial={{ opacity: 0, y: 8 }} animate={{ opacity: 1, y: 0 }}>
            <p className="mb-2 font-semibold">{count} players found</p>
            <ul className="divide-y divide-line text-sm">
              {preview.map((p, i) => (
                <li key={i} className="flex items-center gap-3 py-2">
                  <span className="grid size-8 place-items-center rounded-lg bg-primary font-bold text-on-primary">{p.number ?? '–'}</span>
                  <span className="flex-1 font-medium">{p.first} {p.last}</span>
                  <span className="text-muted">{p.positions.join(' / ')}</span>
                  {p.grade && <span className="text-muted">Gr {p.grade}</span>}
                </li>
              ))}
            </ul>
          </Card>
        )}
      </div>
    </div>
  )
}

function StepBuild({ d, run, onDone }: { d: Draft; run: () => Promise<{ staff: number; players: number; plays: number; depth: number }>; onDone: () => void }) {
  const [res, setRes] = useState<Awaited<ReturnType<typeof run>> | null>(null)
  const [shown, setShown] = useState(0)
  useEffect(() => { run().then(setRes) }, []) // eslint-disable-line react-hooks/exhaustive-deps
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
            <motion.span initial={{ scale: 0 }} animate={{ scale: 1 }} transition={spring} className="grid size-8 place-items-center rounded-full bg-primary text-on-primary"><Check size={18} /></motion.span>{t}
          </motion.li>
        ))}
      </ul>
      {res && shown >= items.length && (
        <motion.div initial={{ opacity: 0, y: 10 }} animate={{ opacity: 1, y: 0 }} transition={spring} className="mt-8">
          <Button onClick={onDone} data-testid="enter">Enter your program<ChevronRight size={18} /></Button>
        </motion.div>
      )}
    </div>
  )
}

function LivePreview({ d, rosterCount }: { d: Draft; rosterCount: number }) {
  const name = d.school || 'Your School'
  return (
    <div className="sticky top-10">
      <p className="mb-3 text-sm font-semibold text-muted">Live preview</p>
      <Card className="overflow-hidden p-0">
        <div className="bg-primary p-5 text-on-primary">
          <div className="flex items-center gap-3">
            <div className="grid size-12 place-items-center rounded-xl bg-secondary font-display text-2xl font-bold text-on-secondary">{(d.mascot || name)[0]?.toUpperCase()}</div>
            <div>
              <div className="font-display text-2xl leading-none font-bold">{name}</div>
              <div className="text-sm opacity-90">{d.mascot || 'Mascot'} Football</div>
            </div>
          </div>
        </div>
        <div className="grid gap-3 p-5">
          <p className="font-semibold">Good afternoon, {d.coachName.split(' ').slice(-1)[0] || 'Coach'}.</p>
          <div className="grid grid-cols-3 gap-2 text-center">
            {[['Players', rosterCount], ['Coaches', d.staff.length + 1], ['Plays', 3]].map(([k, v]) => (
              <div key={k} className="rounded-xl bg-surface-2 p-2"><div className="font-display text-2xl font-bold text-primary-text">{v}</div><div className="text-xs text-muted">{k}</div></div>
            ))}
          </div>
          <div className="flex gap-2"><span className="rounded-lg bg-primary px-3 py-2 text-sm font-semibold text-on-primary">Primary</span>
            <span className="rounded-lg bg-secondary px-3 py-2 text-sm font-semibold text-on-secondary">Secondary</span>
            <span className="rounded-lg bg-primary-soft px-3 py-2 text-sm font-semibold text-on-primary-soft">Soft</span></div>
        </div>
      </Card>
    </div>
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
