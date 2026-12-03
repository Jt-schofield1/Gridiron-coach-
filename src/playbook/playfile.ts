/**
 * Play files: a coach's plays as a plain JSON file they own. Share it with another coach,
 * keep it as a backup, open it on another device. Opening one never overwrites: every play gets
 * a fresh id (spin-off links are kept inside the file) and a free call number.
 */
import { uid } from '../data/db'
import type { Play } from './model'
import { nextCallNumber } from './plays'

export const PLAY_FILE_FORMAT = 'gridiron-coach/plays'

export interface PlayFile { format: typeof PLAY_FILE_FORMAT; version: 1; exportedAt: string; plays: Play[] }

export function toPlayFile(plays: Play[], now = new Date()): string {
  const file: PlayFile = { format: PLAY_FILE_FORMAT, version: 1, exportedAt: now.toISOString(), plays }
  return JSON.stringify(file, null, 1)
}

const isVec = (v: unknown): v is { x: number; y: number } => !!v && typeof (v as { x: unknown }).x === 'number' && typeof (v as { y: unknown }).y === 'number'
function validPlay(p: unknown): p is Play {
  const q = p as Play
  return !!q && typeof q.name === 'string' && ['O', 'D', 'ST'].includes(q.side) && Array.isArray(q.players)
    && q.players.every((pl) => typeof pl.id === 'string' && typeof pl.pos === 'string' && (pl.team === 'O' || pl.team === 'D') && isVec(pl.at) && Array.isArray(pl.actions)
      && pl.actions.every((a) => typeof a.kind === 'string' && Array.isArray(a.path) && a.path.every(isVec)))
}

/** Parse a play file. Throws a coach-readable Error if it isn't one. */
export function readPlayFile(text: string): Play[] {
  let data: unknown
  try { data = JSON.parse(text) } catch { throw new Error("That file isn't a play file (it isn't readable JSON).") }
  const d = data as Partial<PlayFile>
  const list = d?.format === PLAY_FILE_FORMAT ? d.plays : Array.isArray(data) ? data : null
  if (!Array.isArray(list)) throw new Error("That file isn't a Gridiron Coach play file.")
  const good = list.filter(validPlay)
  if (!good.length) throw new Error('No plays found in that file.')
  return good
}

/** Fresh ids, free call numbers, spin-off links remapped inside the imported set (and dropped if the base isn't in it). */
export function prepareImport(incoming: Play[], existing: Pick<Play, 'callNumber'>[], now = Date.now()): Play[] {
  const ids = new Map(incoming.map((p) => [p.id, uid()]))
  const taken = [...existing]
  return incoming.map((p) => {
    const used = new Set(taken.map((x) => x.callNumber))
    const callNumber = p.callNumber !== undefined && !used.has(p.callNumber) ? p.callNumber : nextCallNumber(taken)
    taken.push({ callNumber })
    const parentId = p.parentId ? ids.get(p.parentId) : undefined
    const { parentId: _drop, ...rest } = structuredClone(p)
    return { ...rest, id: ids.get(p.id) ?? uid(), callNumber, createdAt: now, updatedAt: now, ...(parentId ? { parentId } : {}) }
  })
}
