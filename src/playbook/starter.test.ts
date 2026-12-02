import { describe, expect, it } from 'vitest'
import type { Level } from '../data/types'
import { SCHEMES, starterPlays } from './formations'
import type { Play } from './model'
import { alreadyHas, buildRecommended, fitsProgram, libraryTier, missingRecommended, orderedIds, programTier, recommendedFor, recommendedIdsAreListed } from './starter'
import { OFFENSE_CATALOG } from './library/offense'
import { distinctCalls, libraryPlay } from './library/browse'
import { allTags, shownTags } from './plays'

const team = (levels: Level[], offense = 'spread', defense = '43') => ({ levels, offense, defense })

describe('recommended starter playbook', () => {
  it('only uses plays the library lists and can build', () => {
    expect(recommendedIdsAreListed()).toEqual([])
    for (const o of SCHEMES.offense) for (const d of SCHEMES.defense) {
      const rec = recommendedFor(team(['varsity'], o.id, d.id))
      expect(rec.length, `${o.id}/${d.id}`).toBeGreaterThan(20)
      expect(new Set(rec.map((r) => r.libraryId)).size).toBe(rec.length)
    }
  })

  it('gives a middle school program the basic tier only, varsity everything', () => {
    const ms = recommendedFor(team(['middle']))
    expect(ms.every((r) => r.tier === 'basic')).toBe(true)
    expect(ms.filter((r) => r.side === 'O')).toHaveLength(8)
    expect(ms.filter((r) => r.side === 'D')).toHaveLength(4)
    // nothing that needs a read or a full-field progression
    expect(ms.some((r) => /Zone Read|Speed Option|Y-Cross|Dagger|Cover 0|Quarters|Fire zone/.test(r.name))).toBe(false)
    const v = recommendedFor(team(['varsity']))
    expect(v.length).toBeGreaterThan(ms.length)
    expect(new Set(v.map((r) => r.tier))).toEqual(new Set(['basic', 'jv', 'varsity']))
    const jv = recommendedFor(team(['freshman']))
    expect(jv.some((r) => r.tier === 'jv')).toBe(true)
    expect(jv.some((r) => r.tier === 'varsity')).toBe(false)
  })

  it('lists offense before defense, basic tier first, and fits the scheme', () => {
    const rec = recommendedFor(team(['varsity'], 'doublewing', '53'))
    const firstD = rec.findIndex((r) => r.side === 'D')
    expect(rec.slice(firstD).every((r) => r.side === 'D')).toBe(true)
    expect(rec[0].name).toBe('Double Wing Power Rt')
    expect(rec.find((r) => r.side === 'D')!.name).toMatch(/^5-2 Okie Cover 3/)
    // the spread book opens with an inside zone from trips (the earlier starter play), and its first
    // play has an X receiver to draw a route for
    expect(recommendedFor(team(['middle']))[0].name).toBe('Gun Trips Rt Inside Zone Rt')
  })

  it('tags each play with the youngest level that runs it on a multi-level program', () => {
    const t = team(['middle', 'varsity'])
    const plays = buildRecommended(recommendedFor(t), [], t.levels, 1000)
    const basic = plays.find((p) => p.name === 'Gun Trips Rt Inside Zone Rt')!
    expect(basic.tags).toContain('middle school')
    const adv = plays.find((p) => p.name === 'Gun Trips Rt Y-Cross')!
    expect(adv.tags).toContain('varsity')
    expect(adv.tags).not.toContain('middle school')
    // single-level programs get no level tag
    expect(buildRecommended(recommendedFor(team(['middle'])), [], ['middle'])[0].tags).not.toContain('middle school')
  })

  it('numbers new plays after the ones in use and never repeats a number', () => {
    const plays = buildRecommended(recommendedFor(team(['middle'])), [{ callNumber: 1 }, { callNumber: 3 }], ['middle'], 5)
    expect(plays.map((p) => p.callNumber)).toEqual([2, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14])
    expect(new Set(plays.map((p) => p.id)).size).toBe(plays.length)
    expect(plays[0].libraryId).toBe('off:gun-trips-rt:Inside Zone:R')
  })

  it('never doubles a play the coach already has, even renamed or hand-drawn', () => {
    const t = team(['middle'])
    const book = buildRecommended(recommendedFor(t), [], t.levels)
    expect(missingRecommended(t, book)).toEqual([])
    // the coach renamed one and changed its routes: still counts (same library id)
    const edited = book.map((p, i) => (i === 3 ? { ...p, name: 'Rocket 3', players: [] } : p))
    expect(missingRecommended(t, edited)).toEqual([])
    // deleted one: only that one is offered again
    expect(missingRecommended(t, book.slice(1)).map((r) => r.name)).toEqual([book[0].name])
    // the earlier hand-drawn starter plays cover their concept
    const legacy = starterPlays('spread', '43') as Play[]
    expect(alreadyHas(legacy, recommendedFor(t)[0])).toBe(true)
  })

  it('offers only the sides the coach can edit', () => {
    const miss = missingRecommended(team(['middle']), [], ['D'])
    expect(miss.length).toBe(4)
    expect(miss.every((r) => r.side === 'D')).toBe(true)
  })

  it('makes time-ordered ids in the uuid shape', () => {
    const ids = orderedIds(30, 1_700_000_000_000)
    expect([...ids].sort()).toEqual(ids)
    for (const id of ids) expect(id).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-7[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/)
  })
})

