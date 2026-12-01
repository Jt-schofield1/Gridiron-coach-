import { describe, expect, it } from 'vitest'
import type { Player } from '../data/types'
import { planImport } from './importRoster'
import { moveId, ordinal } from './order'

let n = 0
const id = () => `new-${++n}`
const hill: Player = { id: 'p1', first: 'Marcus', last: 'Hill', number: 2, positions: ['QB'], level: 'varsity', status: 'injured', grade: 11 }

describe('planImport', () => {
  it('adds new players at a level the team runs', () => {
    const r = planImport('#\tFirst\tLast\tPos\tGrade\n9\tCaleb\tReed\tWR/CB\t11', [], ['jv', 'varsity'], id)
    expect(r).toHaveLength(1)
    expect(r[0]).toMatchObject({ kind: 'new', player: { first: 'Caleb', last: 'Reed', number: 9, positions: ['WR', 'CB'], level: 'varsity', status: 'active' } })
  })
  it('merges a match by name and number, keeping status and id', () => {
    const r = planImport('2 Marcus Hill QB/S 12', [hill], ['varsity'], id)
    expect(r[0].kind).toBe('update')
    expect(r[0].player).toMatchObject({ id: 'p1', status: 'injured', positions: ['QB', 'S'], grade: 12 })
    if (r[0].kind === 'update') expect(r[0].changes).toEqual(['grade', 'positions'])
  })
  it('treats a different number as a different player, and an identical row as unchanged', () => {
    expect(planImport('7 Marcus Hill QB', [hill], ['varsity'], id)[0].kind).toBe('new')
    expect(planImport('2 Marcus Hill QB 11', [hill], ['varsity'], id)[0].kind).toBe('same')
    expect(planImport('Marcus Hill', [hill], ['varsity'], id)[0].kind).toBe('same')
  })
})

describe('depth order helpers', () => {
  it('moves one step and refuses past the ends', () => {
    expect(moveId(['a', 'b', 'c'], 1, -1)).toEqual(['b', 'a', 'c'])
    expect(moveId(['a', 'b', 'c'], 2, 1)).toBeNull()
    expect(moveId(['a', 'b', 'c'], 0, -1)).toBeNull()
  })
  it('writes ordinals', () => {
    expect([1, 2, 3, 4, 11, 12, 21, 22].map(ordinal)).toEqual(['1st', '2nd', '3rd', '4th', '11th', '12th', '21st', '22nd'])
  })
})
