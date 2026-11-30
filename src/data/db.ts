import Dexie, { type EntityTable } from 'dexie'
import type { DepthChart, Player, Staff, Team } from './types'
import type { Play } from '../playbook/model'

/** Local-first store. Everything works offline; cloud sync layers on top. */
export const db = new Dexie('gridiron') as Dexie & {
  team: EntityTable<Team, 'id'>
  staff: EntityTable<Staff, 'id'>
  players: EntityTable<Player, 'id'>
  depth: EntityTable<DepthChart, 'id'>
  plays: EntityTable<Play, 'id'>
  outbox: EntityTable<{ key: string; kind: string; id: string; data: unknown; deleted: boolean; ts: number }, 'key'>
  meta: EntityTable<{ key: string; value: string }, 'key'>
}

db.version(1).stores({
  team: 'id',
  staff: 'id, role',
  players: 'id, level, last, number',
  depth: 'id, side',
  plays: 'id, side, formation, *tags',
})

// v2: sync outbox + metadata (last pull time, cloud team id).
db.version(2).stores({ outbox: 'key, ts', meta: 'key' })

export const uid = () => crypto.randomUUID()
