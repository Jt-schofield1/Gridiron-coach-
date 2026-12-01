/**
 * Outbox: every local write to a synced table is queued here (by Dexie hooks) once its
 * transaction commits, then pushed to the cloud when online. Writes that came FROM the
 * cloud run inside `asRemote`, and the hooks ignore them so they don't bounce back.
 *
 * No Firebase in this file: it works (and is tested) with the cloud switched off.
 */
import Dexie, { type Transaction } from 'dexie'
import { db, type OutboxItem } from '../data/db'
import { keyOf } from './merge'
import { SYNCED_KINDS, SYNCED_TABLES } from './records'

const remoteTx = new WeakSet<Transaction>()
const queued = new WeakMap<Transaction, OutboxItem[]>()
const listeners = new Set<() => void>()
let installed = false

const fromRemote = (tx: Transaction | null | undefined) => {
  for (let t = tx; t; t = (t as Transaction & { parent?: Transaction }).parent) if (remoteTx.has(t)) return true
  return false
}

/** Called after outbox items are written, so the engine can schedule a push. */
export function onOutbox(fn: () => void) { listeners.add(fn); return () => { listeners.delete(fn) } }

function enqueue(tx: Transaction, item: OutboxItem) {
  if (fromRemote(tx)) return
  let list = queued.get(tx)
  if (!list) {
    list = []
    queued.set(tx, list)
    const items = list
    // Only queue edits that actually committed.
    tx.on('complete', () => {
      void Dexie.ignoreTransaction(() => db.outbox.bulkPut(items)).then(() => listeners.forEach((f) => f()))
    })
  }
  list.push(item)
}

/** Idempotent. Installed at startup whether or not the cloud is configured, so edits made offline are never lost. */
export function installOutboxHooks() {
  if (installed) return
  installed = true
  for (const kind of SYNCED_KINDS) {
    const table = db.table(SYNCED_TABLES[kind])
    const item = (id: string, deleted: boolean, data?: unknown): OutboxItem =>
      ({ key: keyOf(kind, id), kind, id, deleted, ...(deleted ? { data } : {}), ts: Date.now() })
    table.hook('creating', function (pk, obj, tx) { enqueue(tx, item(String(obj?.id ?? pk), false)) })
    table.hook('updating', function (_mods, pk, obj, tx) { enqueue(tx, item(String(obj?.id ?? pk), false)) })
    table.hook('deleting', function (pk, obj, tx) { enqueue(tx, item(String(obj?.id ?? pk), true, obj)) })
  }
}

const SYNC_TABLE_NAMES = [...Object.values(SYNCED_TABLES), 'outbox', 'meta']

/** Run cloud-originated writes. The outbox hooks skip everything done inside. */
export function asRemote<T>(fn: () => Promise<T>): Promise<T> {
  return db.transaction('rw', SYNC_TABLE_NAMES, async (tx) => {
    remoteTx.add(tx as unknown as Transaction)
    return fn()
  })
}

/** Queue every local row, e.g. when a head coach first turns on sync for an existing program. */
export async function enqueueAll() {
  const ts = Date.now()
  for (const kind of SYNCED_KINDS) {
    const rows = await db.table(SYNCED_TABLES[kind]).toArray() as { id: string }[]
    await db.outbox.bulkPut(rows.map((r) => ({ key: keyOf(kind, r.id), kind, id: r.id, deleted: false, ts })))
  }
  listeners.forEach((f) => f())
}
