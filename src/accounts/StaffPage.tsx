import { useLiveQuery } from 'dexie-react-hooks'
import { AnimatePresence, motion } from 'motion/react'
import { useEffect, useMemo, useState, type FormEvent, type ReactNode } from 'react'
import { useNavigate } from 'react-router'
import { Check, Cloud, CloudOff, Copy, Link2, Share } from 'lucide-react'
import { db } from '../data/db'
import type { Side, Staff } from '../data/types'
import { useApp } from '../app/store'
import {
  authErrorText, createCloudTeam, createInvite, leaveOnThisDevice, removeMember, revokeInvite, setMemberRole, signOut, watchInvites, watchMembers,
  type Invite, type Member,
} from '../sync/cloud'
import { ROLE_LABEL, ROLES, SIDE_LABEL, type Role } from '../sync/roles'
import { statusLabel, useCloud } from '../sync/state'
import { useRole } from '../sync/useRole'
import { Button, Field, HashRule, inputCls, pageCls, Panel, Segmented, Slab, spring, titleCls } from '../ui/kit'
import { ErrorLine, goDoc, TeamPicker } from './ui'

const INVITABLE: Role[] = ROLES.filter((r) => r !== 'head')
const days = (ms: number) => Math.max(1, Math.round((ms - Date.now()) / 864e5))
const initials = (name: string) => name.split(/\s+/).filter(Boolean).slice(0, 2).map((w) => w[0]?.toUpperCase()).join('') || '?'

/** /staff: who's on the staff, their roles, invites, and this device's sync. */
export default function StaffPage() {
  const team = useApp((s) => s.team)!
  const { configured, user, link } = useCloud()
  const { manageStaff } = useRole()
  const staff = useLiveQuery(() => db.staff.toArray(), []) ?? []
  const [members, setMembers] = useState<Member[] | null>(null)
  const [invites, setInvites] = useState<Invite[]>([])
  const [prefill, setPrefill] = useState<{ role: Role; email: string; key: number } | null>(null)

  const online = !!(link && user && user.uid === link.uid)
  useEffect(() => (online ? watchMembers(link!.teamId, setMembers) : setMembers(null)), [online, link])
  useEffect(() => (online && manageStaff ? watchInvites(link!.teamId, setInvites) : setInvites([])), [online, manageStaff, link])

  // Staff entered during setup who haven't joined yet.
  const notJoined = useMemo(() => {
    const emails = new Set((members ?? []).map((m) => m.email?.toLowerCase()).filter(Boolean))
    const names = new Set((members ?? []).map((m) => m.name.trim().toLowerCase()).filter(Boolean))
    const invited = new Set(invites.map((i) => i.email).filter(Boolean))
    return staff
      .filter((s) => s.role !== 'head' && !(s.email && emails.has(s.email.toLowerCase())) && !names.has(s.name.trim().toLowerCase()))
      .map((s) => ({ ...s, pending: !!(s.email && invited.has(s.email.toLowerCase())) }))
  }, [staff, members, invites])

  return (
    <div className={pageCls}>
      <h1 className={titleCls}>Staff</h1>
      <p className="mt-2 max-w-2xl text-muted">Who can see and change what. Coordinators edit their side of the ball, position coaches and assistants keep the roster and film, players see the playbook and depth chart.</p>

      <div className="mt-8 grid items-start gap-8 lg:grid-cols-[1fr_400px]">
        <div className="grid gap-10">
          <section aria-labelledby="staff-h">
            <h2 id="staff-h" className="font-display text-4xl">On the staff</h2>
            <HashRule className="mt-2" />
            <ul>
              {members
                ? [...members].sort((a, b) => ROLES.indexOf(a.role) - ROLES.indexOf(b.role) || a.name.localeCompare(b.name)).map((m) => <MemberRow key={m.uid} m={m} me={m.uid === user?.uid} manage={manageStaff} teamId={link!.teamId} />)
                : <LocalRow s={{ id: 'me', name: team.coachName, role: link?.role ?? 'head', invited: false }} me />}
            </ul>
          </section>

          {notJoined.length > 0 && (
            <section aria-labelledby="pending-h">
              <h2 id="pending-h" className="font-display text-4xl">Not on the app yet</h2>
              <HashRule className="mt-2" />
              <ul>
                {notJoined.map((s) => (
                  <LocalRow key={s.id} s={s} pending={s.pending}
                    action={online && manageStaff ? <Button variant="soft" onClick={() => setPrefill({ role: s.role, email: s.email ?? '', key: Date.now() })}>Invite</Button> : undefined} />
                ))}
              </ul>
            </section>
          )}

          {online && manageStaff && invites.length > 0 && (
            <section aria-labelledby="inv-h">
              <h2 id="inv-h" className="font-display text-4xl">Open invites</h2>
              <HashRule className="mt-2" />
              <ul>
                <AnimatePresence initial={false}>
                  {invites.map((i) => (
                    <motion.li key={i.code} layout exit={{ opacity: 0, x: -24 }} transition={spring} className="flex min-h-16 flex-wrap items-center gap-x-4 gap-y-1 border-b border-line py-2">
                      <span className="min-w-0 flex-1">
                        <span className="block font-semibold">{ROLE_LABEL[i.role]}{i.side ? `, ${SIDE_LABEL[i.side].toLowerCase()}` : ''}</span>
                        <span className="text-sm text-muted">{i.email ?? 'Anyone with the link'}. Expires in {days(i.expiresAt)} day{days(i.expiresAt) === 1 ? '' : 's'}</span>
                      </span>
                      <CopyButton text={`${location.origin}/join/${link!.teamId}/${i.code}`} label="Copy link" />
                      <Button onClick={() => void revokeInvite(link!.teamId, i.code)}>Revoke</Button>
                    </motion.li>
                  ))}
                </AnimatePresence>
              </ul>
            </section>
          )}
        </div>

        <div className="grid gap-6">
          <SyncPanel />
          {configured && online && manageStaff && <InvitePanel teamId={link!.teamId} teamName={[team.school, team.mascot].filter(Boolean).join(' ')} prefill={prefill} />}
          {(!configured || !online) && manageStaff && staff.length > 1 && (
            <p className="text-sm text-muted">Invite links need cloud sync. Once it’s on, each coach gets a link that signs them in with the right permissions.</p>
          )}
        </div>
      </div>
    </div>
  )
}

