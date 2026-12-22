import { useLiveQuery } from 'dexie-react-hooks'
import { AnimatePresence, motion, useReducedMotion } from 'motion/react'
import { useEffect, useRef, useState, type ReactNode } from 'react'
import { useNavigate } from 'react-router'
import { Check, RotateCcw } from 'lucide-react'
import { db } from '../data/db'
import { LEVELS, ROLES } from '../data/labels'
import { eraseLocalData } from '../data/reset'
import type { Level, Team } from '../data/types'
import { nearestLevel } from '../data/level'
import { autoDepth } from '../roster/autoDepth'
import { useApp } from '../app/store'
import { useDocumentTitle } from '../app/useDocumentTitle'
import { Button, Chip, Field, Group, HashRule, inputCls, pageCls, Segmented, spring, titleCls } from '../ui/kit'
import { ColorPicker, TeamPreview } from '../ui/teamLook'
import Credits from './Credits'

/**
 * Program settings. Every change applies live and saves to this device as it's made.
 * Sections are plain <Section>s in order; a cloud "Sync" section slots in above "Start over".
 */
export default function SettingsPage() {
  useDocumentTitle('Settings')
  const team = useApp((s) => s.team)!
  const setTeam = useApp((s) => s.setTeam)
  const players = useLiveQuery(() => db.players.count(), []) ?? 0
  const coaches = useLiveQuery(() => db.staff.count(), []) ?? 1
  const [saved, setSaved] = useState(0)

  const save = async (patch: Partial<Team>) => {
    const cur = useApp.getState().team!
    await setTeam({ ...cur, ...patch })
    setSaved(Date.now())
  }

  /** Turn a level off: its players move to the closest remaining level, whose depth chart is built if it has none. */
  const dropLevel = async (gone: Level) => {
    const levels = team.levels.filter((x) => x !== gone)
    const to = nearestLevel(gone, levels)
    const moved = await db.transaction('rw', [db.players, db.depth], async () => {
      const n = await db.players.where('level').equals(gone).modify({ level: to })
      const hasCharts = (await db.depth.filter((c) => c.id.endsWith(`-${to}`)).count()) > 0
      if (n && !hasCharts) await db.depth.bulkPut(autoDepth(await db.players.toArray(), to))
      return n
    })
    await save({ levels })
    if (moved) setNote(`${moved} player${moved === 1 ? '' : 's'} moved to ${LEVELS.find((x) => x.id === to)!.label}.`)
  }
  const [note, setNote] = useState<string | null>(null)

  // Text fields keep what's typed; the team record only takes values that are valid.
  const [text, setText] = useState({ school: team.school, mascot: team.mascot, state: team.state ?? '', coachName: team.coachName })
  const schoolOk = text.school.trim().length > 1
  const nameOk = text.coachName.trim().length > 1
  const edit = (k: keyof typeof text, v: string) => {
    setText((t) => ({ ...t, [k]: v }))
    if ((k === 'school' || k === 'coachName') && v.trim().length < 2) return
    void save({ [k]: v.trim() })
    // The head coach's staff entry carries the same name.
    if (k === 'coachName') void db.staff.filter((s) => s.name === team.coachName).modify({ name: v.trim() })
  }

  return (
    <div className={pageCls}>
      <header className="flex flex-wrap items-end justify-between gap-x-6 gap-y-2">
        <div>
          <h1 className={titleCls}>Settings</h1>
          <p className="mt-2 text-lg text-muted">Changes save on this device as you make them.</p>
        </div>
        <SavedNote at={saved} />
      </header>

      <div className="mt-8 grid gap-10 md:grid-cols-[minmax(0,1fr)_220px] lg:grid-cols-[minmax(0,1fr)_320px] lg:gap-14">
        <div>
          <Section title="Program" sub="How your program shows up on every screen and export.">
            <div className="grid gap-5">
              <Field label="School" hint={schoolOk ? undefined : 'Enter the school name to save it.'}>
                <input className={inputCls} value={text.school} onChange={(e) => edit('school', e.target.value)} aria-invalid={!schoolOk} />
              </Field>
              <div className="grid grid-cols-[minmax(0,1fr)_7rem] gap-4">
                <Field label="Mascot"><input className={inputCls} value={text.mascot} onChange={(e) => edit('mascot', e.target.value)} placeholder="Eagles" /></Field>
                <Field label="State"><input className={inputCls} value={text.state} onChange={(e) => edit('state', e.target.value)} placeholder="OH" maxLength={20} /></Field>
              </div>
              <Group label="Levels you coach" hint={team.levels.length === 1 ? 'Keep at least one level.' : 'Turning a level off moves its players to the closest level you still coach.'}>
                <div className="flex flex-wrap gap-2">
                  {LEVELS.map((l) => {
                    const on = team.levels.includes(l.id)
                    return <Chip key={l.id} on={on} onClick={() => {
                      if (on && team.levels.length === 1) return
                      if (on) void dropLevel(l.id)
                      else void save({ levels: LEVELS.map((x) => x.id).filter((x) => x === l.id || team.levels.includes(x)) })
                    }}>{l.label}</Chip>
                  })}
                </div>
              </Group>
              {note && <p role="status" className="text-sm font-semibold">{note}</p>}
            </div>
          </Section>

          <Section title="You" sub="Your name on the home screen and on the jersey preview.">
            <div className="grid gap-5">
              <Field label="Your name" hint={nameOk ? undefined : 'Enter your name to save it.'}>
                <input className={inputCls} value={text.coachName} onChange={(e) => edit('coachName', e.target.value)} aria-invalid={!nameOk} />
              </Field>
              <Group label="Your role">
                <Segmented label="Your role" value={team.coachRole} onChange={(v) => void save({ coachRole: v })}
                  options={ROLES.slice(0, 4).map((r) => ({ id: r.id, label: r.label }))} />
              </Group>
            </div>
          </Section>

          <Section title="Team colors" sub="Up to three. Every screen repaints as you pick and stays readable.">
            <ColorPicker colors={team.colors} mode={team.mode} onChange={(p) => void save(p)} />
          </Section>

          {/* A "Sync" section (cloud sign-in and backup) goes here. */}

          <Section title="Credits" sub="Licences and attributions for the 3D players and the film room's AI models.">
            <div className="grid gap-8">
              <Credits />
              <SimCredits />
            </div>
          </Section>

          <StartOver school={team.school} />
        </div>

        <aside aria-label="Preview" className="hidden md:block">
          <div className="sticky top-8">
            <TeamPreview school={team.school} mascot={team.mascot} coachName={team.coachName} levels={team.levels.length} players={players} coaches={coaches} />
          </div>
        </aside>
      </div>
    </div>
  )
}

