import { describe, expect, it } from 'vitest'
import { parseRoster } from './parseRoster'

describe('parseRoster', () => {
  it('reads a Google Sheets paste with headers', () => {
    const r = parseRoster('#\tFirst\tLast\tPos\tGrade\n7\tMarcus\tHill\tQB/S\t11\n55\tDre\tJones\tOL\tSr')
    expect(r).toHaveLength(2)
    expect(r[0]).toMatchObject({ number: 7, first: 'Marcus', last: 'Hill', positions: ['QB', 'S'], grade: 11 })
    expect(r[1]).toMatchObject({ number: 55, grade: 12, positions: ['OL'] })
  })
  it('reads a CSV with full name column and "Last, First"', () => {
    const r = parseRoster('Number,Name,Position\n12,"Smith, Tyler",WR')
    expect(r[0]).toMatchObject({ number: 12, first: 'Tyler', last: 'Smith', positions: ['WR'] })
  })
  it('guesses columns without a header', () => {
    const r = parseRoster('22 Jaylen Brooks RB 8\n3, Ava Chen, K, 7')
    expect(r[0]).toMatchObject({ number: 22, first: 'Jaylen', last: 'Brooks', positions: ['RB'], grade: 8, level: 'middle' })
    expect(r[1]).toMatchObject({ number: 3, first: 'Ava', last: 'Chen', positions: ['K'], grade: 7 })
  })
})
