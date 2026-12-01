/**
 * Security rules tests against the Firestore emulator.
 *   npm run test:rules        (starts the emulator, runs this file, stops it)
 * The permission matrix is checked exhaustively against src/sync/roles.ts so the UI and the
 * server can't drift apart.
 */
import { readFileSync } from 'node:fs'
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import { assertFails, assertSucceeds, initializeTestEnvironment, type RulesTestEnvironment } from '@firebase/rules-unit-testing'
import {
  collection, collectionGroup, doc, getDoc, getDocs, query, runTransaction, serverTimestamp, setDoc, Timestamp, updateDoc, deleteDoc, where, writeBatch,
  type Firestore,
} from 'firebase/firestore'
import { canRead, canWrite, KINDS, ROLES, type Kind, type Role } from '../src/sync/roles'

const TEAM = 'team1'
let env: RulesTestEnvironment

beforeAll(async () => {
  const [host, port] = (process.env.FIRESTORE_EMULATOR_HOST ?? '127.0.0.1:8080').split(':')
  env = await initializeTestEnvironment({
    projectId: 'demo-gridiron',
    firestore: { rules: readFileSync('firestore.rules', 'utf8'), host, port: Number(port) },
  })
})
afterAll(async () => { await env?.cleanup() })
beforeEach(async () => { await env.clearFirestore() })

const as = (uid: string, email = `${uid}@example.com`) => env.authenticatedContext(uid, { email }).firestore() as unknown as Firestore
const anon = () => env.unauthenticatedContext().firestore() as unknown as Firestore

async function seed(fn: (db: Firestore) => Promise<void>) {
  await env.withSecurityRulesDisabled(async (ctx) => { await fn(ctx.firestore() as unknown as Firestore) })
}
async function seedTeam(members: Record<string, Role> = { coach: 'head' }) {
  await seed(async (db) => {
    await setDoc(doc(db, 'teams', TEAM), { name: 'Riverside', createdBy: 'coach' })
    for (const [uid, role] of Object.entries(members)) await setDoc(doc(db, 'teams', TEAM, 'members', uid), { uid, role, name: uid, email: `${uid}@example.com` })
  })
}
const record = (kind: Kind, id: string, side: 'O' | 'D' | 'ST' | null, uid: string, extra: Record<string, unknown> = {}) => ({
  kind, id, side, data: { id, ...(side ? { side } : {}), ...extra }, deleted: false, updatedAt: serverTimestamp(), updatedBy: uid,
})
const recRef = (db: Firestore, kind: Kind, id: string) => doc(db, 'teams', TEAM, 'records', `${kind}__${id}`)

describe('records: the role matrix matches src/sync/roles.ts', () => {
  for (const role of ROLES) {
    it(`${role}: create and read per the matrix`, async () => {
      await seedTeam({ coach: 'head', u: role })
      const db = as('u')
      for (const kind of KINDS) {
        for (const side of [null, 'O', 'D', 'ST'] as const) {
          const sided = kind === 'play' || kind === 'depth'
          const valid = !sided || side !== null
          const id = `${kind}-${side ?? 'none'}`
          const p = setDoc(recRef(db, kind, id), record(kind, id, side, 'u'))
          if (valid && canWrite(role, kind, side)) await assertSucceeds(p)
          else await assertFails(p)
        }
      }
      // reads: seed one of each kind and try to read it
      await seed(async (sdb) => { for (const kind of KINDS) await setDoc(recRef(sdb, kind, 'r'), { ...record(kind, 'r', kind === 'play' || kind === 'depth' ? 'O' : null, 'coach'), updatedAt: Timestamp.now() }) })
      for (const kind of KINDS) {
        const p = getDoc(recRef(db, kind, 'r'))
        if (canRead(role, kind)) await assertSucceeds(p)
        else await assertFails(p)
      }
    })
  }
})

