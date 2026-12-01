/**
 * How local Dexie rows become cloud records and back. Pure, so it can be tested.
 * Cloud record: teams/{teamId}/records/{kind__id} = { kind, id, side, data, deleted, updatedAt, updatedBy }.
 */
import type { DepthChart, Player, Team } from '../data/types'
import type { FilmPlay } from '../film/model'
import type { Kind } from './roles'

/** Local table for each kind that syncs. 'film' and 'practice' are in the permission matrix but have no synced table: video never leaves the device. */
export const SYNCED_TABLES = {
  team: 'team',
  staff: 'staff',
  player: 'players',
  play: 'plays',
  depth: 'depth',
  clip: 'filmPlays',
} as const satisfies Partial<Record<Kind, string>>

export type SyncedKind = keyof typeof SYNCED_TABLES
export const SYNCED_KINDS = Object.keys(SYNCED_TABLES) as SyncedKind[]
export const kindOfTable = (table: string): SyncedKind | undefined =>
  SYNCED_KINDS.find((k) => SYNCED_TABLES[k] === table)

/** Only what a coach typed or drew on a film play travels; tracking data and AI output stay on the device that ran it. */
const CLIP_FIELDS = ['id', 'filmId', 'index', 'segment', 'tags', 'drawings', 'savedPlayId', 'updatedAt'] as const

/** Firestore rejects `undefined`; a JSON round trip drops it (and any non-data like Dates or handles). */
const plain = <T,>(v: T): T => JSON.parse(JSON.stringify(v ?? null))

export function encode(kind: SyncedKind, row: Record<string, unknown>, players?: Map<string, Player>): Record<string, unknown> {
  if (kind === 'clip') {
    return plain(Object.fromEntries(CLIP_FIELDS.filter((k) => k in row).map((k) => [k, row[k]])))
  }
  if (kind === 'depth' && players) {
    const chart = row as unknown as DepthChart
    const names: NonNullable<DepthChart['names']> = { ...chart.names }
    for (const s of chart.slots ?? []) for (const id of s.playerIds) {
      const p = players.get(id)
      if (p) names[id] = { first: p.first, last: p.last, ...(p.number !== undefined ? { number: p.number } : {}) }
    }
    return plain({ ...chart, names })
  }
  return plain(row)
}

/**
 * `coach`: on a staff member's device the team record keeps THEIR name and role
 * (the greeting and defaults are personal), not the head coach's who wrote it.
 */
export function decode(kind: SyncedKind, data: unknown, local: Record<string, unknown> | undefined, opts: { coach?: Pick<Team, 'coachName' | 'coachRole'> } = {}) {
  const d = data as Record<string, unknown>
  if (kind === 'clip' && local) {
    const l = local as unknown as FilmPlay
    return { ...l, ...d, trace: l.trace, suggestion: l.suggestion }
  }
  if (kind === 'team' && opts.coach) return { ...d, coachName: opts.coach.coachName, coachRole: opts.coach.coachRole }
  return d
}
