/**
 * Accounts, team membership and invites, on top of Firebase Auth + Firestore.
 * Everything here is a no-op (or throws a friendly error) when `cloud` is null.
 */
import type { User } from 'firebase/auth'
import { db } from '../data/db'
import type { Side, Team } from '../data/types'
import { useApp } from '../app/store'
import { startEngine, cursorKey } from './engine'
import { cloud, type Cloud } from './firebase'
import { asRemote, enqueueAll, installOutboxHooks } from './outbox'
import type { Role } from './roles'
import { useCloud, type CloudUser, type Link } from './state'

const EMAIL_KEY = 'gc-signin-email'
const LINK_KEY = 'link'
const set = useCloud.setState

let stopEngine: (() => void) | null = null
let stopMember: (() => void) | null = null
let booting: Promise<void> | null = null

const toUser = (u: User | null): CloudUser | null => (u ? { uid: u.uid, email: u.email, name: u.displayName } : null)

export function need(): Promise<Cloud> {
  if (!cloud) return Promise.reject(new Error('Cloud sync is not set up for this copy of the app.'))
  return cloud.load()
}

/**
 * Called once at startup. Resolves as soon as this device's team link is known (local, fast);
 * Firebase itself loads in the background. With no Firebase config it only installs the outbox hooks.
 */
export const bootCloud = () => (booting ??= boot())

async function boot() {
  installOutboxHooks()
  const link = ((await db.meta.get(LINK_KEY))?.value as Link | undefined) ?? null
  set({ link, status: link ? 'paused' : 'local' })
  if (!cloud) return
  void cloud.load().then((c) => {
    // Only the (non-isolated) sign-in pages ever start a redirect sign-in; elsewhere the auth iframe can't load.
    if (/^\/(signin|join)\b/.test(location.pathname)) c.au.getRedirectResult(c.auth).catch((e) => console.warn('sign-in redirect', e))
    c.au.onAuthStateChanged(c.auth, (u) => {
      set({ user: toUser(u), authReady: true })
      void connect()
    })
  }).catch((e) => {
    console.warn('cloud unavailable', e)
    set({ authReady: true, status: link ? 'offline' : 'local' })
  })
}

/** Start or stop syncing to match who is signed in and which team this device is linked to. */
async function connect() {
  stopEngine?.(); stopEngine = null
  stopMember?.(); stopMember = null
  const { user, link } = useCloud.getState()
  if (!cloud || !link) return set({ status: 'local' })
  if (!user || user.uid !== link.uid) return set({ status: 'paused' })
  const c = await cloud.load()
  set({ status: navigator.onLine ? 'syncing' : 'offline' })
  stopEngine = startEngine(c, link)
  // Role changes (or removal) by the head coach apply live.
  const ref = c.fs.doc(c.db, 'teams', link.teamId, 'members', link.uid)
  stopMember = c.fs.onSnapshot(ref, (snap) => {
    if (snap.metadata.fromCache) return
    if (!snap.exists()) {
      set({ status: 'error', message: 'You are no longer on this team’s staff. Your copy stays on this device.' })
      stopEngine?.(); stopEngine = null
      return
    }
    const m = snap.data() as { role: Role; side?: Side | null; name?: string }
    const cur = useCloud.getState().link
    if (cur && (cur.role !== m.role || (cur.side ?? null) !== (m.side ?? null))) void saveLink({ ...cur, role: m.role, side: m.side ?? null }).then(connect)
  }, () => {})
}

async function saveLink(link: Link | null) {
  if (link) await db.meta.put({ key: LINK_KEY, value: link })
  else await db.meta.delete(LINK_KEY)
  set({ link })
}

// ------------------------------------------------------------------ auth

/** Where an email sign-in link brings you back to. */
export const signInReturnUrl = (next: string) => `${location.origin}/signin?next=${encodeURIComponent(next)}`

export async function sendEmailLink(email: string, next: string) {
  const c = await need()
  await c.au.sendSignInLinkToEmail(c.auth, email, { url: signInReturnUrl(next), handleCodeInApp: true })
  localStorage.setItem(EMAIL_KEY, email)
}

export async function isEmailLink(href: string) {
  if (!cloud) return false
  const c = await cloud.load()
  return c.au.isSignInWithEmailLink(c.auth, href)
}
export const rememberedEmail = () => localStorage.getItem(EMAIL_KEY)

export async function completeEmailLink(email: string, href: string) {
  const c = await need()
  await c.au.signInWithEmailLink(c.auth, email, href)
  localStorage.removeItem(EMAIL_KEY)
}

export async function signInWithGoogle() {
  const c = await need()
  const provider = new c.au.GoogleAuthProvider()
  // Popups can't report back to a cross-origin-isolated page; the sign-in pages aren't isolated, but be safe.
  if ((globalThis as { crossOriginIsolated?: boolean }).crossOriginIsolated) return c.au.signInWithRedirect(c.auth, provider)
  try {
    await c.au.signInWithPopup(c.auth, provider)
  } catch (e) {
    const code = (e as { code?: string }).code
    // iPad home-screen apps and strict popup blockers: fall back to a full-page redirect.
    if (code === 'auth/popup-blocked' || code === 'auth/operation-not-supported-in-this-environment') await c.au.signInWithRedirect(c.auth, provider)
    else throw e
  }
}

