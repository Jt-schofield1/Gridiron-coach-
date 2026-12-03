import { describe, expect, it } from 'vitest'
import type { Player } from '../data/types'
import { autoDepth, placeNewPlayers } from './autoDepth'

const P = (id: string, positions: string[], level: Player['level'] = 'middle'): Player =>
  ({ id, first: id, last: 'X', positions, level, status: 'active' })

describe('placeNewPlayers', () => {
  const base = [P('qb1', ['QB']), P('qb2', ['QB', 'SS']), P('lb1', ['LB'])]
  const charts = autoDepth(base, 'middle')

  it('adds a new player to the bottom of the slot for their first position, keeping the order', () => {
    const qb = charts.find((c) => c.side === 'O')!.slots.find((s) => s.slot === 'QB')!
    const swapped = charts.map((c) => c.side === 'O' ? { ...c, slots: c.slots.map((s) => s.slot === 'QB' ? { ...s, playerIds: [...qb.playerIds].reverse() } : s) } : c)
    const out = placeNewPlayers(swapped, [...base, P('qb3', ['QB', 'LB'])])
    const o = out.find((c) => c.side === 'O')!
    expect(o.slots.find((s) => s.slot === 'QB')!.playerIds).toEqual(['qb2', 'qb1', 'qb3'])
    // a two-way kid also lands on defense, once
    const d = out.find((c) => c.side === 'D')!
    expect(d.slots.flatMap((s) => s.playerIds).filter((id) => id === 'qb3')).toHaveLength(1)
  })

  it('changes nothing when everyone is already listed, or the player is on another level', () => {
    expect(placeNewPlayers(charts, base)).toEqual([])
    expect(placeNewPlayers(charts, [...base, P('jv', ['QB'], 'jv')])).toEqual([])
  })

  it('skips players with no position the chart knows', () => {
    expect(placeNewPlayers(charts, [...base, P('mgr', [])])).toEqual([])
  })
})
