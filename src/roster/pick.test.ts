import { describe, expect, it } from 'vitest'
import type { DepthChart, Player } from '../data/types'
import { addToSlot, listingText, listings, matchesPlayer, pickerRows, removeFromSlot } from './pick'

const pl = (id: string, number: number, first: string, last: string, positions: string[], level: Player['level'] = 'middle'): Player =>
  ({ id, number, first, last, positions, level, status: 'active' })
const players = [
  pl('a', 2, 'Marcus', 'Hill', ['QB', 'S']), pl('b', 12, 'Noah', 'Price', ['QB']), pl('c', 21, 'Devin', 'Young', ['RB', 'CB']),
  pl('d', 1, 'Jaylen', 'Brooks', ['WR', 'CB']), pl('e', 55, 'Dre', 'Jones', ['OL', 'DE']), pl('v', 7, 'Varsity', 'Kid', ['QB'], 'varsity'),
]
const charts: DepthChart[] = [
  { id: 'O-middle', name: 'O', side: 'O', slots: [{ slot: 'QB', playerIds: ['a'] }, { slot: 'RB', playerIds: ['c'] }] },
  { id: 'D-middle', name: 'D', side: 'D', slots: [{ slot: 'FS', playerIds: ['d', 'a'] }, { slot: 'CB (L)', playerIds: ['c'] }] },
  { id: 'ST-middle', name: 'ST', side: 'ST', slots: [{ slot: 'KR', playerIds: ['c', 'd'] }] },
]

describe('depth chart: adding a player by hand', () => {
  it('lists every other place a player is on the chart, offense first', () => {
    expect(listings(charts, 'c')).toEqual([{ side: 'O', slot: 'RB', rank: 1 }, { side: 'D', slot: 'CB (L)', rank: 1 }, { side: 'ST', slot: 'KR', rank: 1 }])
    expect(listingText(listings(charts, 'a'))).toBe('QB 1st, FS 2nd')
    expect(listings(charts, 'e')).toEqual([])
  })

  it('searches by first or last name, position, or jersey number', () => {
    const marcus = players[0]
    expect(matchesPlayer(marcus, 'mar')).toBe(true)
    expect(matchesPlayer(marcus, 'hill')).toBe(true)
    expect(matchesPlayer(marcus, 'Marcus Hill')).toBe(true)
    expect(matchesPlayer(marcus, '2')).toBe(true)
    expect(matchesPlayer(marcus, '#2')).toBe(true)
    expect(matchesPlayer(marcus, '21')).toBe(false) // numbers match exactly, so 2 doesn't find 21
    expect(matchesPlayer(marcus, 'qb')).toBe(true)
    expect(matchesPlayer(marcus, 'qb noah')).toBe(false)
    expect(matchesPlayer(marcus, '  ')).toBe(true)
  })

  it('offers this level only, players who fit the slot first, and marks who is already in it', () => {
    const { fits, rest } = pickerRows(players, charts, 'O', 'QB', 'middle')
    expect(fits.map((r) => r.player.id)).toEqual(['a', 'b']) // by number; the varsity QB isn't offered
    expect(fits[0].inSlot).toBe(true)
    expect(fits[1].inSlot).toBe(false)
    expect(rest.map((r) => r.player.id)).toEqual(['d', 'c', 'e'])
    // the slot being filled isn't repeated in "other slots"
    expect(fits[0].others).toEqual([{ side: 'D', slot: 'FS', rank: 2 }])
    expect(pickerRows(players, charts, 'O', 'QB', 'middle', '21').rest.map((r) => r.player.id)).toEqual(['c'])
    // defensive slot names map to positions: DE (L) takes DE / DL
    expect(pickerRows(players, charts, 'D', 'DE (L)', 'middle').fits.map((r) => r.player.id)).toEqual(['e'])
  })

  it('adds to the bottom of the slot and never twice', () => {
    const next = addToSlot(charts[0], 'QB', 'b')!
    expect(next.slots[0].playerIds).toEqual(['a', 'b'])
    expect(charts[0].slots[0].playerIds).toEqual(['a']) // not mutated
    expect(addToSlot(next, 'QB', 'b')).toBeNull()
    expect(addToSlot(charts[0], 'TE', 'e')!.slots.at(-1)).toEqual({ slot: 'TE', playerIds: ['e'] })
  })

  it('takes a player out of one slot only', () => {
    const next = removeFromSlot(charts[1], 'FS', 'a')!
    expect(next.slots[0].playerIds).toEqual(['d'])
    expect(removeFromSlot(next, 'FS', 'a')).toBeNull()
    expect(removeFromSlot(charts[1], 'CB (L)', 'a')).toBeNull()
  })
})
