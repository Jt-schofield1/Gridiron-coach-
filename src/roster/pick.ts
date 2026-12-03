/**
 * Putting a player into a depth-chart slot by hand: who to offer (search by name or number, the
 * players who fit the slot first), where else each one is listed, and the chart edits themselves.
 * Pure: DepthPage writes the result.
 */
import type { DepthChart, Player, Side } from '../data/types'
import { slotPositions } from './autoDepth'
import { ordinal } from './order'

export interface Listing { side: Side; slot: string; rank: number }
export interface PickRow {
  player: Player
  /** already listed in the slot being filled (can't be added twice) */
  inSlot: boolean
  /** his place in that slot (1 = starter), 0 when he isn't in it */
  slotRank: number
  /** plays a position this slot takes */
  fits: boolean
  /** every other place on this level's charts */
  others: Listing[]
}

const SIDE_ORDER: Side[] = ['O', 'D', 'ST']

/** Every slot a player is listed in on these charts, offense first, in slot order. */
export function listings(charts: DepthChart[], id: string): Listing[] {
  const out: Listing[] = []
  for (const side of SIDE_ORDER) for (const c of charts.filter((x) => x.side === side)) {
    for (const s of c.slots) {
      const i = s.playerIds.indexOf(id)
      if (i >= 0) out.push({ side, slot: s.slot, rank: i + 1 })
    }
  }
  return out
}

/** "QB 1st, FS 2nd" */
export const listingText = (ls: Listing[]) => ls.map((l) => `${l.slot} ${ordinal(l.rank)}`).join(', ')

/** Does the search text match this player? Words match the name or positions; a number matches the jersey ("12" or "#12"). */
export function matchesPlayer(p: Pick<Player, 'first' | 'last' | 'number' | 'positions'>, query: string): boolean {
  const words = query.trim().toLowerCase().replace(/#/g, ' ').split(/\s+/).filter(Boolean)
  if (!words.length) return true
  const name = `${p.first} ${p.last}`.toLowerCase()
  const pos = p.positions.map((x) => x.toLowerCase())
  return words.every((w) => /^\d+$/.test(w)
    ? p.number !== undefined && String(p.number) === w
    : name.includes(w) || pos.includes(w))
}

/**
 * The players offered for `slot`: this level's roster filtered by `query`, split into those who
 * play a position the slot takes and everyone else, each sorted by jersey number. Players already
 * in the slot stay in the list (marked) so the coach sees why they can't be picked.
 */
export function pickerRows(players: Player[], charts: DepthChart[], side: Side, slot: string, level: string, query = ''): { fits: PickRow[]; rest: PickRow[] } {
  const chart = charts.find((c) => c.side === side)
  const inSlot = chart?.slots.find((s) => s.slot === slot)?.playerIds ?? []
  const wants = slotPositions(side, slot)
  const rows = players
    .filter((p) => p.level === level && matchesPlayer(p, query))
    .sort((a, b) => (a.number ?? 999) - (b.number ?? 999) || a.last.localeCompare(b.last))
    .map((p): PickRow => ({
      player: p,
      inSlot: inSlot.includes(p.id),
      slotRank: inSlot.indexOf(p.id) + 1,
      fits: p.positions.some((x) => wants.includes(x) || x === slot),
      others: listings(charts, p.id).filter((l) => !(l.side === side && l.slot === slot)),
    }))
  return { fits: rows.filter((r) => r.fits), rest: rows.filter((r) => !r.fits) }
}

/** The chart with `id` added at the bottom of `slot` (a slot the chart lacks is created). Null if already there. */
export function addToSlot(chart: DepthChart, slot: string, id: string): DepthChart | null {
  const s = chart.slots.find((x) => x.slot === slot)
  if (s?.playerIds.includes(id)) return null
  const slots = s ? chart.slots.map((x) => (x.slot === slot ? { ...x, playerIds: [...x.playerIds, id] } : x)) : [...chart.slots, { slot, playerIds: [id] }]
  return { ...chart, slots }
}

/** The chart with `id` taken out of `slot`; null if he wasn't in it. */
export function removeFromSlot(chart: DepthChart, slot: string, id: string): DepthChart | null {
  const s = chart.slots.find((x) => x.slot === slot)
  if (!s?.playerIds.includes(id)) return null
  return { ...chart, slots: chart.slots.map((x) => (x.slot === slot ? { ...x, playerIds: x.playerIds.filter((y) => y !== id) } : x)) }
}