describe('library fit by level', () => {
  it('a middle school program reaches the basic tier only; a varsity one everything', () => {
    expect(programTier(['middle'])).toBe('basic')
    expect(programTier(['freshman'])).toBe('jv')
    expect(programTier(['middle', 'varsity'])).toBe('varsity')
    expect(programTier([])).toBe('varsity')
  })

  it('tiers every library play, and the starter book always fits its own level', () => {
    for (const e of OFFENSE_CATALOG) expect(['basic', 'jv', 'varsity']).toContain(libraryTier(e.id))
    for (const levels of [['middle'], ['freshman'], ['jv'], ['varsity']] as Level[][]) {
      for (const o of SCHEMES.offense) for (const d of SCHEMES.defense) {
        for (const r of recommendedFor(team(levels, o.id, d.id))) expect(fitsProgram(r.libraryId, levels), `${levels} ${r.name}`).toBe(true)
      }
    }
  })

  it('keeps reads, progressions and exotic coverages out of what fits middle school', () => {
    const ms = (id: string) => fitsProgram(id, ['middle'])
    const fit = OFFENSE_CATALOG.filter((e) => ms(e.id)).map((e) => e.concept)
    expect(fit).toContain('Inside Zone')
    expect(fit).toContain('Quick')
    for (const c of ['Zone Read', 'Speed Option', 'Mesh', 'Y-Cross', 'Dagger', 'Duo']) expect(fit).not.toContain(c)
    const calls = distinctCalls().filter((c) => ms(c.id))
    expect(calls.length).toBeGreaterThan(20)
    expect(calls.length).toBeLessThan(distinctCalls().length / 4)
    expect(calls.every((c) => ['c3s', 'c1r'].includes(c.call.coverage))).toBe(true)
    expect(calls.some((c) => c.call.pressure === 'fire' || c.call.pressure === 'corner')).toBe(false)
    // a varsity program fits everything
    expect(distinctCalls().every((c) => fitsProgram(c.id, ['varsity']))).toBe(true)
  })

  it('library copies carry tags a coach can use, not bookkeeping', () => {
    const run = libraryPlay(OFFENSE_CATALOG.find((e) => e.type === 'run')!.id)!
    expect(run.tags).toEqual(['run'])
    const calls = distinctCalls()
    expect(libraryPlay(calls.find((c) => c.call.pressure === 'none')!.id)!.tags).toEqual([])
    expect(libraryPlay(calls.find((c) => c.call.pressure === 'mike')!.id)!.tags).toEqual(['blitz'])
    // older books still have the "library" tag: it never shows as a filter
    const play = (tags: string[]) => ({ tags }) as Play
    expect(allTags([play(['library', 'run']), play(['pass'])])).toEqual(['pass', 'run'])
    expect(shownTags(['library', 'red zone'])).toEqual(['red zone'])
  })
})
