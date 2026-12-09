import { beforeEach, describe, expect, it } from 'vitest'
import { defaultLevel, levelFor, nearestLevel, rememberLevel, rosterExample, sampleGrades } from './level'
import type { Level } from './types'
import { levelForGrade } from '../roster/parseRoster'

const store = new Map<string, string>()
beforeEach(() => {
  store.clear()
  globalThis.localStorage = { getItem: (k: string) => store.get(k) ?? null, setItem: (k: string, v: string) => void store.set(k, v) } as Storage
})

describe('levels', () => {
  it('a middle-school-only program never defaults to varsity', () => {
    expect(defaultLevel(['middle'])).toBe('middle')
    rememberLevel('varsity')
    expect(defaultLevel(['middle'])).toBe('middle')
  })
  it('remembers the level last viewed when the program runs it', () => {
    expect(defaultLevel(['middle', 'varsity'])).toBe('varsity')
    rememberLevel('middle')
    expect(defaultLevel(['middle', 'varsity'])).toBe('middle')
  })
  it('moves players to the closest remaining level, preferring the next one up', () => {
    expect(nearestLevel('varsity', ['middle', 'jv'])).toBe('jv')
    expect(nearestLevel('freshman', ['middle', 'jv'])).toBe('jv')
    expect(nearestLevel('jv', ['middle'])).toBe('middle')
  })
  it('a grade only picks the level when the program runs it', () => {
    expect(levelFor({ grade: 11, level: levelForGrade(11) }, ['middle'], 'middle')).toBe('middle')
    expect(levelFor({ grade: 8, level: levelForGrade(8) }, ['middle', 'varsity'], 'varsity')).toBe('middle')
    expect(levelFor({ level: levelForGrade(undefined) }, ['middle', 'varsity'], 'middle')).toBe('middle')
  })
  it('sample roster grades match the levels picked', () => {
    expect(sampleGrades(['middle'])).toEqual([7, 8])
    expect(sampleGrades(['middle', 'varsity'])).toEqual([7, 8, 11, 12])
    expect(sampleGrades([]).every((g) => g >= 11)).toBe(true)
    for (const g of sampleGrades(['middle'])) expect(levelForGrade(g)).toBe('middle')
  })
})

describe('roster paste example', () => {
  it('shows grades from the program’s own levels', () => {
    const grades = (levels: Level[]) => rosterExample(levels).split('\n').slice(1).map((r) => Number(r.split('\t').at(-1)))
    expect(grades(['middle']).every((g) => g === 7 || g === 8)).toBe(true)
    expect(grades(['varsity']).every((g) => g >= 11)).toBe(true)
    expect(rosterExample(['middle']).split('\n')[0]).toBe('#\tFirst\tLast\tPos\tGrade')
  })
})
