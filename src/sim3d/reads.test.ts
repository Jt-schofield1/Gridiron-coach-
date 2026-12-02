import { describe, expect, it } from 'vitest'
import type { Play } from '../playbook/model'
import { offenseById } from '../playbook/library/offense'
import { buildDefense } from '../playbook/library/defense'
import { simulate } from './sim'
import { presnapRead, progressionOf, readCaption, zonesOf } from './reads'
import { OFFENSE_CATALOG } from '../playbook/library/offense'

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

describe('pre-snap read and zone areas', () => {
  it('reads the safety shell: 0, 1 or 2 high', () => {
    expect(presnapRead(run('off:gun-doubles:Smash:R', 'c0')).deep).toBe(0)
    expect(presnapRead(run('off:gun-doubles:Smash:R', 'c3s')).deep).toBe(1)
    expect(presnapRead(run('off:gun-doubles:Smash:R', 'c1r')).deep).toBe(1)
    expect(presnapRead(run('off:gun-doubles:Smash:R', 'c2')).deep).toBe(2)
    expect(presnapRead(run('off:gun-doubles:Smash:R', 'c4')).deep).toBe(2)
  })
  it('counts the box against the blockers', () => {
    // gun doubles: five linemen, the back is the runner; a 4-3 with the Sam walked out leaves 6 in the box
    const gun = presnapRead(run('off:gun-doubles:Smash:R', 'c3s'))
    expect(gun.blockers).toBe(5)
    expect(gun.box).toBeGreaterThan(gun.blockers)
    // I formation: line + Y + fullback block for the tailback
    const i = presnapRead(run(OFFENSE_CATALOG.find((e) => e.id.startsWith('off:i-right:'))!.id, 'c2'))
    expect(i.blockers).toBe(7)
    expect(i.lines[1]).toMatch(/in the box vs 7 blockers/)
  })
  it('the caption shows the pre-snap read before the snap', () => {
    const sim = run('off:gun-doubles:Curl-Flat:R', 'c2')
    expect(readCaption(sim, -0.5)[0]).toMatch(/^Pre-snap: 2-high/)
  })
  it('shades every zone defender: deep vs underneath', () => {
    const z3 = zonesOf(run('off:gun-doubles:Smash:R', 'c3s'))
    expect(z3.length).toBe(7)
    expect(z3.filter((z) => z.deep).length).toBe(3)
    const z2 = zonesOf(run('off:gun-doubles:Smash:R', 'c2'))
    expect(z2.filter((z) => z.deep).length).toBe(2)
    expect(zonesOf(run('off:gun-doubles:Smash:R', 'c0')).filter((z) => z.deep).length).toBe(0) // no deep help (a spare man may sit in the hole)
  })
})