export async function signOut() {
  const c = await need()
  await c.au.signOut(c.auth)
}

export function authErrorText(e: unknown): string {
  const code = (e as { code?: string }).code ?? ''
  if (code.includes('popup-closed') || code.includes('cancelled-popup')) return 'Sign-in window closed before finishing.'
  if (code.includes('invalid-email')) return 'That email address doesn’t look right.'
  if (code.includes('invalid-action-code') || code.includes('expired-action-code')) return 'That sign-in link has expired or was already used. Send a new one.'
  if (code.includes('network')) return 'No connection. Try again when you’re online.'
  if (code.includes('unauthorized-domain')) return 'This web address isn’t allowed to sign in yet. Add it under Authorized domains in the Firebase console.'
  if (code.includes('operation-not-allowed')) return 'This sign-in method isn’t switched on in the Firebase console.'
  return (e as Error)?.message || 'Something went wrong.'
}

// ------------------------------------------------------------------ teams

export interface MyTeam { teamId: string; role: Role; side?: Side | null; name: string; teamName: string }

/** Teams this account belongs to (for opening a team on a new device). */
export async function myTeams(): Promise<MyTeam[]> {
  const c = await need()
  const user = c.auth.currentUser
  if (!user) return []
  const snap = await c.fs.getDocs(c.fs.query(c.fs.collectionGroup(c.db, 'members'), c.fs.where('uid', '==', user.uid)))
  return Promise.all(snap.docs.map(async (d) => {
    const teamId = d.ref.parent.parent!.id
    const team = await c.fs.getDoc(c.fs.doc(c.db, 'teams', teamId)).catch(() => null)
    const m = d.data() as { role: Role; side?: Side | null; name?: string }
    return { teamId, role: m.role, side: m.side ?? null, name: m.name ?? '', teamName: (team?.data()?.name as string) ?? 'Team' }
  }))
}

/** Head coach turns on sync for the program already on this device. */
export async function createCloudTeam(team: Team) {
  const c = await need()
  const user = c.auth.currentUser
  if (!user) throw new Error('Sign in first.')
  const teamRef = c.fs.doc(c.db, 'teams', team.id)
  const memberRef = c.fs.doc(teamRef, 'members', user.uid)
  const existing = await c.fs.getDoc(memberRef).catch(() => null)
  if (!existing?.exists()) {
    const b = c.fs.writeBatch(c.db)
    b.set(teamRef, { name: [team.school, team.mascot].filter(Boolean).join(' ').slice(0, 120), createdBy: user.uid, createdAt: c.fs.serverTimestamp() })
    b.set(memberRef, { uid: user.uid, role: 'head', side: null, name: team.coachName, email: user.email?.toLowerCase() ?? null, joinedAt: c.fs.serverTimestamp() })
    await b.commit()
  }
  const role = (existing?.data()?.role as Role | undefined) ?? 'head'
  await saveLink({ teamId: team.id, uid: user.uid, role, side: null, name: team.coachName })
  await enqueueAll()
  await connect()
}

/** Replace what's on this device with a cloud team (after joining, or on a coach's second device). */
async function adoptTeam(link: Link) {
  await asRemote(async () => {
    await Promise.all([db.team, db.staff, db.players, db.plays, db.depth, db.outbox].map((t) => t.clear()))
    await db.meta.delete(cursorKey(link.teamId))
  })
  useApp.setState({ team: null })
  await saveLink(link)
  await connect()
}

export async function openTeam(t: MyTeam) {
  const c = await need()
  const user = c.auth.currentUser
  if (!user) throw new Error('Sign in first.')
  await adoptTeam({ teamId: t.teamId, uid: user.uid, role: t.role, side: t.side ?? null, name: t.name || user.displayName || 'Coach' })
}

/** Stop syncing on this device. Data stays; the device goes back to being its owner's own copy. */
export async function leaveOnThisDevice() {
  stopEngine?.(); stopEngine = null
  stopMember?.(); stopMember = null
  await saveLink(null)
  set({ status: 'local', message: null })
}

// ------------------------------------------------------------------ invites

export interface Invite {
  code: string
  role: Role
  side: Side | null
  email: string | null
  teamName: string
  createdBy: string
  expiresAt: number
  usedBy: string | null
}

const ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789'
export function newInviteCode(n = 10) {
  const r = crypto.getRandomValues(new Uint8Array(n))
  return Array.from(r, (b) => ALPHABET[b % ALPHABET.length]).join('')
}
export const inviteUrl = (teamId: string, code: string) => `${location.origin}/join/${teamId}/${code}`
const INVITE_DAYS = 14

