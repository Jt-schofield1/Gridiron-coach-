import { describe, expect, it } from 'vitest'
import type { PlayTags } from '../model'
import { noiseSeason, opponentSeason } from './fixture'
import {
  binomTail, conditionPhrase, confirmedPlays, ddKey, featuresOf, fieldSide, findTells, lookFor, playName, scout, split, strengthTo, wilsonLower, yardsToGo,
  type ScoutPlay,
} from './patterns'
import { backSide, fieldZone } from './vocab'

const P = (id: string, t: PlayTags): ScoutPlay => ({ id, tags: t })
const run = (extra: PlayTags = {}): PlayTags => ({ down: 1, distance: 10, playType: 'run', ...extra })

describe('statistics', () => {
  it('Wilson lower bound: tiny perfect samples rank below bigger strong ones', () => {
    expect(wilsonLower(3, 3)).toBeCloseTo(0.438, 2)
    expect(wilsonLower(9, 10)).toBeCloseTo(0.596, 2)
    expect(wilsonLower(18, 20)).toBeCloseTo(0.699, 2)
    expect(wilsonLower(3, 3)).toBeLessThan(wilsonLower(9, 10))
    expect(wilsonLower(9, 10)).toBeLessThan(wilsonLower(18, 20))
    expect(wilsonLower(5, 5)).toBeLessThan(wilsonLower(12, 13))
    expect(wilsonLower(0, 0)).toBe(0)
    expect(wilsonLower(0, 10)).toBe(0)
  })
  it('binomial tail', () => {
    expect(binomTail(10, 10, 0.5)).toBeCloseTo(1 / 1024, 6)
    expect(binomTail(9, 10, 0.5)).toBeCloseTo(11 / 1024, 6)
    expect(binomTail(0, 10, 0.3)).toBe(1)
    expect(binomTail(3, 3, 0)).toBe(0)
  })
})

describe('derived tags', () => {
  it('field zones from the yard line', () => {
    expect([5, 10, 11, 39, 40, 60, 61, 79, 80, 94, 95, 99].map(fieldZone)).toEqual(
      ['backed-up', 'backed-up', 'own', 'own', 'midfield', 'midfield', 'plus', 'plus', 'red', 'red', 'goal', 'goal'])
    expect(fieldZone(undefined)).toBeUndefined()
  })
  it('goal to go uses the field position', () => {
    expect(yardsToGo({ distance: 0, yardLine: 97 })).toBe(3)
    expect(yardsToGo({ distance: 0, yardLine: 92 })).toBe(8)
    expect(ddKey({ down: 1, distance: 0, yardLine: 97 })).toBe('1st & short')
    expect(ddKey({ down: 3, distance: 7 })).toBe('3rd & long')
  })
  it('field side, strength to the field or boundary, back side', () => {
    expect(fieldSide('L')).toBe('R')
    expect(fieldSide('M')).toBeNull()
    expect(strengthTo({ hash: 'L', strength: 'R' })).toBe('field')
    expect(strengthTo({ hash: 'L', strength: 'L' })).toBe('boundary')
    expect(strengthTo({ hash: 'M', strength: 'L' })).toBeNull()
    expect(backSide('offset-l')).toBe('L')
    expect(backSide('gun-r')).toBe('R')
    expect(backSide('pistol')).toBeNull()
  })
  it('only confirmed scrimmage plays count', () => {
    const plays = [P('a', run()), P('b', { down: 1, distance: 10 }), P('c', { down: 4, distance: 5, playType: 'kick' }), P('d', { playType: 'pass' })]
    expect(confirmedPlays(plays).map((p) => p.id)).toEqual(['a'])
  })
  it('features and phrases read like a coach talks', () => {
    const f = featuresOf({ down: 3, distance: 2, personnel: '12', formation: 'Ace Wing', motion: 'jet', motionTo: 'L', hash: 'L', strength: 'R', yardLine: 85, playType: 'run' })
    expect(f.map((x) => x.key)).toEqual(['personnel', 'formation', 'motion', 'motionKind', 'strengthTo', 'dd', 'down', 'zone', 'hash'])
    expect(conditionPhrase([{ key: 'dd', value: '3rd & short' }, { key: 'personnel', value: '12' }])).toBe('12 personnel on 3rd & short')
    expect(conditionPhrase([{ key: 'motionKind', value: 'jet' }, { key: 'formation', value: 'Gun Trips Rt' }])).toBe('From Gun Trips Rt with jet motion')
    expect(conditionPhrase([{ key: 'zone', value: 'red' }])).toBe('In the red zone')
    expect(playName({ formation: 'I Right', concept: 'power' })).toBe('I Right Power')
    expect(playName({ formation: 'I Right', playType: 'run' })).toBe('I Right run')
  })
  it('splits count rpo as neither run nor pass', () => {
    const s = split([P('a', run()), P('b', run({ playType: 'rpo' })), P('c', run({ playType: 'screen' })), P('d', run({ playType: 'pass', gain: 8 }))])
    expect(s).toMatchObject({ n: 4, run: 1, rpo: 1, runPct: 0.25, passPct: 0.5, avgGain: 8, early: true })
  })
})