function Section({ title, sub, children }: { title: string; sub: string; children: ReactNode }) {
  return (
    <section className="pb-10" aria-label={title}>
      <HashRule className="mb-6" />
      <h2 className="font-display text-4xl">{title}</h2>
      <p className="mt-1 mb-6 max-w-lg text-muted">{sub}</p>
      {children}
    </section>
  )
}

function SavedNote({ at }: { at: number }) {
  const [hidden, setHidden] = useState(0)
  useEffect(() => {
    if (!at) return
    const t = setTimeout(() => setHidden(at), 1800)
    return () => clearTimeout(t)
  }, [at])
  const show = at > 0 && hidden !== at
  return (
    <p aria-live="polite" className="flex min-h-11 items-center">
      <AnimatePresence>
        {show && (
          <motion.span key="saved" initial={{ opacity: 0, x: -8 }} animate={{ opacity: 1, x: 0 }} exit={{ opacity: 0 }} transition={spring}
            className="inline-flex items-center gap-2 font-semibold text-primary-text">
            <Check size={18} />Saved
          </motion.span>
        )}
      </AnimatePresence>
    </p>
  )
}

/** Licensed work the 3D players ship with (attribution the licences ask for). Details: src/sim3d/ASSETS.md. */
function SimCredits() {
  const link = 'font-semibold text-primary-text underline underline-offset-2'
  return (
    <div className="grid gap-2 text-sm leading-relaxed">
      <h3 className="text-base font-semibold">3D players</h3>
      <ul className="grid list-disc gap-1 pl-5">
        <li>Bodies: Universal Animation Library by Quaternius (CC0).</li>
        <li>Motion capture: <a className={link} href="http://mocap.cs.cmu.edu" target="_blank" rel="noreferrer">CMU Graphics Lab Motion Capture Database</a>, created with funding from NSF EIA-0196217.</li>
        <li>Backpedal motion: <a className={link} href="https://www.ianxmason.com/100style/" target="_blank" rel="noreferrer">The 100STYLE Dataset – Ian Mason</a>, licensed <a className={link} href="https://creativecommons.org/licenses/by/4.0/" target="_blank" rel="noreferrer">CC BY 4.0</a>, retargeted onto our players.</li>
        <li>Finger grips: <a className={link} href="https://github.com/kevintngo/handcraft" target="_blank" rel="noreferrer">Handcraft</a> by Kevin Ngo, MIT licence, retargeted onto our players.</li>
      </ul>
    </div>
  )
}

/** Wipes local data behind an inline confirmation (not a browser dialog), then restarts onboarding. */
function StartOver({ school }: { school: string }) {
  const nav = useNavigate()
  const clear = useApp((s) => s.clear)
  const reduce = useReducedMotion()
  const [asking, setAsking] = useState(false)
  const [busy, setBusy] = useState(false)
  const opener = useRef<HTMLButtonElement>(null)
  const close = () => { setAsking(false); requestAnimationFrame(() => opener.current?.focus()) }
  const erase = async () => {
    setBusy(true)
    await eraseLocalData()
    clear()
    nav('/welcome', { replace: true })
  }
  return (
    <section className="pb-6" aria-label="Start over">
      <HashRule className="mb-6" />
      <h2 className="font-display text-4xl">Start over</h2>
      <p className="mt-1 mb-6 max-w-lg text-muted">Erase this program from this device and set up again from the first step.</p>
      {!asking && (
        <Button ref={opener} variant="line" onClick={() => setAsking(true)}><RotateCcw size={18} />Start over</Button>
      )}
      <AnimatePresence initial={false}>
        {asking && (
          <motion.div key="confirm" role="alertdialog" aria-modal="false" aria-labelledby="erase-title" aria-describedby="erase-body"
            initial={reduce ? { opacity: 0 } : { opacity: 0, y: -6 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0 }} transition={spring}
            onKeyDown={(e) => { if (e.key === 'Escape') close() }}
            className="max-w-xl border-l-4 border-primary bg-surface p-5">
            <h3 id="erase-title" className="text-lg font-bold">Erase {school}?</h3>
            <p id="erase-body" className="mt-1 text-muted">Your roster, plays, depth charts, staff and film on this device go away for good. This can’t be undone.</p>
            <div className="mt-5 flex flex-wrap items-center gap-3">
              <Button variant="line" onClick={erase} disabled={busy} data-testid="erase">{busy ? 'Erasing' : 'Erase everything'}</Button>
              <Button variant="soft" autoFocus onClick={close} disabled={busy}>Keep my program</Button>
            </div>
          </motion.div>
        )}
      </AnimatePresence>
    </section>
  )
}
