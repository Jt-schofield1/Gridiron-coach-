import { describe, expect, it } from 'vitest'
import type { DepthChart, Player } from '../data/types'
import type { Play } from '../playbook/model'
import { callGroups, depthSections, rosterRows, shortName } from './sheets'

const pl = (id: string, number: number | undefined, first: string, last: string, level: Player['level'] = 'middle', status: Player['status'] = 'active'): Player =>
  ({ id, number, first, last, positions: ['QB'], level, status })
const play = (name: string, side: Play['side'], type: Play['type'], callNumber?: number): Play =>
  ({ id: name, name, side, type, callNumber, formation: 'Gun', tags: [], players: [], createdAt: 0, updatedAt: 0 })

describe('print sheets', () => {
  it('shortens names to an initial and last name', () => {
    expect(shortName({ first: 'Marcus', last: 'Hill' })).toBe('M. Hill')
    expect(shortName({ first: 'marcus', last: 'Hill' })).toBe('M. Hill')
    expect(shortName({ first: 'Pele', last: '' })).toBe('Pele')
    expect(shortName({ first: '', last: 'Hill' })).toBe('Hill')
  })

  it('prints the level\'s charts, dropping players who moved level, keeping synced names', () => {
    const players = [pl('a', 2, 'Marcus', 'Hill'), pl('b', 7, 'Noah', 'Price', 'varsity'), pl('c', 4, 'Tyler', 'Smith', 'middle', 'injured')]
    const charts: DepthChart[] = [
      { id: 'O-middle', name: '', side: 'O', slots: [{ slot: 'QB', playerIds: ['a', 'b', 'c', 'z'] }], names: { z: { first: 'Zed', last: 'Cole', number: 9 } } },
      { id: 'O-varsity', name: '', side: 'O', slots: [{ slot: 'QB', playerIds: ['b'] }] },
    ]
    const s = depthSections(charts, players, 'middle')
    expect(s).toHaveLength(1)
    expect(s[0].title).toBe('Offense')
    expect(s[0].lines[0].players.map((p) => p.name)).toEqual(['M. Hill', 'T. Smith', 'Z. Cole'])
    expect(s[0].lines[0].players[1].status).toBe('injured')
    expect(s[0].deepest).toBe(3)
  })

  it('sorts the roster by number, name or position', () => {
    const players = [pl('a', 12, 'Ann', 'Zed'), pl('b', 3, 'Bo', 'Abe'), pl('c', undefined, 'Cy', 'Moe'), pl('v', 1, 'Vi', 'Var', 'varsity')]
    expect(rosterRows(players, 'middle').map((p) => p.id)).toEqual(['b', 'a', 'c'])
    expect(rosterRows(players, 'middle', 'name').map((p) => p.id)).toEqual(['b', 'c', 'a'])
    expect(rosterRows(players, 'all')).toHaveLength(4)
  })

  it('groups calls the way a play-caller scans them, numbered like the wristband', () => {
    const g = callGroups([play('Mesh', 'O', 'pass', 20), play('Power', 'O', 'run', 10), play('Cover 3', 'D', 'coverage'), play('Mike', 'D', 'pressure', 10), play('Punt', 'ST', 'kick', 40), play('Bubble', 'O', 'screen', 30), play('Drawn', 'O', undefined, 50)])
    expect(g.map((x) => x.title)).toEqual(['Runs', 'Passes', 'Screens', 'Other offense', 'Coverages', 'Pressures', 'Special teams'])
    expect(g[0].calls).toEqual([{ n: 10, name: 'Power', formation: 'Gun' }])
    // a duplicate number is renumbered exactly as the wristband does it
    expect(g.find((x) => x.key === 'pressure')!.calls[0].n).not.toBe(10)
    expect(g.flatMap((x) => x.calls)).toHaveLength(7)
  })
})