describe('edge cases', () => {
  it('zero plays', () => {
    const r = scout([])
    expect(r.total).toBe(0)
    expect(r.tells).toEqual([])
    expect(r.lookFor).toEqual([])
    expect(r.byDownDistance).toEqual([])
    expect(r.hashColumns.every((h) => h.n === 0)).toBe(true)
  })
  it('all untagged', () => {
    const r = scout(Array.from({ length: 30 }, (_, i) => P(`u${i}`, { formation: 'Gun Doubles', hash: 'L' })))
    expect(r.total).toBe(0)
    expect(r.tells).toEqual([])
  })
  it('suggestions never count: untagged plays with suggestions are ignored', () => {
    const plays = Array.from({ length: 12 }, (_, i) => ({ id: `s${i}`, tags: {}, suggestion: { playType: { type: 'run', confidence: 0.9 }, warnings: [] } }))
    expect(scout(plays).total).toBe(0)
  })
  it('a perfect 3 of 3 never surfaces; a 4 of 4 is an early read ranked below a 12 of 13', () => {
    const plays: ScoutPlay[] = [
      ...Array.from({ length: 13 }, (_, i) => P(`j${i}`, run({ motion: 'jet', motionTo: 'L', direction: i === 0 ? 'R' : 'L', formation: 'Trips' }))),
      ...Array.from({ length: 3 }, (_, i) => P(`o${i}`, run({ backfield: 'offset-r', direction: 'R', formation: 'I' }))),
      ...Array.from({ length: 4 }, (_, i) => P(`w${i}`, run({ formation: 'Wildcat', concept: 'trap' }))),
      ...Array.from({ length: 20 }, (_, i) => P(`f${i}`, { down: 2, distance: 6, playType: i % 2 ? 'run' : 'pass', concept: i % 2 ? 'inside-zone' : 'quick', direction: i % 4 < 2 ? 'L' : 'R', formation: 'Doubles' })),
    ]
    const t = findTells(plays, { permutations: 0 })
    const jet = t.find((x) => x.outcome === 'dir:motion:to')!
    expect(jet).toMatchObject({ n: 13, k: 12, early: false, baseline: 0.5 })
    // 3 of 3 to the back's side: the Wilson bound (0.44) doesn't clear a coin flip.
    expect(t.find((x) => x.outcome === 'dir:back:to')).toBeUndefined()
    const wild = t.find((x) => x.outcome === 'concept:trap' && x.condition[0]?.value === 'Wildcat')!
    expect(wild).toMatchObject({ n: 4, k: 4, early: true })
    expect(t.indexOf(jet)).toBeLessThan(t.indexOf(wild))
  })
})

