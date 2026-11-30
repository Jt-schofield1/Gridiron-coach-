import type { Table } from 'dexie'
import { db } from '../data/db'
import { supabase } from './client'
import { coalesce, keyOf, shouldApplyRemote, sideOf, type Kind, type Remote } from './merge'

/**
 * Local-first sync. Every local write lands in IndexedDB immediately and is queued
 * in `outbox`; the queue is pushed when online. Remote changes are pulled
 * incrementally and streamed via Supabase Realtime. Conflicts: last writer wins per document.
 */
const TABLES: Record<Kind, () => Table<{ id: string }, string>> = {
  player: () => db.players as never,
  play: () => db.plays as never,
  depth: () => db.depth as never,
  staff: () => db.staff as never,
}

let applyingRemote = false
let teamId: string | null = null

export function installHooks() {
  for (const [kind, t] of Object.entries(TABLES) as [Kind, () => Table<{ id: string }, string>][]) {
    const table = t()
    const enqueue = (id: string, data: unknown, deleted: boolean) => {
      if (applyingRemote) return
      const ts = Date.now()
      // Fire-and-forget outside the current transaction.
      queueMicrotask(() => db.outbox.put({ key: keyOf(kind, id), kind, id, data, deleted, ts }).then(() => schedulePush()))
    }
    table.hook('creating', (_pk, obj) => { enqueue(obj.id, obj, false) })
    table.hook('updating', (mods, _pk, obj) => { enqueue(obj.id, { ...obj, ...flatten(mods) }, false) })
    table.hook('deleting', (_pk, obj) => { enqueue(obj.id, obj, true) })
  }
}

function flatten(mods: object) {
  // Dexie passes keypath mods like {'a.b': 1}; our docs are shallow so top-level keys suffice.
  return Object.fromEntries(Object.entries(mods).filter(([k]) => !k.includes('.')))
}

let pushTimer: ReturnType<typeof setTimeout> | undefined
function schedulePush() { clearTimeout(pushTimer); pushTimer = setTimeout(() => { push().catch(console.warn) }, 600) }

export async function push() {
  if (!supabase || !teamId || !navigator.onLine) return
  const items = coalesce(await db.outbox.toArray())
  if (!items.length) return
  const rows = items.map((i) => ({ team_id: teamId, kind: i.kind, id: i.id, side: sideOf(i.kind as Kind, (i.data ?? {}) as Record<string, unknown>), data: i.data, deleted: i.deleted }))
  const { error } = await supabase.from('records').upsert(rows)
  if (error) throw error
  await db.outbox.bulkDelete(items.map((i) => i.key))
}

export async function pull() {
  if (!supabase || !teamId) return
  const since = (await db.meta.get('lastPulled'))?.value ?? '1970-01-01T00:00:00Z'
  const { data, error } = await supabase.from('records').select('kind,id,data,deleted,updated_at').eq('team_id', teamId).gt('updated_at', since).order('updated_at').limit(1000)
  if (error) throw error
  if (data?.length) await applyRemote(data as Remote[])
}

async function applyRemote(rows: Remote[]) {
  const pending = new Map((await db.outbox.toArray()).map((o) => [o.key, o.ts]))
  applyingRemote = true
  try {
    for (const r of rows) {
      const table = TABLES[r.kind]?.()
      if (!table || !shouldApplyRemote(r, pending)) continue
      if (r.deleted) await table.delete(r.id)
      else await table.put(r.data as { id: string })
    }
    await db.meta.put({ key: 'lastPulled', value: rows[rows.length - 1].updated_at })
  } finally { applyingRemote = false }
}

/** Start syncing a team: initial upload of everything local, then pull + live updates. */
export async function startSync(id: string, { uploadAll = false } = {}) {
  if (!supabase) return () => {}
  teamId = id
  if (uploadAll) {
    const now = Date.now()
    for (const [kind, t] of Object.entries(TABLES) as [Kind, () => Table<{ id: string }, string>][]) {
      const all = await t().toArray()
      await db.outbox.bulkPut(all.map((d) => ({ key: keyOf(kind, d.id), kind, id: d.id, data: d, deleted: false, ts: now })))
    }
  }
  await push().catch(console.warn)
  await pull().catch(console.warn)
  const ch = supabase.channel(`team-${id}`)
    .on('postgres_changes', { event: '*', schema: 'public', table: 'records', filter: `team_id=eq.${id}` }, () => { pull().catch(console.warn) })
    .subscribe()
  const online = () => { push().then(pull).catch(console.warn) }
  window.addEventListener('online', online)
  return () => { supabase!.removeChannel(ch); window.removeEventListener('online', online); teamId = null }
}
