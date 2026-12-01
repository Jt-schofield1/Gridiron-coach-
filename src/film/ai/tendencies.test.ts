import { describe, expect, it } from 'vitest'
import { bucketOf, tendencies, type TaggedPlay } from './tendencies'

const P = (down: 1 | 2 | 3 | 4, distance: number, playType: TaggedPlay['playType'], extra: Partial<TaggedPlay> = {}): TaggedPlay => ({ down, distance, playType, ...extra })

describe('tendencies', () => {
  const plays: TaggedPlay[] = [
    ...Array.from({ length: 6 }, (_, i) => P(1, 10, i < 5 ? 'run' : 'pass', { formation: 'I Right', hash: 'L', direction: 'R', concept: 'Power', gain: 4 })),
    ...Array.from({ length: 5 }, () => P(3, 8, 'pass', { formation: 'Gun Trips Rt', hash: 'R', direction: 'L', concept: 'Mesh', gain: 6 })),
    P(3, 2, 'run', { formation: 'I Right', hash: 'M' }),
    P(2, 5, 'rpo', { formation: 'Gun Trips Rt', hash: 'R', direction: 'R' }),
  ]
  const t = tendencies(plays)

  it('buckets distance', () => {
    expect([1, 3, 4, 6, 7, 15].map(bucketOf)).toEqual(['short', 'short', 'medium', 'medium', 'long', 'long'])
  })

  it('run/pass by down & distance', () => {
    expect(t.byDownDistance.map((d) => d.key)).toEqual(['1st & long', '2nd & medium', '3rd & short', '3rd & long'])
    const firstLong = t.byDownDistance[0].split
    expect(firstLong.runPct).toBeCloseTo(0.83, 2)
    expect(firstLong.avgGain).toBe(4)
    expect(firstLong.top[0]).toEqual({ name: 'Power', n: 6, pct: 1 })
    const rpo = t.byDownDistance[1].split
    expect(rpo.runPct).toBe(0.5)
    expect(t.byDownDistance[3].split.passPct).toBe(1)
  })

  it('formation frequencies', () => {
    expect(t.byFormation.map((f) => [f.formation, f.n])).toEqual([['I Right', 7], ['Gun Trips Rt', 6]])
    expect(t.byFormation[0].pct).toBeCloseTo(7 / 13, 2)
  })

  it('hash tendencies including direction to the field', () => {
    const L = t.byHash.find((h) => h.hash === 'L')!
    expect(L.directionPct).toEqual({ L: 0, M: 0, R: 1 })
    expect(t.byHash.map((h) => h.hash)).toEqual(['L', 'M', 'R'])
    expect(t.byHash.find((h) => h.hash === 'M')!.directionPct).toBeNull()
  })

  it('call-outs only from adequate samples', () => {
    expect(t.callouts.some((c) => c.startsWith('3rd & long: 100% pass'))).toBe(true)
    expect(t.callouts.some((c) => c.startsWith('1st & long: 83% run'))).toBe(true)
    expect(t.callouts.some((c) => c.includes('L hash: 100% of plays go to the field'))).toBe(true)
    expect(t.callouts.some((c) => c.startsWith('3rd & short'))).toBe(false)
  })

  it('empty input', () => {
    const e = tendencies([])
    expect(e.total).toBe(0)
    expect(e.byDownDistance).toEqual([])
    expect(e.overall.runPct).toBe(0)
  })
})