describe('records: integrity', () => {
  beforeEach(() => seedTeam({ coach: 'head', oc: 'oc', dc: 'dc', fan: 'player' }))

  it('outsiders and signed-out users can do nothing', async () => {
    await assertFails(setDoc(recRef(as('stranger'), 'player', 'x'), record('player', 'x', null, 'stranger')))
    await assertFails(getDocs(collection(as('stranger'), 'teams', TEAM, 'records')))
    await assertFails(getDoc(recRef(anon(), 'play', 'x')))
  })
  it('the side on a play has to match the play itself', async () => {
    const db = as('oc')
    await assertFails(setDoc(recRef(db, 'play', 'p'), { ...record('play', 'p', 'O', 'oc'), data: { id: 'p', side: 'D' } }))
    await assertSucceeds(setDoc(recRef(db, 'play', 'p'), record('play', 'p', 'O', 'oc')))
  })
  it('a coordinator cannot move a play to their side or touch the other side', async () => {
    await seed(async (db) => { await setDoc(recRef(db, 'play', 'd1'), { ...record('play', 'd1', 'D', 'dc'), updatedAt: Timestamp.now() }) })
    await assertFails(setDoc(recRef(as('oc'), 'play', 'd1'), record('play', 'd1', 'O', 'oc')))
    await assertSucceeds(setDoc(recRef(as('dc'), 'play', 'd1'), record('play', 'd1', 'D', 'dc', { name: 'Cover 3' })))
  })
  it('records have to be stamped with server time and the writer', async () => {
    const db = as('coach')
    await assertFails(setDoc(recRef(db, 'player', 'a'), { ...record('player', 'a', null, 'coach'), updatedAt: Timestamp.fromMillis(1) }))
    await assertFails(setDoc(recRef(db, 'player', 'a'), record('player', 'a', null, 'someone-else')))
    await assertFails(setDoc(doc(db, 'teams', TEAM, 'records', 'player__wrong-id'), record('player', 'a', null, 'coach')))
    await assertFails(setDoc(recRef(db, 'player', 'a'), { ...record('player', 'a', null, 'coach'), extra: 1 }))
    await assertFails(setDoc(recRef(db, 'nope' as Kind, 'a'), record('nope' as Kind, 'a', null, 'coach')))
  })
  it('nobody hard-deletes; soft delete is an update', async () => {
    const db = as('coach')
    await assertSucceeds(setDoc(recRef(db, 'player', 'a'), record('player', 'a', null, 'coach')))
    await assertFails(deleteDoc(recRef(db, 'player', 'a')))
    await assertSucceeds(setDoc(recRef(db, 'player', 'a'), { ...record('player', 'a', null, 'coach'), deleted: true }))
  })
  it('players can pull with a kind-filtered query, coaches with a plain one', async () => {
    await seed(async (db) => { await setDoc(recRef(db, 'play', 'p'), { ...record('play', 'p', 'O', 'coach'), updatedAt: Timestamp.now() }) })
    const since = Timestamp.fromMillis(0)
    const fan = collection(as('fan'), 'teams', TEAM, 'records')
    await assertFails(getDocs(query(fan, where('updatedAt', '>', since))))
    await assertSucceeds(getDocs(query(fan, where('kind', 'in', ['team', 'play', 'depth']), where('updatedAt', '>', since))))
    await assertSucceeds(getDocs(query(collection(as('oc'), 'teams', TEAM, 'records'), where('updatedAt', '>', since))))
  })
})

describe('teams and members', () => {
  it('a signed-in coach creates a team and makes themselves head in one batch', async () => {
    const db = as('new')
    const b = writeBatch(db)
    b.set(doc(db, 'teams', 'fresh'), { name: 'Lincoln', createdBy: 'new' })
    b.set(doc(db, 'teams', 'fresh', 'members', 'new'), { uid: 'new', role: 'head', name: 'New', email: 'new@example.com' })
    await assertSucceeds(b.commit())
    await assertSucceeds(getDoc(doc(db, 'teams', 'fresh')))
  })
  it('nobody can claim head of a team they did not create, or create a team for someone else', async () => {
    await seedTeam()
    const db = as('mallory')
    await assertFails(setDoc(doc(db, 'teams', TEAM, 'members', 'mallory'), { uid: 'mallory', role: 'head', name: 'M' }))
    await assertFails(setDoc(doc(db, 'teams', 'other'), { name: 'X', createdBy: 'coach' }))
    await assertFails(setDoc(doc(db, 'teams', TEAM), { name: 'Mine now', createdBy: 'mallory' }))
  })
  it('you can find the teams you belong to, and only yours', async () => {
    await seedTeam({ coach: 'head', oc: 'oc' })
    const mine = await assertSucceeds(getDocs(query(collectionGroup(as('oc'), 'members'), where('uid', '==', 'oc'))))
    expect(mine.docs.map((d) => d.ref.parent.parent?.id)).toEqual([TEAM])
    await assertFails(getDocs(query(collectionGroup(as('oc'), 'members'), where('uid', '==', 'coach'))))
  })
  it('a member doc must carry its own uid', async () => {
    const db = as('new')
    await assertFails(writeBatch(db).set(doc(db, 'teams', 'f2'), { name: 'X', createdBy: 'new' }).set(doc(db, 'teams', 'f2', 'members', 'new'), { uid: 'other', role: 'head', name: 'N' }).commit())
  })
  it('members read the staff list; only the head changes roles', async () => {
    await seedTeam({ coach: 'head', oc: 'oc' })
    await assertSucceeds(getDocs(collection(as('oc'), 'teams', TEAM, 'members')))
    await assertFails(getDocs(collection(as('stranger'), 'teams', TEAM, 'members')))
    await assertFails(updateDoc(doc(as('oc'), 'teams', TEAM, 'members', 'oc'), { role: 'head' }))
    await assertSucceeds(updateDoc(doc(as('coach'), 'teams', TEAM, 'members', 'oc'), { role: 'dc' }))
    await assertFails(updateDoc(doc(as('oc'), 'teams', TEAM), { name: 'Renamed' }))
    await assertSucceeds(updateDoc(doc(as('coach'), 'teams', TEAM), { name: 'Renamed' }))
  })
})

