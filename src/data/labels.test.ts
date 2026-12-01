import { describe, expect, it } from 'vitest'
import { nameList, teamName } from './labels'

describe('nameList', () => {
  it('joins up to three names with "and"', () => {
    expect(nameList([])).toBe('')
    expect(nameList(['A'])).toBe('A')
    expect(nameList(['A', 'B'])).toBe('A and B')
    expect(nameList(['A', 'B', 'C'])).toBe('A, B and C')
  })
  it('summarises past three', () => {
    expect(nameList(['A', 'B', 'C', 'D'])).toBe('A, B, C and 1 more')
    expect(nameList(['A', 'B', 'C', 'D', 'E', 'F'])).toBe('A, B, C and 3 more')
  })
})

describe('teamName', () => {
  it('reads like the program is named aloud', () => {
    expect(teamName({ school: 'Riverside High School', mascot: 'Hawks' })).toBe('Riverside Hawks')
    expect(teamName({ school: 'Lincoln Middle School', mascot: 'Eagles' })).toBe('Lincoln Eagles')
    expect(teamName({ school: 'Central High', mascot: 'Tigers' })).toBe('Central Tigers')
    expect(teamName({ school: 'St. Xavier', mascot: 'Bombers' })).toBe('St. Xavier Bombers')
    expect(teamName({ school: 'Riverside High School', mascot: '' })).toBe('Riverside High School')
  })
})
