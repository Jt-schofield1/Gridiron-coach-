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