describe('invites', () => {
  const future = () => Timestamp.fromMillis(Date.now() + 7 * 864e5)
  const invite = (extra: Record<string, unknown> = {}) => ({ role: 'oc', side: null, email: null, createdBy: 'coach', createdAt: serverTimestamp(), expiresAt: future(), usedBy: null, usedAt: null, teamName: 'Riverside', ...extra })
  async function accept(db: Firestore, uid: string, code: string, member: Record<string, unknown> = {}) {
    return runTransaction(db, async (tx) => {
      const inv = await tx.get(doc(db, 'teams', TEAM, 'invites', code))
      tx.set(doc(db, 'teams', TEAM, 'members', uid), { uid, role: inv.data()?.role, side: inv.data()?.side ?? null, name: uid, email: `${uid}@example.com`, inviteCode: code, joinedAt: serverTimestamp(), ...member })
      tx.update(doc(db, 'teams', TEAM, 'invites', code), { usedBy: uid, usedAt: serverTimestamp() })
    })
  }
  beforeEach(() => seedTeam({ coach: 'head', oc: 'oc' }))

  it('only the head coach creates and lists invites', async () => {
    await assertSucceeds(setDoc(doc(as('coach'), 'teams', TEAM, 'invites', 'CODE12345'), invite()))
    await assertFails(setDoc(doc(as('oc'), 'teams', TEAM, 'invites', 'CODE99999'), invite({ createdBy: 'oc' })))
    await assertSucceeds(getDocs(query(collection(as('coach'), 'teams', TEAM, 'invites'), where('usedBy', '==', null))))
    await assertFails(getDocs(collection(as('oc'), 'teams', TEAM, 'invites')))
    // someone holding the link can open that one invite
    await assertSucceeds(getDoc(doc(as('sam'), 'teams', TEAM, 'invites', 'CODE12345')))
    await assertFails(getDoc(doc(anon(), 'teams', TEAM, 'invites', 'CODE12345')))
  })
  it('accepting an invite joins with exactly that role and uses it up', async () => {
    await seed(async (db) => { await setDoc(doc(db, 'teams', TEAM, 'invites', 'CODE12345'), { ...invite(), createdAt: Timestamp.now() }) })
    await assertSucceeds(accept(as('sam'), 'sam', 'CODE12345'))
    const m = await getDoc(doc(as('sam'), 'teams', TEAM, 'members', 'sam'))
    expect(m.data()?.role).toBe('oc')
    // used: a second person can't reuse it
    await assertFails(accept(as('eve'), 'eve', 'CODE12345'))
  })
  it('joining needs an invite, and the invite’s role', async () => {
    await seed(async (db) => { await setDoc(doc(db, 'teams', TEAM, 'invites', 'CODE12345'), { ...invite({ role: 'player' }), createdAt: Timestamp.now() }) })
    // no invite at all
    await assertFails(setDoc(doc(as('eve'), 'teams', TEAM, 'members', 'eve'), { uid: 'eve', role: 'oc', name: 'Eve' }))
    // an invite for a player can't make you a coordinator
    await assertFails(accept(as('eve'), 'eve', 'CODE12345', { role: 'oc' }))
    // creating the member doc without marking the invite used is refused
    await assertFails(setDoc(doc(as('eve'), 'teams', TEAM, 'members', 'eve'), { uid: 'eve', role: 'player', side: null, name: 'Eve', inviteCode: 'CODE12345' }))
    // marking it used without joining is refused
    await assertFails(updateDoc(doc(as('eve'), 'teams', TEAM, 'invites', 'CODE12345'), { usedBy: 'eve', usedAt: serverTimestamp() }))
    await assertSucceeds(accept(as('eve'), 'eve', 'CODE12345'))
  })
  it('expired invites and invites for someone else’s email are refused', async () => {
    await seed(async (db) => {
      await setDoc(doc(db, 'teams', TEAM, 'invites', 'OLD000000'), { ...invite(), createdAt: Timestamp.now(), expiresAt: Timestamp.fromMillis(Date.now() - 1000) })
      await setDoc(doc(db, 'teams', TEAM, 'invites', 'FORSAM000'), { ...invite({ email: 'sam@example.com' }), createdAt: Timestamp.now() })
    })
    await assertFails(accept(as('sam'), 'sam', 'OLD000000'))
    await assertFails(accept(as('eve'), 'eve', 'FORSAM000'))
    await assertSucceeds(accept(as('sam'), 'sam', 'FORSAM000'))
  })
})
