import { describe, expect, it } from 'vitest'
import type { Play } from '../playbook/model'
import { offenseById } from '../playbook/library/offense'
import { buildDefense } from '../playbook/library/defense'
import { simulate } from './sim'
import { progressionOf, readCaption } from './reads'

const stamp = (p: Omit<Play, 'id' | 'createdAt' | 'updatedAt'>, id: string) => ({ ...p, id, createdAt: 0, updatedAt: 0 }) as Play
const run = (id: string, coverage: string) => { const o = stamp(offenseById(id)!, 'o'); return simulate(o, stamp(buildDefense({ front: '43-over', coverage, pressure: 'none' }, o), 'd')) }

describe('reads caption', () => {
  it('says what the QB saw only once he acts on it', () => {
    const sim = run('off:gun-doubles:Curl-Flat:R', 'c3s')
    const { looks, thrownT } = progressionOf(sim)
    expect(looks.length).toBe(2)
    expect(readCaption(sim, looks[0].t + 0.05)).toEqual([expect.stringMatching(/^Read 1: .* - reading\.\.\.$/)])
    const after = readCaption(sim, thrownT + 0.05)
    expect(after[0]).toMatch(/Read 1: .* - covered/)
    expect(after[1]).toMatch(/Read 2: .* - open, throw it/)
  })
  it('option plays: names the key and what he did', () => {
    const sim = run('off:gun-trips-rt:Zone Read:L', 'c3s')
    expect(sim.key).toBeGreaterThanOrEqual(0)
    const end = readCaption(sim, sim.tEnd)
    expect(end.some((l) => /Read key: DE/.test(l))).toBe(true)
    expect(end.some((l) => /QB (gives|keeps)/.test(l))).toBe(true)
  })
  it('man coverage matchups are reported', () => {
    expect(run('off:gun-doubles:Smash:R', 'c1r').man.length).toBeGreaterThanOrEqual(4)
    expect(run('off:gun-doubles:Smash:R', 'c3s').man.length).toBe(0)
  })
})
