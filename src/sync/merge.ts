/** Pure sync decisions, kept separate so they can be unit-tested. */
export type Kind = 'player' | 'play' | 'depth' | 'staff'

export interface Pending { key: string; ts: number }
export interface Remote { kind: Kind; id: string; data: unknown; deleted: boolean; updated_at: string }

export const keyOf = (kind: string, id: string) => `${kind}:${id}`

/**
 * Last-writer-wins per document. A remote change is applied unless this device
 * has an unsent edit to the same document that is newer.
 */
export function shouldApplyRemote(remote: Remote, pending: Map<string, number>): boolean {
  const localTs = pending.get(keyOf(remote.kind, remote.id))
  if (localTs === undefined) return true
  return Date.parse(remote.updated_at) > localTs
}

/** Collapse several queued edits to the same document into the latest one. */
export function coalesce<T extends Pending>(items: T[]): T[] {
  const m = new Map<string, T>()
  for (const it of items) { const cur = m.get(it.key); if (!cur || it.ts >= cur.ts) m.set(it.key, it) }
  return [...m.values()]
}

/** Side of the ball for permission checks on the server (plays and depth charts). */
export function sideOf(kind: Kind, data: Record<string, unknown>): 'O' | 'D' | 'ST' | null {
  if (kind === 'play' || kind === 'depth') return (data.side as 'O' | 'D' | 'ST') ?? null
  return null
}