function Avatar({ name, primary }: { name: string; primary?: boolean }) {
  return <span aria-hidden className={`cut-sm grid size-11 shrink-0 place-items-center font-jersey text-lg ${primary ? 'bg-primary text-on-primary' : 'bg-surface-2 text-ink'}`}>{initials(name)}</span>
}

function LocalRow({ s, me, pending, action }: { s: Pick<Staff, 'id' | 'name' | 'role' | 'invited'> & { email?: string }; me?: boolean; pending?: boolean; action?: ReactNode }) {
  return (
    <li className="flex min-h-16 items-center gap-4 border-b border-line py-2">
      <Avatar name={s.name} primary={me} />
      <span className="min-w-0 flex-1">
        <span className="block truncate font-semibold">{s.name}{me && <span className="font-normal text-muted"> (you)</span>}</span>
        <span className="flex flex-wrap gap-x-3 text-sm text-muted"><span className="font-semibold text-ink">{ROLE_LABEL[s.role]}</span>{pending ? <span>Invite sent</span> : s.email ? <span className="truncate">{s.email}</span> : null}</span>
      </span>
      {action}
    </li>
  )
}

function MemberRow({ m, me, manage, teamId }: { m: Member; me: boolean; manage: boolean; teamId: string }) {
  const [err, setErr] = useState<string | null>(null)
  const change = (role: Role) => setMemberRole(teamId, m.uid, role).catch((e) => setErr(authErrorText(e)))
  return (
    <li className="border-b border-line py-2">
      <div className="flex min-h-12 flex-wrap items-center gap-x-4 gap-y-2">
        <Avatar name={m.name || m.email || '?'} primary={m.role === 'head'} />
        <span className="min-w-0 flex-1 basis-52">
          <span className="block truncate font-semibold">{m.name || m.email}{me && <span className="font-normal text-muted"> (you)</span>}</span>
          <span className="block truncate text-sm text-muted">{m.email}</span>
        </span>
        {manage && !me ? (
          <>
            <select aria-label={`Role for ${m.name}`} className={`${inputCls.replace('w-full', '')} w-60 shrink-0 text-base`} value={m.role} onChange={(e) => void change(e.target.value as Role)}>
              {ROLES.map((r) => <option key={r} value={r}>{ROLE_LABEL[r]}</option>)}
            </select>
            <Button onClick={() => { if (confirm(`Remove ${m.name || m.email} from the staff?`)) removeMember(teamId, m.uid).catch((e) => setErr(authErrorText(e))) }}>Remove</Button>
          </>
        ) : <span className="font-semibold">{ROLE_LABEL[m.role]}</span>}
      </div>
      {err && <ErrorLine>{err}</ErrorLine>}
    </li>
  )
}