export async function createInvite(teamId: string, teamName: string, opts: { role: Role; side?: Side | null; email?: string }) {
  const c = await need()
  const user = c.auth.currentUser
  if (!user) throw new Error('Sign in first.')
  const code = newInviteCode()
  await c.fs.setDoc(c.fs.doc(c.db, 'teams', teamId, 'invites', code), {
    role: opts.role, side: opts.side ?? null, email: opts.email?.trim().toLowerCase() || null, teamName,
    createdBy: user.uid, createdAt: c.fs.serverTimestamp(), expiresAt: c.fs.Timestamp.fromMillis(Date.now() + INVITE_DAYS * 864e5),
    usedBy: null, usedAt: null,
  })
  return { code, url: inviteUrl(teamId, code) }
}

export async function revokeInvite(teamId: string, code: string) {
  const c = await need()
  await c.fs.deleteDoc(c.fs.doc(c.db, 'teams', teamId, 'invites', code))
}

const toInvite = (code: string, d: Record<string, unknown>): Invite => ({
  code, role: d.role as Role, side: (d.side as Side | null) ?? null, email: (d.email as string | null) ?? null, teamName: (d.teamName as string) ?? 'your team',
  createdBy: d.createdBy as string, expiresAt: (d.expiresAt as { toMillis(): number })?.toMillis?.() ?? 0, usedBy: (d.usedBy as string | null) ?? null,
})

export async function readInvite(teamId: string, code: string): Promise<Invite | null> {
  const c = await need()
  const snap = await c.fs.getDoc(c.fs.doc(c.db, 'teams', teamId, 'invites', code))
  return snap.exists() ? toInvite(code, snap.data()) : null
}

/** Live list of open invites (head coach only). */
export function watchInvites(teamId: string, cb: (list: Invite[]) => void): () => void {
  let off = () => {}
  let dead = false
  void need().then((c) => {
    if (dead) return
    off = c.fs.onSnapshot(c.fs.query(c.fs.collection(c.db, 'teams', teamId, 'invites'), c.fs.where('usedBy', '==', null)),
      (s) => cb(s.docs.map((d) => toInvite(d.id, d.data())).filter((i) => i.expiresAt > Date.now())), () => cb([]))
  })
  return () => { dead = true; off() }
}

export interface Member { uid: string; role: Role; side: Side | null; name: string; email: string | null }
export function watchMembers(teamId: string, cb: (list: Member[]) => void): () => void {
  let off = () => {}
  let dead = false
  void need().then((c) => {
    if (dead) return
    off = c.fs.onSnapshot(c.fs.collection(c.db, 'teams', teamId, 'members'),
      (s) => cb(s.docs.map((d) => { const m = d.data(); return { uid: d.id, role: m.role, side: m.side ?? null, name: m.name ?? '', email: m.email ?? null } })), () => cb([]))
  })
  return () => { dead = true; off() }
}

export async function setMemberRole(teamId: string, uid: string, role: Role) {
  const c = await need()
  await c.fs.updateDoc(c.fs.doc(c.db, 'teams', teamId, 'members', uid), { role })
}
export async function removeMember(teamId: string, uid: string) {
  const c = await need()
  await c.fs.deleteDoc(c.fs.doc(c.db, 'teams', teamId, 'members', uid))
}

export class JoinError extends Error {}

/**
 * Accept an invite in one transaction: read it, create my member doc with its role, mark it used.
 * The security rules only allow the member doc when that same transaction uses up a valid invite.
 */
export async function acceptInvite(teamId: string, code: string, name: string) {
  const c = await need()
  const user = c.auth.currentUser
  if (!user) throw new JoinError('Sign in first.')
  const memberRef = c.fs.doc(c.db, 'teams', teamId, 'members', user.uid)
  const already = await c.fs.getDoc(memberRef).catch(() => null) // non-members can't read it; that's fine
  let role: Role, side: Side | null
  if (already?.exists()) {
    role = already.data().role; side = already.data().side ?? null
  } else {
    const inviteRef = c.fs.doc(c.db, 'teams', teamId, 'invites', code)
    const res = await c.fs.runTransaction(c.db, async (tx) => {
      const snap = await tx.get(inviteRef)
      if (!snap.exists()) throw new JoinError('This invite link isn’t valid. Ask your head coach for a new one.')
      const inv = toInvite(code, snap.data())
      if (inv.usedBy) throw new JoinError('This invite has already been used. Ask your head coach for a new one.')
      if (inv.expiresAt < Date.now()) throw new JoinError('This invite has expired. Ask your head coach for a new one.')
      if (inv.email && inv.email !== user.email?.toLowerCase()) throw new JoinError(`This invite is for ${inv.email}. Sign in with that address.`)
      tx.set(memberRef, { uid: user.uid, role: inv.role, side: inv.side, name, email: user.email?.toLowerCase() ?? null, inviteCode: code, joinedAt: c.fs.serverTimestamp() })
      tx.update(inviteRef, { usedBy: user.uid, usedAt: c.fs.serverTimestamp() })
      return inv
    })
    role = res.role; side = res.side
  }
  await adoptTeam({ teamId, uid: user.uid, role, side, name })
}
