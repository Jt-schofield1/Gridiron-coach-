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

export const uid = () => crypto.randomUUID()
