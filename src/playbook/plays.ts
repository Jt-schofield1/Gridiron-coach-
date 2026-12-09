/** Pure play helpers (creation, copying, filtering) plus thin Dexie wrappers. */
import { liveQuery } from 'dexie'
import { useEffect, useState } from 'react'
import { db, uid } from '../data/db'
import { DEFENSE_FRONTS, OFFENSE_FORMATIONS } from './formations'
import type { Play, PlayPlayer, Side } from './model'

export const BLANK = 'Blank'

export function formationsFor(side: Side): string[] {
  if (side === 'O') return [...Object.keys(OFFENSE_FORMATIONS), BLANK]
  if (side === 'D') return [...Object.keys(DEFENSE_FRONTS), BLANK]
  return [BLANK]
}

export function formationPlayers(side: Side, formation: string): PlayPlayer[] {
  const f = side === 'D' ? DEFENSE_FRONTS[formation] : OFFENSE_FORMATIONS[formation]
  if (f) return f()
  // Blank: just a center (offense / ST) or nothing for defense.
  return side === 'D' ? [] : [{ id: 'C', pos: 'C', team: 'O', at: { x: 0, y: -0.5 }, actions: [] }]
}

export function nextCallNumber(plays: Pick<Play, 'callNumber'>[]): number {
  const used = new Set(plays.map((p) => p.callNumber).filter((n): n is number => typeof n === 'number'))
  let n = 1
  while (used.has(n)) n++
  return n
}

export function newPlay(side: Side, formation: string, existing: Pick<Play, 'callNumber'>[] = [], now = Date.now()): Play {
  const label = formation === BLANK ? (side === 'D' ? 'New Defense' : side === 'ST' ? 'New Special Teams' : 'New Play') : `${formation} New Play`
  return {
    id: uid(), name: label, side, formation: formation === BLANK ? '' : formation, tags: [],
    callNumber: nextCallNumber(existing), players: formationPlayers(side, formation),
    type: side === 'D' ? 'coverage' : side === 'ST' ? 'kick' : undefined,
    ballPath: side === 'O' ? [{ from: 'C', to: 'QB', t: 0, kind: 'snap' }] : undefined,
    createdAt: now, updatedAt: now,
  }
}

export function duplicatePlay(play: Play, existing: Pick<Play, 'callNumber'>[] = [], now = Date.now(), suffix = ' (copy)'): Play {
  return { ...structuredClone(play), id: uid(), name: play.name + suffix, callNumber: nextCallNumber(existing), createdAt: now, updatedAt: now }
}

export interface PlayFilter { side: Side | 'all'; formation: string | 'all'; tag: string | 'all'; q: string }
export const EMPTY_FILTER: PlayFilter = { side: 'all', formation: 'all', tag: 'all', q: '' }

export function filterPlays(plays: Play[], f: PlayFilter): Play[] {
  const q = f.q.trim().toLowerCase()
  const words = q ? q.split(/\s+/) : []
  return plays
    .filter((p) => f.side === 'all' || p.side === f.side)
    .filter((p) => f.formation === 'all' || p.formation === f.formation)
    .filter((p) => f.tag === 'all' || p.tags.includes(f.tag))
    .filter((p) => {
      if (!words.length) return true
      const hay = [p.name, p.formation, p.concept ?? '', p.type ?? '', p.tags.join(' '), String(p.callNumber ?? ''), p.notes ?? ''].join(' ').toLowerCase()
      return words.every((w) => hay.includes(w))
    })
    .sort((a, b) => (a.callNumber ?? 9999) - (b.callNumber ?? 9999) || a.name.localeCompare(b.name))
}

/**
 * Tags a coach sees. Library copies used to carry a bookkeeping "library" tag (the link is libraryId
 * now); older books still have it, and it means nothing on a filter chip or a call sheet.
 */
export const shownTags = (tags: string[]) => tags.filter((t) => t !== 'library')
export function allTags(plays: Play[]): string[] {
  return [...new Set(plays.flatMap((p) => shownTags(p.tags)))].sort((a, b) => a.localeCompare(b))
}
export function allFormations(plays: Play[]): string[] {
  return [...new Set(plays.map((p) => p.formation).filter(Boolean))].sort((a, b) => a.localeCompare(b))
}

// ---------------------------------------------------------------- Dexie

/** Live list of plays; updates whenever db.plays changes (any tab). */
export function usePlays(): Play[] | undefined {
  const [plays, setPlays] = useState<Play[] | undefined>(undefined)
  useEffect(() => {
    const sub = liveQuery(() => db.plays.toArray()).subscribe({ next: setPlays, error: (e) => console.error(e) })
    return () => sub.unsubscribe()
  }, [])
  return plays
}

export const savePlay = (p: Play) => db.plays.put({ ...p, updatedAt: Date.now() })
export const deletePlay = (id: string) => db.plays.delete(id)

// ---------------------------------------------------------------- spin-offs (play families)

/** The base play of `play`'s family (itself when it is a base play). */
export const familyRoot = (play: Pick<Play, 'id' | 'parentId'>) => play.parentId ?? play.id

/** Base play first, then its variations oldest first. */
export function familyOf(plays: Play[], play: Pick<Play, 'id' | 'parentId'>): Play[] {
  const root = familyRoot(play)
  const fam = plays.filter((p) => p.id === root || p.parentId === root)
  return fam.sort((a, b) => (a.id === root ? -1 : b.id === root ? 1 : a.createdAt - b.createdAt))
}

/**
 * A spin-off: a copy linked to the family's base play. Named "<base> 2", "<base> 3"... until the coach
 * names it; the name is what changes most often ("Power Rt Boot", "Mesh Wheel").
 */
export function makeVariation(play: Play, all: Play[], now = Date.now(), changes: Partial<Play> = {}): Play {
  const root = familyRoot(play)
  const base = all.find((p) => p.id === root) ?? play
  const n = all.filter((p) => p.parentId === root).length + 2
  const copy = duplicatePlay(play, all, now, '')
  const { libraryId: _l, ...rest } = copy
  return { ...rest, name: `${base.name} ${n}`, parentId: root, tags: play.tags.filter((t) => t !== 'library'), ...changes }
}

/**
 * Order a filtered list so each family sits together: the base play where it falls, its variations
 * right under it. A variation whose base is filtered out stays where it is.
 */
export function groupFamilies(list: Play[]): Play[] {
  const ids = new Set(list.map((p) => p.id))
  const kids = new Map<string, Play[]>()
  for (const p of list) if (p.parentId && ids.has(p.parentId)) kids.set(p.parentId, [...(kids.get(p.parentId) ?? []), p])
  const out: Play[] = []
  for (const p of list) {
    if (p.parentId && ids.has(p.parentId)) continue
    out.push(p, ...(kids.get(p.id) ?? []).sort((a, b) => a.createdAt - b.createdAt))
  }
  return out
}

/** Deleting a base play promotes its oldest variation to base so the family stays together. */
export function reparentAfterDelete(plays: Play[], deletedId: string): Play[] {
  const kids = plays.filter((p) => p.parentId === deletedId).sort((a, b) => a.createdAt - b.createdAt)
  if (!kids.length) return []
  const [head, ...rest] = kids
  const { parentId: _p, ...promoted } = head
  return [promoted as Play, ...rest.map((p) => ({ ...p, parentId: head.id }))]
}
