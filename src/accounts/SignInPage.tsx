import { useEffect, useState, type FormEvent } from 'react'
import { useNavigate, useSearchParams } from 'react-router'
import { useApp } from '../app/store'
import { authErrorText, completeEmailLink, createCloudTeam, isEmailLink, rememberedEmail, signOut } from '../sync/cloud'
import { useCloud } from '../sync/state'
import { Button, Field, inputCls, Slab } from '../ui/kit'
import { AccountPage, ErrorLine, goDoc, NotConfigured, SignInForm, TeamPicker } from './ui'

/** /signin: sign in (or finish an emailed sign-in link), then connect this device to a team. */
export default function SignInPage() {
  const [params] = useSearchParams()
  const next = params.get('next') || '/staff'
  const nav = useNavigate()
  const team = useApp((s) => s.team)
  const { configured, authReady, user, link } = useCloud()
  const [confirm, setConfirm] = useState<string | null>(null) // email link opened on a different device: ask for the address
  const [finishing, setFinishing] = useState(false)
  const [waitingForTeam, setWaitingForTeam] = useState(false)
  const [busy, setBusy] = useState(false)
  const [err, setErr] = useState<string | null>(null)

  // Finish an email sign-in link.
  useEffect(() => {
    if (!configured) return
    let dead = false
    void isEmailLink(location.href).then(async (yes) => {
      if (!yes || dead) return
      const email = rememberedEmail()
      if (!email) { setConfirm(''); return }
      setFinishing(true)
      try { await completeEmailLink(email, location.href) } catch (e) { setErr(authErrorText(e)) } finally { if (!dead) setFinishing(false) }
    })
    return () => { dead = true }
  }, [configured])

  // Signed in and already connected: carry on to wherever the link was going.
  useEffect(() => {
    if (!user) return
    if (next.startsWith('/join/')) nav(next, { replace: true })
    else if (link && team) goDoc(waitingForTeam ? '/' : next, true)
  }, [user, link, team, next, nav, waitingForTeam])

  const finishWithEmail = async (e: FormEvent) => {
    e.preventDefault()
    setFinishing(true); setErr(null)
    try { await completeEmailLink(confirm!.trim(), location.href); setConfirm(null) } catch (x) { setErr(authErrorText(x)) } finally { setFinishing(false) }
  }
  const turnOn = async () => {
    if (!team) return
    setBusy(true); setErr(null)
    try { await createCloudTeam(team); goDoc(next, true) } catch (e) { setErr(authErrorText(e)) } finally { setBusy(false) }
  }

  if (confirm !== null && !user) {
    return (
      <AccountPage title="One more step" sub="You opened the sign-in link on a different device or browser. Confirm the email address it was sent to.">
        <form onSubmit={finishWithEmail} className="grid gap-6">
          <Field label="Email"><input className={inputCls} type="email" autoComplete="email" required value={confirm} onChange={(e) => setConfirm(e.target.value)} /></Field>
          <Slab type="submit" disabled={finishing || !confirm.includes('@')} className="justify-self-start">{finishing ? 'Signing in' : 'Sign in'}</Slab>
        </form>
        {err && <ErrorLine>{err}</ErrorLine>}
      </AccountPage>
    )
  }

  if (!configured) {
    return (
      <AccountPage title="Your program lives on this device"
        sub={<p>Your playbook, roster and depth chart are saved on this device and work without a connection. Signing in to share with your staff comes with sync.</p>}>
        <NotConfigured />
      </AccountPage>
    )
  }

  if (!user || !authReady) {
    return (
      <AccountPage title="Sign in to sync"
        sub={<>
          <p>Share one playbook, roster and depth chart with your staff, and keep it in step on your laptop and iPad.</p>
          <p className="mt-3">Signing in is optional. The app keeps working on this device without it, even with no signal on the sideline.</p>
        </>}>
        {finishing || (configured && !authReady) ? <p className="font-semibold" role="status">Signing you in</p> : <SignInForm next={next} />}
        {err && <ErrorLine>{err}</ErrorLine>}
      </AccountPage>
    )
  }

  if (waitingForTeam) {
    return (
      <AccountPage title="Opening your team" sub="Downloading the playbook, roster and depth chart to this device. After this it all works offline.">
        <p className="font-semibold" role="status">Downloading</p>
      </AccountPage>
    )
  }

  return (
    <AccountPage title={team ? 'Turn on sync' : 'You’re signed in'}
      sub={<p>Signed in as <b className="text-ink">{user.email ?? user.name}</b>.</p>}>
      {team ? (
        <div>
          <h2 className="font-display text-4xl">{team.school}</h2>
          <p className="mt-2 text-muted">Upload this program to your account so your staff can join it and your other devices stay in step. It stays on this device too.</p>
          <Slab className="mt-6" onClick={turnOn} disabled={busy} data-testid="turn-on-sync">{busy ? 'Uploading' : 'Turn on sync'}</Slab>
          <TeamPicker onOpened={() => setWaitingForTeam(true)} replaceWarning={`Opening a team here replaces ${team.school} on this device.`} />
        </div>
      ) : (
        <div>
          <TeamPicker onOpened={() => setWaitingForTeam(true)} />
          <p className="mt-6 text-muted">Joining a staff? Open the invite link your head coach sent you. Starting your own program? Set it up first, then turn on sync.</p>
          <Button variant="line" className="mt-4" onClick={() => goDoc('/welcome')}>Set up a program</Button>
        </div>
      )}
      <Button className="mt-6 -ml-3" onClick={() => void signOut()}>Sign out</Button>
      {err && <ErrorLine>{err}</ErrorLine>}
    </AccountPage>
  )
}
