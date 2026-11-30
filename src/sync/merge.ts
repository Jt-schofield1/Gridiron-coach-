/** Pure sync decisions, kept separate so they can be unit-tested. */
import type { Side } from '../data/types'
import type { Kind } from './roles'

export type { Kind }

export interface Pending { key: string; ts: number }
/** A record as it arrives from the cloud. `updatedAt` is the server's clock, in ms. */
export interface Remote { kind: Kind; id: string; data: unknown; deleted: boolean; updatedAt: number }

/** Outbox key and Firestore document id: `play__<id>`. */
export const keyOf = (kind: string, id: string) => `${kind}__${id}`

/**
 * Last-writer-wins per document. A remote change is applied unless this device
 * has an unsent edit to the same document that is newer.
 */
export function shouldApplyRemote(remote: Remote, pending: Map<string, number>): boolean {
  const localTs = pending.get(keyOf(remote.kind, remote.id))
  if (localTs === undefined) return true
  return remote.updatedAt > localTs
}

/** Collapse several queued edits to the same document into the latest one. */
export function coalesce<T extends Pending>(items: T[]): T[] {
  const m = new Map<string, T>()
  for (const it of items) { const cur = m.get(it.key); if (!cur || it.ts >= cur.ts) m.set(it.key, it) }
  return [...m.values()]
}

/** Side of the ball for permission checks on the server (plays and depth charts). */
export function sideOf(kind: Kind, data: Record<string, unknown> | null | undefined): Side | null {
  if (kind === 'play' || kind === 'depth') {
    const s = data?.side
    return s === 'O' || s === 'D' || s === 'ST' ? s : null
  }
  return null
}

/** Newest server time in a batch, so the next pull only asks for what changed after it. */
export function latest(rows: Pick<Remote, 'updatedAt'>[], since: number): number {
  return rows.reduce((m, r) => Math.max(m, r.updatedAt), since)
}
