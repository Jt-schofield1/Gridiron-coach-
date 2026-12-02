import { AnimatePresence, motion } from 'motion/react'
import { useEffect, useState, type FormEvent, type ReactNode } from 'react'
import { Check, ChevronLeft, CloudOff, Mail } from 'lucide-react'
import { useApp } from '../app/store'
import { authErrorText, myTeams, openTeam, sendEmailLink, type MyTeam } from '../sync/cloud'
import { ROLE_LABEL } from '../sync/roles'
import { useCloud } from '../sync/state'
import { Button, Field, inputCls, Panel, Slab, spring } from '../ui/kit'

/**
 * Sign-in pages are served WITHOUT cross-origin isolation (see vercel.json): Firebase's auth iframe
 * doesn't work in an isolated page, which the rest of the app needs for
 * multithreaded film AI. So moving between the two is a full page load, not a client-side route change.
 */
export function goDoc(path: string, replace = false) {
  if (replace) location.replace(path)
  else location.assign(path)
}

/** Full-screen page for sign-in and join, outside the app shell (works before there is a team on the device). */
export function AccountPage({ title, sub, children, aside }: { title: string; sub: ReactNode; children: ReactNode; aside?: ReactNode }) {
  const team = useApp((s) => s.team)
  return (
    <div className="relative min-h-full bg-bg text-ink">
      <div aria-hidden className="absolute inset-y-0 left-0 flex w-3">
        <span className="w-1.5 bg-primary" /><span className="w-0.5 bg-surface" /><span className="w-1 bg-secondary" />
      </div>
      <div className="mx-auto max-w-6xl px-6 pt-5 pb-16 md:px-12">
        <div className="flex min-h-12 items-center justify-between gap-3">
          {team
            ? <Button onClick={() => goDoc('/')} className="-ml-3"><ChevronLeft size={18} />Back to {team.school}</Button>
            : <Button onClick={() => goDoc('/welcome')} className="-ml-3"><ChevronLeft size={18} />Set up a program instead</Button>}
          <span className="font-display text-2xl">{team?.school ?? 'Gridiron Coach'}</span>
        </div>
        <div className="mt-10 grid items-start gap-10 lg:mt-16 lg:grid-cols-[1fr_460px] lg:gap-16">
          <div>
            <h1 className="font-display text-6xl text-balance md:text-7xl">{title}</h1>
            <div className="mt-4 max-w-xl text-lg text-muted">{sub}</div>
            {aside}
          </div>
          <Panel cut className="p-7 md:p-8">{children}</Panel>
        </div>
      </div>
    </div>
  )
}

/** Shown on sign-in and join when this copy of the app has no cloud behind it: reassure, then send the coach back to work. */
export function NotConfigured() {
  const team = useApp((s) => s.team)
  return (
    <div data-testid="cloud-off">
      <div className="flex items-center gap-3">
        <CloudOff className="shrink-0 text-muted" />
        <h2 className="font-display text-3xl">Sync isn’t switched on</h2>
      </div>
      <p className="mt-3 text-muted">This copy of the app runs on this device only, so there’s no account to sign in to yet. Nothing is lost:</p>
      <ul className="mt-3 grid gap-2">
        {['Everything saves here as you go', 'It all works with no signal on the sideline', 'Staff and your other devices join once sync is on'].map((t) => (
          <li key={t} className="flex items-start gap-3 font-semibold"><Check size={18} className="mt-0.5 shrink-0 text-primary-text" />{t}</li>
        ))}
      </ul>
      <Slab className="mt-7" onClick={() => goDoc(team ? '/' : '/welcome')}>{team ? `Back to ${team.mascot || team.school}` : 'Set up your program'}</Slab>
    </div>
  )
}

export function ErrorLine({ children }: { children: ReactNode }) {
  return <p role="alert" className="mt-4 border-l-4 border-primary bg-surface-2 py-2 pr-3 pl-3 font-semibold">{children}</p>
}

/** Email link (passwordless) sign-in. `next` is where to land after an email link is opened. */
export function SignInForm({ next }: { next: string }) {
  const configured = useCloud((s) => s.configured)
  const [email, setEmail] = useState('')
  const [busy, setBusy] = useState<'email' | null>(null)
  const [sent, setSent] = useState(false)
  const [err, setErr] = useState<string | null>(null)
  if (!configured) return <NotConfigured />

  const send = async (e: FormEvent) => {
    e.preventDefault()
    setErr(null); setBusy('email')
    try { await sendEmailLink(email.trim(), next); setSent(true) } catch (x) { setErr(authErrorText(x)) } finally { setBusy(null) }
  }

  return (
    <AnimatePresence mode="wait" initial={false}>
      {sent ? (
        <motion.div key="sent" role="status" initial={{ opacity: 0, y: 8 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0 }} transition={spring}>
          <Mail className="text-primary-text" size={28} />
          <h2 className="mt-3 font-display text-4xl">Check your email</h2>
          <p className="mt-2 text-muted">We sent a sign-in link to <b className="text-ink">{email}</b>. Open it on this device and you’re in. No password needed.</p>
          <Button variant="line" className="mt-6" onClick={() => setSent(false)}>Use a different email</Button>
        </motion.div>
      ) : (
        <motion.div key="form" initial={{ opacity: 0, y: 8 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0 }} transition={spring}>
          <form onSubmit={send} className="grid gap-6">
            <Field label="Email" hint="We’ll email you a link that signs you in. No password to remember.">
              <input className={inputCls} type="email" autoComplete="email" inputMode="email" required value={email} onChange={(e) => setEmail(e.target.value)} placeholder="coach@school.org" />
            </Field>
            <Slab type="submit" disabled={busy !== null || !email.includes('@')} className="justify-self-start" data-testid="send-link">
              {busy === 'email' ? 'Sending link' : 'Email me a sign-in link'}
            </Slab>
          </form>
          {err && <ErrorLine>{err}</ErrorLine>}
        </motion.div>
      )}
    </AnimatePresence>
  )
}

/** Teams this account already belongs to, to open on this device. */
export function TeamPicker({ onOpened, replaceWarning }: { onOpened: () => void; replaceWarning?: string }) {
  const [teams, setTeams] = useState<MyTeam[] | null>(null)
  const [busy, setBusy] = useState<string | null>(null)
  const [err, setErr] = useState<string | null>(null)
  useEffect(() => { myTeams().then(setTeams).catch(() => setTeams([])) }, [])
  if (!teams?.length) return null
  const open = async (t: MyTeam) => {
    setBusy(t.teamId); setErr(null)
    try { await openTeam(t); onOpened() } catch (e) { setErr(authErrorText(e)) } finally { setBusy(null) }
  }
  return (
    <div className="mt-6">
      <h3 className="font-semibold">Your teams</h3>
      {replaceWarning && <p className="mt-1 text-sm text-muted">{replaceWarning}</p>}
      <ul className="mt-2 border-t border-line">
        {teams.map((t) => (
          <li key={t.teamId} className="flex min-h-14 items-center gap-3 border-b border-line py-2">
            <span className="min-w-0 flex-1"><span className="block truncate font-semibold">{t.teamName}</span><span className="text-sm text-muted">{ROLE_LABEL[t.role]}</span></span>
            <Button variant="soft" disabled={busy !== null} onClick={() => open(t)}>{busy === t.teamId ? 'Opening' : 'Open here'}</Button>
          </li>
        ))}
      </ul>
      {err && <ErrorLine>{err}</ErrorLine>}
    </div>
  )
}
