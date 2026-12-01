import { useEffect, useState } from 'react'
import { useParams } from 'react-router'
import { useApp } from '../app/store'
import { acceptInvite, authErrorText, JoinError, readInvite, signOut, type Invite } from '../sync/cloud'
import { ROLE_LABEL, SIDE_LABEL } from '../sync/roles'
import { useCloud } from '../sync/state'
import { Button, Field, inputCls, Slab } from '../ui/kit'
import { AccountPage, ErrorLine, goDoc, NotConfigured, SignInForm } from './ui'

const roleText = (inv: Invite) => `${ROLE_LABEL[inv.role]}${inv.side && inv.role === 'position' ? `, ${SIDE_LABEL[inv.side].toLowerCase()}` : ''}`

/** /join/:teamId/:code — sign in, then accept the invite. */
export default function JoinPage() {
  const { teamId = '', code = '' } = useParams()
  const team = useApp((s) => s.team)
  const { configured, authReady, user, link } = useCloud()
  const [invite, setInvite] = useState<Invite | null | 'missing'>(null)
  const [name, setName] = useState('')
  const [busy, setBusy] = useState(false)
  const [joined, setJoined] = useState(false)
  const [err, setErr] = useState<string | null>(null)
  const here = `/join/${teamId}/${code}`
  const alreadyHere = link?.teamId === teamId

  useEffect(() => {
    if (!user) return
    setName((n) => n || user.name || '')
    readInvite(teamId, code).then((i) => setInvite(i ?? 'missing')).catch((e) => { setInvite('missing'); setErr(authErrorText(e)) })
  }, [user, teamId, code])

  // After joining, go in as soon as the team's data has arrived.
  useEffect(() => { if ((joined || alreadyHere) && team && link?.teamId === teamId) goDoc('/', true) }, [joined, alreadyHere, team, link, teamId])

  const join = async () => {
    setBusy(true); setErr(null)
    try { await acceptInvite(teamId, code, name.trim()); setJoined(true) } catch (e) { setErr(e instanceof JoinError ? e.message : authErrorText(e)) } finally { setBusy(false) }
  }

  if (!configured) {
    return <AccountPage title="You’re invited" sub="Your coach sent you a link to join the team’s staff."><NotConfigured /></AccountPage>
  }

  if (!user || !authReady) {
    return (
      <AccountPage title="You’re invited"
        sub={<>
          <p>Your coach invited you to the team on Gridiron Coach: the playbook, depth chart and film, on your laptop or iPad.</p>
          <p className="mt-3">Sign in to see the invite and join. It takes a minute and there’s no password.</p>
        </>}>
        {configured && !authReady ? <p className="font-semibold" role="status">Checking sign-in</p> : <SignInForm next={here} />}
      </AccountPage>
    )
  }

  if (joined) {
    return (
      <AccountPage title="You’re on the staff" sub="Downloading the team to this device. After this it all works offline.">
        <p className="font-semibold" role="status">Downloading the playbook</p>
      </AccountPage>
    )
  }

  if (invite === 'missing') {
    return (
      <AccountPage title="This invite can’t be used" sub="The link may be mistyped, revoked or already used.">
        <p className="text-muted">Ask your head coach to send a new invite link. You’re signed in as <b className="text-ink">{user.email}</b>.</p>
        {err && <ErrorLine>{err}</ErrorLine>}
        <Button className="mt-6 -ml-3" onClick={() => void signOut()}>Sign out</Button>
      </AccountPage>
    )
  }

  const usable = invite && !invite.usedBy && invite.expiresAt > Date.now()
  return (
    <AccountPage title={invite ? `Join ${invite.teamName}` : 'You’re invited'}
      sub={invite ? <p>You’re invited as <b className="text-ink">{roleText(invite)}</b>. Signed in as <b className="text-ink">{user.email}</b>.</p> : <p>Loading your invite.</p>}>
      {invite && (
        <div className="grid gap-6">
          {!usable && <ErrorLine>{invite.usedBy ? 'This invite has already been used.' : 'This invite has expired.'} Ask your head coach for a new one.</ErrorLine>}
          <Field label="Your name" hint="How the rest of the staff will see you.">
            <input className={inputCls} autoComplete="name" value={name} onChange={(e) => setName(e.target.value)} placeholder="Coach Ortiz" />
          </Field>
          {team && !alreadyHere && (
            <p className="border-l-4 border-secondary bg-surface-2 py-2 pr-3 pl-3 text-sm">This device has <b>{team.school}</b> on it. Joining replaces it with {invite.teamName}. Films you added stay on this device.</p>
          )}
          <Slab onClick={join} disabled={busy || !usable || name.trim().length < 2} className="justify-self-start" data-testid="join">{busy ? 'Joining' : 'Join the staff'}</Slab>
        </div>
      )}
      {err && <ErrorLine>{err}</ErrorLine>}
      <Button className="mt-6 -ml-3" onClick={() => void signOut()}>Not you? Sign out</Button>
    </AccountPage>
  )
}