describe('planted opponent season', () => {
  const season = opponentSeason()
  const r = scout(season)
  const find = (re: RegExp) => r.tells.find((t) => re.test(t.text))

  it('fixture is a realistic size', () => {
    expect(season.length).toBeGreaterThanOrEqual(60)
    expect(season.length).toBeLessThanOrEqual(80)
    expect(r.total).toBe(season.length)
  })

  it('finds the jet motion tell: runs go to the motion side', () => {
    const t = find(/runs went to the motion side/)!
    expect(t).toBeDefined()
    expect(t.k / t.n).toBeGreaterThanOrEqual(0.85)
    expect(t.n).toBeGreaterThanOrEqual(13)
    expect(t.early).toBe(false)
    expect(t.playIds).toHaveLength(t.k)
    // every supporting play really is a run toward the motion
    for (const id of t.playIds) {
      const p = season.find((s) => s.id === id)!.tags
      expect(p.playType).toBe('run')
      expect(p.direction).toBe(p.motionTo)
    }
  })

  it("finds the offset I tell: runs go to the back's side", () => {
    const t = find(/From offset I: 12 of 13 runs went to the back's side/)
    expect(t).toBeDefined()
    expect(t!.look).toMatch(/^Watch the back's alignment/)
  })

  it('finds 3rd & short power and red zone power', () => {
    expect(find(/^On 3rd & short: \d+ of \d+ were power/)).toBeDefined()
    expect(find(/^In the red zone: 6 of 8 were power/)).toBeDefined()
  })

  it('finds the 2nd & long pass lean', () => {
    expect(r.tells.some((t) => t.outcome === 'pass' && t.condition.some((f) => f.value === '2nd & long'))).toBe(true)
  })

  it('every tell carries n, rate, baseline and its plays', () => {
    for (const t of r.tells) {
      expect(t.n).toBeGreaterThanOrEqual(3)
      expect(t.rate).toBeCloseTo(t.k / t.n, 2)
      expect(t.baseline).toBeGreaterThan(0)
      expect(t.lower).toBeGreaterThan(t.baseline)
      expect(t.playIds.length).toBe(t.k)
      expect(t.samplePlayIds.length).toBe(t.n)
    }
  })

  it('what to look for is ranked, varied and in coaching language', () => {
    expect(r.lookFor.length).toBeGreaterThanOrEqual(5)
    expect(r.lookFor.length).toBeLessThanOrEqual(8)
    const looks = r.lookFor.map((t) => t.look)
    expect(looks.some((l) => /^Watch the motion: \d+ of \d+ runs to the motion side/.test(l))).toBe(true)
    expect(looks.some((l) => /^Watch the back's alignment: offset I, either side = 12 of 13 runs to the back's side/.test(l))).toBe(true)
    expect(new Set(looks).size).toBe(looks.length)
    // solid reads come before early reads
    const firstEarly = r.lookFor.findIndex((t) => t.early)
    if (firstEarly >= 0) expect(r.lookFor.slice(firstEarly).every((t) => t.early)).toBe(true)
  })

  it('situational tables and favourites', () => {
    const order = ['1st & short', '1st & medium', '1st & long', '2nd & short', '2nd & medium', '2nd & long', '3rd & short', '3rd & medium', '3rd & long', '4th & short', '4th & medium', '4th & long']
    const keys = r.byDownDistance.map((d) => d.key)
    expect(keys).toEqual(order.filter((k) => keys.includes(k)))
    const thirdShort = r.situations.find((s) => s.key === '3rd & short')!
    expect(thirdShort.favorites[0].name).toBe('Ace Wing Power')
    const red = r.situations.find((s) => s.key === 'zone:red')!
    expect(red.favorites[0]).toMatchObject({ name: 'Gun Doubles Power', n: 6 })
    expect(r.byZone.find((z) => z.key === 'red')!.split.n).toBe(8)
  })

  it('formation strength by hash: Trips sets to the field', () => {
    const trips = r.formations.find((f) => f.formation === 'Gun Trips Rt')!
    expect(trips.strength).toEqual({ field: 10, boundary: 1 })
    expect(trips.personnel).toBe('11')
    const left = r.hashColumns.find((h) => h.hash === 'L')!
    expect(left.formations.find((f) => f.name === 'Gun Trips Rt')?.toField).toBe(10)
  })

  it('reports how much of each detail is tagged', () => {
    expect(r.coverage.personnel).toBe(season.length)
    expect(r.coverage.concept).toBe(season.length)
  })
})

describe('noise', () => {
  it('a season with nothing planted surfaces almost nothing', () => {
    let seasonsWithSolid = 0
    let solid = 0
    for (let s = 1; s <= 30; s++) {
      const t = scout(noiseSeason(s)).tells.filter((x) => !x.early)
      solid += t.length
      if (t.length) seasonsWithSolid++
    }
    // The noise bar is set at the 90th percentile of shuffled data per family, so
    // a few false alarms in 30 seasons are expected; dozens would mean it's broken.
    expect(seasonsWithSolid).toBeLessThanOrEqual(8)
    expect(solid).toBeLessThanOrEqual(10)
    // 30 full scouts with 60 shuffles each: ~2 s alone, over vitest's 5 s default on a busy CI runner.
  }, 30_000)

  it('without the noise bar the same data would shout fake tells', () => {
    const raw = findTells(noiseSeason(1), { permutations: 0 }).length
    const gated = findTells(noiseSeason(1)).length
    expect(raw).toBeGreaterThanOrEqual(8)
    expect(gated).toBeLessThanOrEqual(2)
  })

  it('small-n coincidences never outrank the planted tells', () => {
    // Add a 3-play coincidence to the real season.
    const season = opponentSeason()
    const extra = Array.from({ length: 3 }, (_, i) => P(`x${i}`, { down: 4, distance: 9, playType: 'run', concept: 'trap', formation: 'Wildcat', hash: 'M' }))
    const r = scout([...season, ...extra])
    const wild = r.tells.find((t) => t.condition.some((f) => f.value === 'Wildcat'))
    if (wild) {
      expect(wild.early).toBe(true)
      expect(r.tells.indexOf(wild)).toBeGreaterThan(r.tells.findIndex((t) => /motion side/.test(t.text)))
    }
    expect(r.lookFor[0].early).toBe(false)
  })

  it('lookFor caps repeats of the same cue', () => {
    const tells = scout(opponentSeason()).tells
    const cues = lookFor(tells, 20).map((t) => t.look.split(':')[0])
    for (const c of new Set(cues)) expect(cues.filter((x) => x === c).length).toBeLessThanOrEqual(2)
  })
})
