import Dexie, { type EntityTable } from 'dexie'
import type { DepthChart, Player, Staff, Team } from './types'
import type { Play } from '../playbook/model'
import type { Film, FilmPlay } from '../film/model'

/** Local-first store. Everything works offline; cloud sync layers on top. */
export const db = new Dexie('gridiron') as Dexie & {
  team: EntityTable<Team, 'id'>
  staff: EntityTable<Staff, 'id'>
  players: EntityTable<Player, 'id'>
  depth: EntityTable<DepthChart, 'id'>
  plays: EntityTable<Play, 'id'>
  films: EntityTable<Film, 'id'>
  filmPlays: EntityTable<FilmPlay, 'id'>
  /** fallback video storage when neither a file handle nor OPFS writes are available */
  filmBlobs: EntityTable<{ id: string; blob: Blob }, 'id'>
  /** local edits waiting to be pushed to the cloud (src/sync) */
  outbox: EntityTable<OutboxItem, 'key'>
  /** small key/value store for sync bookkeeping (cloud link, pull cursor) */
  meta: EntityTable<{ key: string; value: unknown }, 'key'>
  /** photos to trace under a play (src/playbook/Backdrop.tsx); local only, never synced */
  backdrops: EntityTable<Backdrop, 'id'>
}

/** A photo under a play in the editor, placed in field yards. id = the play's id. */
export interface Backdrop {
  id: string
  blob: Blob
  /** pixel size of the stored JPEG */
  w: number
  h: number
  /** centre (field yards) and width (yards) on the field */
  cx: number
  cy: number
  width: number
  opacity: number
  updatedAt: number
}

export interface OutboxItem {
  /** `${kind}__${id}`, same as the cloud document id */
  key: string
  kind: string
  id: string
  deleted: boolean
  /** last known document, kept for deletes so the server can check side-of-ball permissions */
  data?: unknown
  /** local clock when the edit was made; last writer wins */
  ts: number
}

db.version(1).stores({
  team: 'id',
  staff: 'id, role',
  players: 'id, level, last, number',
  depth: 'id, side',
  plays: 'id, side, formation, *tags',
})

// v2: film room. Additive only; v1 tables are unchanged.
db.version(2).stores({
  films: 'id, opponent, date, type, level',
  filmPlays: 'id, filmId, [filmId+index]',
  filmBlobs: 'id',
})

// v3: cloud sync bookkeeping. Additive only.
db.version(3).stores({
  outbox: 'key, ts',
  meta: 'key',
})

// v4: photos to trace (play builder). Additive only, local only.
db.version(4).stores({
  backdrops: 'id',
})

export const uid = () => crypto.randomUUID()