function CopyButton({ text, label }: { text: string; label: string }) {
  const [done, setDone] = useState(false)
  const copy = async () => {
    try { await navigator.clipboard.writeText(text) } catch { /* fall through: the link is visible to select */ }
    setDone(true); setTimeout(() => setDone(false), 1800)
  }
  return <Button variant="line" onClick={copy}>{done ? <Check size={18} /> : <Copy size={18} />}{done ? 'Copied' : label}</Button>
}

function InvitePanel({ teamId, teamName, prefill }: { teamId: string; teamName: string; prefill: { role: Role; email: string; key: number } | null }) {
  const [role, setRole] = useState<Role>('oc')
  const [side, setSide] = useState<Side | 'any'>('any')
  const [email, setEmail] = useState('')
  const [busy, setBusy] = useState(false)
  const [made, setMade] = useState<string | null>(null)
  const [err, setErr] = useState<string | null>(null)
  useEffect(() => { if (prefill) { setRole(prefill.role); setEmail(prefill.email); setMade(null) } }, [prefill])

  const make = async (e: FormEvent) => {
    e.preventDefault()
    setBusy(true); setErr(null)
    try {
      const r = await createInvite(teamId, teamName, { role, side: role === 'position' && side !== 'any' ? side : null, email })
      setMade(r.url)
    } catch (x) { setErr(authErrorText(x)) } finally { setBusy(false) }
  }
  const share = () => navigator.share?.({ title: `Join ${teamName} on Gridiron Coach`, url: made! }).catch(() => {})

  return (
    <Panel className="p-6" data-testid="invite-panel">
      <h2 className="font-display text-3xl">Invite someone</h2>
      <p className="mt-1 text-sm text-muted">Makes a link that works once and expires in 14 days. Send it by text or email.</p>
      <form onSubmit={make} className="mt-5 grid gap-5">
        <Field label="Role">
          <select className={inputCls} value={role} onChange={(e) => { setRole(e.target.value as Role); setMade(null) }}>
            {INVITABLE.map((r) => <option key={r} value={r}>{ROLE_LABEL[r]}</option>)}
          </select>
        </Field>
        {role === 'position' && (
          <Field label="Side of the ball">
            <Segmented label="Side of the ball" value={side} onChange={setSide}
              options={[{ id: 'any', label: 'Any' }, { id: 'O', label: 'Offense' }, { id: 'D', label: 'Defense' }, { id: 'ST', label: 'Special teams' }]} />
          </Field>
        )}
        <Field label="Their email" hint="Optional. If set, only this address can use the link.">
          <input className={inputCls} type="email" inputMode="email" value={email} onChange={(e) => { setEmail(e.target.value); setMade(null) }} placeholder="coach@school.org" />
        </Field>
        <Slab type="submit" disabled={busy} className="justify-self-start" data-testid="create-invite"><Link2 size={18} />{busy ? 'Making link' : 'Make invite link'}</Slab>
      </form>
      <AnimatePresence>
        {made && (
          <motion.div initial={{ opacity: 0, y: 8 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0 }} transition={spring} className="mt-6 border-t-4 border-primary bg-surface-2 p-4">
            <p className="font-semibold">Invite link for a {ROLE_LABEL[role].toLowerCase()}</p>
            <input readOnly aria-label="Invite link" value={made} onFocus={(e) => e.currentTarget.select()} className={`${inputCls} text-base`} data-testid="invite-url" />
            <div className="mt-3 flex flex-wrap gap-2">
              <CopyButton text={made} label="Copy link" />
              {'share' in navigator && <Button variant="line" onClick={share}><Share size={18} />Share</Button>}
            </div>
          </motion.div>
        )}
      </AnimatePresence>
      {err && <ErrorLine>{err}</ErrorLine>}
    </Panel>
  )
}

