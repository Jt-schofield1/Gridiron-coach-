import { describe, expect, it } from 'vitest'
import { buildTeamTheme } from './teamTheme'

// Real high-school style combos, including the hard ones (yellow/white, white/silver, neon).
const combos: string[][] = [
  ['#FFD700', '#FFFFFF'],
  ['#FFFFFF', '#C0C0C0', '#000000'],
  ['#7A0019', '#FFCC33'],
  ['#00FF00', '#FF00FF', '#00FFFF'],
  ['#002244', '#C60C30', '#B0B7BC'],
  ['#4B2E83', '#B7A57A'],
  ['#FF6600'],
  ['#808080', '#777777'],
  [],
]

// Plus 300 random triples.
let seed = 42
const rnd = () => ((seed = (seed * 16807) % 2147483647) / 2147483647)
const hex = () => '#' + Math.floor(rnd() * 0xffffff).toString(16).padStart(6, '0')
for (let i = 0; i < 300; i++) combos.push([hex(), hex(), hex()])

describe('buildTeamTheme keeps every text pair readable (WCAG AA)', () => {
  for (const mode of ['light', 'dark'] as const) {
    it(`${mode}: ${combos.length} color combos all pass`, () => {
      const failures: string[] = []
      for (const c of combos) {
        for (const chk of buildTeamTheme(c, mode).checks) {
          if (chk.ratio < chk.min) failures.push(`${c.join(',')} ${chk.pair} ${chk.ratio.toFixed(2)}`)
        }
      }
      expect(failures).toEqual([])
    })
  }

  it('prefers a chromatic color as primary over white', () => {
    const t = buildTeamTheme(['#FFFFFF', '#7A0019'])
    expect(t.vars['--raw-1'].toLowerCase()).toBe('#7a0019')
  })
})
