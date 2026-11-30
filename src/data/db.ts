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
}

db.version(1).stores({
  team: 'id',
  staff: 'id, role',
  players: 'id, level, last, number',
  depth: 'id, side',
  plays: 'id, side, formation, *tags',
})

export const uid = () => crypto.randomUUID()