/** This device's connection: sign in, turn on sync, status. */
function SyncPanel() {
  const team = useApp((s) => s.team)!
  const nav = useNavigate()
  const { configured, user, link, status, message } = useCloud()
  const [err, setErr] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const turnOn = async () => {
    setBusy(true); setErr(null)
    try { await createCloudTeam(team) } catch (e) { setErr(authErrorText(e)) } finally { setBusy(false) }
  }

  if (!configured) {
    return (
      <Panel cut className="p-6" data-testid="sync-panel">
        <div className="flex items-center gap-3"><CloudOff className="text-muted" /><h2 className="font-display text-3xl">On this device</h2></div>
        <p className="mt-2 text-muted">Everything is saved on this device and works offline. Cloud sync isn’t set up for this copy of the app yet, so staff accounts and invites are off.</p>
      </Panel>
    )
  }
  if (!link) {
    return (
      <Panel cut className="p-6" data-testid="sync-panel">
        <div className="flex items-center gap-3"><Cloud className="text-primary-text" /><h2 className="font-display text-3xl">Sign in to sync</h2></div>
        <p className="mt-2 text-muted">Share {team.school}’s playbook with your staff and keep your laptop and iPad in step. Optional: everything already works on this device.</p>
        {user
          ? <>
            <p className="mt-3 text-sm">Signed in as <b>{user.email}</b>.</p>
            <Slab className="mt-5" onClick={turnOn} disabled={busy} data-testid="turn-on-sync">{busy ? 'Uploading' : 'Turn on sync'}</Slab>
            <TeamPicker onOpened={() => nav('/')} replaceWarning={`Opening a team here replaces ${team.school} on this device.`} />
          </>
          : <Slab className="mt-5" onClick={() => goDoc('/signin?next=/staff')} data-testid="sign-in">Sign in</Slab>}
        {err && <ErrorLine>{err}</ErrorLine>}
      </Panel>
    )
  }
  return (
    <Panel cut className="p-6" data-testid="sync-panel">
      <div className="flex items-center gap-3"><Cloud className="text-primary-text" /><h2 className="font-display text-3xl">{statusLabel(status)}</h2></div>
      <p className="mt-2 text-muted">{message ?? (status === 'paused' ? 'Sign in again to pick up where you left off. Nothing is lost.' : `You’re on ${team.school} as ${ROLE_LABEL[link.role].toLowerCase()}. Edits save here first, then sync.`)}</p>
      {user ? <p className="mt-3 text-sm">Signed in as <b>{user.email}</b>.</p> : null}
      <div className="mt-5 flex flex-wrap gap-2">
        {user
          ? <Button variant="line" onClick={() => signOut().catch((e) => setErr(authErrorText(e)))}>Sign out</Button>
          : <Slab onClick={() => goDoc('/signin?next=/staff')}>Sign in</Slab>}
        <Button onClick={() => { if (confirm('Stop syncing on this device? Everything stays here, but changes stop going to the team.')) void leaveOnThisDevice() }}>Stop syncing here</Button>
      </div>
      {err && <ErrorLine>{err}</ErrorLine>}
    </Panel>
  )
}

