import { describe, expect, it } from 'vitest'
import { COVERAGES, FRONTS, PRESSURES } from './defense'
import { OFFENSE_CATALOG } from './offense'
import {
  EMPTY_DEFENSE, EMPTY_OFFENSE, addFromLibrary, distinctCalls, filterCalls, filterOffense, groupCalls, groupOffense, libraryCopies, libraryPlay, offenseFormations,
} from './browse'

describe('offense browsing', () => {
  it('every catalog entry builds a playbook play', () => {
    for (const e of OFFENSE_CATALOG) {
      const p = libraryPlay(e.id)
      expect(p, e.id).not.toBeNull()
      expect(p!.side).toBe('O')
      expect(p!.libraryId).toBe(e.id)
    }
  })

  it('filters by run / pass, formation and search words', () => {
    const runs = filterOffense(OFFENSE_CATALOG, { ...EMPTY_OFFENSE, type: 'run' })
    expect(runs.length).toBeGreaterThan(0)
    expect(runs.every((e) => e.type === 'run')).toBe(true)
    const iRight = filterOffense(OFFENSE_CATALOG, { ...EMPTY_OFFENSE, formation: 'i-right' })
    expect(iRight.length).toBeGreaterThan(0)
    expect(iRight.every((e) => e.formation === 'i-right')).toBe(true)
    expect(filterOffense(OFFENSE_CATALOG, { ...EMPTY_OFFENSE, q: 'gun MESH' }).map((e) => e.name)).toEqual(['Gun Trips Rt Mesh', 'Gun Doubles Mesh'])
    // personnel is searchable
    const p22 = filterOffense(OFFENSE_CATALOG, { ...EMPTY_OFFENSE, q: '22 personnel' })
    expect(p22.length).toBeGreaterThan(0)
    expect(p22.every((e) => e.formation === 'double-wing')).toBe(true)
    expect(filterOffense(OFFENSE_CATALOG, { ...EMPTY_OFFENSE, q: 'zzz' })).toEqual([])
  })

  it('groups by concept (runs first) and by formation, losing nothing', () => {
    const byConcept = groupOffense(OFFENSE_CATALOG, 'concept')
    expect(byConcept[0].detail).toBe('Run')
    expect(byConcept.at(-1)!.detail).toBe('Pass')
    expect(byConcept.flatMap((g) => g.items)).toHaveLength(OFFENSE_CATALOG.length)
    expect(byConcept.every((g) => g.items.every((e) => e.concept === g.key))).toBe(true)
    const byFormation = groupOffense(OFFENSE_CATALOG, 'formation')
    expect(byFormation.flatMap((g) => g.items)).toHaveLength(OFFENSE_CATALOG.length)
    expect(byFormation.every((g) => g.items.length > 0)).toBe(true)
    expect(offenseFormations().length).toBe(byFormation.length)
  })
})

describe('defense browsing', () => {
  const calls = distinctCalls()

  it('lists each distinct call once (forced-coverage pressures are not repeated)', () => {
    expect(new Set(calls.map((c) => c.id)).size).toBe(calls.length)
    const forcing = PRESSURES.filter((p) => p.forces)
    const expected = FRONTS.length * ((PRESSURES.length - forcing.length) * COVERAGES.length + forcing.length * 3)
    expect(calls).toHaveLength(expected)
    expect(calls.some((c) => c.call.pressure === 'fire' && c.call.coverage === 'c2')).toBe(false)
    expect(calls.some((c) => c.call.pressure === 'fire' && c.call.coverage === 'c3s')).toBe(true)
  })

  it('defaults to base calls and filters by front, coverage, pressure and words', () => {
    const base = filterCalls(calls, EMPTY_DEFENSE)
    expect(base).toHaveLength(FRONTS.length * COVERAGES.length)
    expect(filterCalls(calls, { ...EMPTY_DEFENSE, front: '34', coverage: 'c2' }).map((c) => c.name)).toEqual(['3-4 Okie Cover 2'])
    const tampa = filterCalls(calls, { ...EMPTY_DEFENSE, pressure: 'all', q: 'tampa mike blitz' })
    expect(tampa.length).toBeGreaterThan(0)
    expect(tampa.every((c) => c.call.coverage === 't2')).toBe(true)
    expect(tampa.filter((c) => c.call.pressure === 'mike')).toHaveLength(FRONTS.length)
    const man = filterCalls(calls, { ...EMPTY_DEFENSE, front: '43-over', q: 'man' })
    expect(new Set(man.map((c) => c.call.coverage))).toEqual(new Set(['c0', 'c1r', 'c2m']))
  })

  it('groups by front in front order', () => {
    const g = groupCalls(filterCalls(calls, EMPTY_DEFENSE))
    expect(g.map((x) => x.key)).toEqual(FRONTS.map((f) => f.id))
    expect(g.every((x) => x.items.length === COVERAGES.length)).toBe(true)
  })
})

describe('adding to the playbook', () => {
  it('clones a library entry with a new id, call number and the library id kept', () => {
    const p = addFromLibrary('def:43-over:c3s:none', 'abc', 7, 1000)!
    expect(p).toMatchObject({ id: 'abc', callNumber: 7, side: 'D', createdAt: 1000, updatedAt: 1000, libraryId: 'def:43-over:c3s:none', name: '4-3 Over Cover 3 Sky' })
    expect(p.players).toHaveLength(11)
    const o = addFromLibrary(OFFENSE_CATALOG[0].id, 'o1', 3)!
    expect(o.side).toBe('O')
    // fresh objects: editing one copy can't touch the next
    const o2 = addFromLibrary(OFFENSE_CATALOG[0].id, 'o2', 4)!
    o.players[0].at.x = 99
    expect(o2.players[0].at.x).not.toBe(99)
    expect(addFromLibrary('def:nope:c3s:none', 'x', 1)).toBeNull()
    expect(addFromLibrary('xyz', 'x', 1)).toBeNull()
  })

  it('finds the latest playbook copy of each library entry', () => {
    const m = libraryCopies([
      { id: 'a', libraryId: 'off:x', updatedAt: 1 }, { id: 'b', libraryId: 'off:x', updatedAt: 5 }, { id: 'c', updatedAt: 9 },
    ])
    expect(m.get('off:x')).toBe('b')
    expect(m.size).toBe(1)
  })
})
