/**
 * Local-first sync with Firestore. IndexedDB (Dexie) stays the source of truth:
 *  - push: the outbox (filled by Dexie hooks, see outbox.ts) is sent in batched writes when online;
 *  - pull: one onSnapshot query on records changed since the last pull, applied with
 *    last-writer-wins (merge.ts) inside `asRemote` so it doesn't echo back.
 * Films never upload; their tagged plays travel as 'clip' records.
 */
import type { QueryConstraint } from 'firebase/firestore'
import { db, type OutboxItem } from '../data/db'
import { useApp } from '../app/store'
import type { Cloud } from './firebase'
import { coalesce, latest, shouldApplyRemote, sideOf, type Remote } from './merge'
import { asRemote, onOutbox } from './outbox'
import { decode, encode, SYNCED_TABLES, type SyncedKind } from './records'
import { canWrite, PLAYER_READ_KINDS } from './roles'
import { useCloud, type Link } from './state'

const BATCH = 400
export const cursorKey = (teamId: string) => `pulled:${teamId}`

export function startEngine(c: Cloud, link: Link): () => void {
  const { fs, db: fdb } = c
  const records = fs.collection(fdb, 'teams', link.teamId, 'records')
  let stopped = false
  let pushing = false
  let again = false
  let serverSeen = false
  let timer: ReturnType<typeof setTimeout> | undefined

  const set = useCloud.setState
  const refresh = async () => {
    if (stopped) return
    if (!navigator.onLine) return set({ status: 'offline' })
    const waiting = await db.outbox.count()
    if (useCloud.getState().status === 'error' && waiting) return
    set({ status: pushing || waiting || !serverSeen ? 'syncing' : 'synced', message: null })
  }

  // ------------------------------------------------------------ push
  const drop = (items: OutboxItem[]) => db.transaction('rw', db.outbox, async () => {
    for (const it of items) {
      const cur = await db.outbox.get(it.key)
      if (cur && cur.ts === it.ts) await db.outbox.delete(it.key) // a newer edit made meanwhile stays queued
    }
  })

  async function push() {
    if (stopped) return
    if (pushing) { again = true; return }
    pushing = true
    void refresh()
    try {
      do {
        again = false
        if (!navigator.onLine) break
        const items = coalesce(await db.outbox.toArray())
        if (!items.length) break
        const players = new Map((await db.players.toArray()).map((p) => [p.id, p]))
        const writes: { it: OutboxItem; rec: Record<string, unknown> }[] = []
        const skipped: OutboxItem[] = []
        for (const it of items) {
          const kind = it.kind as SyncedKind
          const table = SYNCED_TABLES[kind]
          if (!table) { skipped.push(it); continue }
          const row = it.deleted ? undefined : await db.table(table).get(it.id)
          const raw = (row ?? it.data) as Record<string, unknown> | undefined
          if (!raw) { skipped.push(it); continue }
          const data = encode(kind, raw, players)
          const side = sideOf(kind, data)
          // The UI hides what a role can't edit; anything that slips through stays local only.
          if (!canWrite(link.role, kind, side) || ((kind === 'play' || kind === 'depth') && !side)) { skipped.push(it); continue }
          writes.push({ it, rec: { kind, id: it.id, side, data, deleted: it.deleted || !row, updatedAt: fs.serverTimestamp(), updatedBy: link.uid } })
        }
        if (skipped.length) await drop(skipped)
        for (let i = 0; i < writes.length; i += BATCH) {
          const chunk = writes.slice(i, i + BATCH)
          const batch = fs.writeBatch(fdb)
          for (const w of chunk) batch.set(fs.doc(records, w.it.key), w.rec)
          try {
            await batch.commit()
          } catch (e) {
            if ((e as { code?: string }).code !== 'permission-denied') throw e
            // One bad document refuses the whole batch: retry one by one and drop only the refused ones.
            for (const w of chunk) await fs.setDoc(fs.doc(records, w.it.key), w.rec).catch((err) => console.warn('sync: refused', w.it.key, err))
          }
          await drop(chunk.map((w) => w.it))
        }
      } while (again && !stopped)
      set({ message: null })
      if (useCloud.getState().status === 'error') set({ status: 'syncing' })
    } catch (e) {
      console.warn('sync push failed', e)
      set({ status: 'error', message: 'Changes are saved on this device and will sync when the connection recovers.' })
      clearTimeout(timer)
      timer = setTimeout(() => void push(), 15000)
    } finally {
      pushing = false
      void refresh()
    }
  }
  const schedule = () => { clearTimeout(timer); timer = setTimeout(() => void push(), 700) }

  // ------------------------------------------------------------ pull
  const coach = link.role === 'head' ? undefined : { coachName: link.name, coachRole: link.role }
  async function apply(rows: Remote[]) {
    const pending = new Map((await db.outbox.toArray()).map((o) => [o.key, o.ts]))
    let teamChanged = false
    await asRemote(async () => {
      for (const r of rows) {
        const kind = r.kind as SyncedKind
        const table = SYNCED_TABLES[kind]
        if (!table || !shouldApplyRemote(r, pending)) continue
        const t = db.table(table)
        if (r.deleted) await t.delete(r.id)
        else await t.put(decode(kind, r.data, await t.get(r.id), { coach }))
        if (kind === 'team') teamChanged = true
        const key = `${kind}__${r.id}`
        if (pending.has(key)) await db.outbox.delete(key) // the newer cloud version won
      }
      const prev = ((await db.meta.get(cursorKey(link.teamId)))?.value as number | undefined) ?? 0
      await db.meta.put({ key: cursorKey(link.teamId), value: latest(rows, prev) })
    })
    if (teamChanged) await useApp.getState().load()
  }

  let unsubRecords: (() => void) | undefined
  void (async () => {
    const since = ((await db.meta.get(cursorKey(link.teamId)))?.value as number | undefined) ?? 0
    if (stopped) return
    const constraints: QueryConstraint[] = [fs.where('updatedAt', '>', fs.Timestamp.fromMillis(since)), fs.orderBy('updatedAt')]
    // Players may only read some kinds, and Firestore rules require the query itself to say so.
    if (link.role === 'player') constraints.unshift(fs.where('kind', 'in', PLAYER_READ_KINDS))
    unsubRecords = fs.onSnapshot(fs.query(records, ...constraints), (snap) => {
      const rows: Remote[] = []
      for (const ch of snap.docChanges()) {
        if (ch.type === 'removed' || ch.doc.metadata.hasPendingWrites) continue
        const d = ch.doc.data()
        rows.push({ kind: d.kind, id: d.id, data: d.data, deleted: !!d.deleted, updatedAt: d.updatedAt?.toMillis?.() ?? 0 })
      }
      if (!snap.metadata.fromCache) serverSeen = true
      if (rows.length) void apply(rows).then(refresh)
      else void refresh()
    }, (err) => {
      console.warn('sync pull failed', err)
      set({ status: 'error', message: err.code === 'permission-denied' ? 'This account can no longer read the team.' : 'Could not reach the team. Working on this device.' })
    })
  })()

  // ------------------------------------------------------------ wiring
  const offOutbox = onOutbox(schedule)
  const online = () => { void refresh(); void push() }
  const offline = () => { void refresh() }
  window.addEventListener('online', online)
  window.addEventListener('offline', offline)
  void push()

  return () => {
    stopped = true
    clearTimeout(timer)
    unsubRecords?.()
    offOutbox()
    window.removeEventListener('online', online)
    window.removeEventListener('offline', offline)
  }
}
