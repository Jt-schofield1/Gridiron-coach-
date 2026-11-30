import { describe, expect, it } from 'vitest'
import { LETTER, PT, WRISTBAND_PRESETS, assignCallNumbers, fitCallText, fitFontSize, fitRect, gridCells, paginate, wristbandSheet } from './layout'

describe('export layout math', () => {
  it('lays out a grid that exactly fills the area', () => {
    const cells = gridCells({ x: 10, y: 20, w: 300, h: 200 }, 3, 2, 10)
    expect(cells).toHaveLength(6)
    expect(cells[0]).toEqual({ x: 10, y: 20, w: (300 - 20) / 3, h: 95 })
    const last = cells[5]
    expect(last.x + last.w).toBeCloseTo(310)
    expect(last.y + last.h).toBeCloseTo(220)
  })

  it('paginates', () => {
    expect(paginate([1, 2, 3, 4, 5], 2)).toEqual([[1, 2], [3, 4], [5]])
    expect(paginate([], 4)).toEqual([[]])
  })

  it('fits a rect by aspect and centers it', () => {
    const r = fitRect({ x: 0, y: 0, w: 200, h: 100 }, 1)
    expect(r).toEqual({ x: 50, y: 0, w: 100, h: 100 })
  })

  it('numbers calls: keeps set numbers, fills gaps, resolves duplicates', () => {
    const out = assignCallNumbers([{ callNumber: 3 }, {}, { callNumber: 1 }, { callNumber: 3 }, {}])
    expect(out.map((o) => o.n)).toEqual([1, 2, 3, 4, 5])
    expect(out.find((o) => o.n === 3)!.play).toEqual({ callNumber: 3 })
  })

  it('tiles 3x5 wristband cards with copies onto letter pages', () => {
    const size = WRISTBAND_PRESETS.find((s) => s.id === '3x5')!
    const sheet = wristbandSheet(size, 2, 3)
    expect(sheet.cols).toBe(1)
    expect(sheet.rows).toBe(3)
    expect(sheet.pages).toHaveLength(2)
    expect(sheet.pages[0].map((c) => c.card)).toEqual([0, 0, 0])
    expect(sheet.pages[1].map((c) => c.copy)).toEqual([0, 1, 2])
    for (const c of sheet.pages.flat()) {
      expect(c.w).toBe(5 * PT)
      expect(c.h).toBe(3 * PT)
      expect(c.x).toBeGreaterThanOrEqual(0.5 * PT - 1e-6)
      expect(c.y + c.h).toBeLessThanOrEqual(LETTER.h - 0.5 * PT + 1e-6)
    }
    // centered horizontally
    expect(sheet.pages[0][0].x).toBeCloseTo((LETTER.w - 5 * PT) / 2)
  })

  it('fits 4x6 cards and the cell grid sizes', () => {
    const size = WRISTBAND_PRESETS.find((s) => s.id === '4x6')!
    expect(size.cols * size.rows).toBe(24)
    const sheet = wristbandSheet(size, 1, 4)
    expect(sheet.perPage).toBe(2)
    expect(sheet.pages).toHaveLength(2)
  })

  it('shrinks text to fit and splits long calls onto two lines', () => {
    const measure = (t: string, s: number) => t.length * s * 0.55
    expect(fitFontSize('SHORT', 100, 20, measure, 14)).toBe(14)
    const s = fitFontSize('A VERY LONG CALL NAME HERE', 60, 20, measure, 14, 4)
    expect(measure('A VERY LONG CALL NAME HERE', s)).toBeLessThanOrEqual(60)
    const two = fitCallText('Gun Trips Rt Inside Zone', 70, 30, measure, 14, 5)
    expect(two.lines).toHaveLength(2)
    for (const ln of two.lines) expect(measure(ln, two.size)).toBeLessThanOrEqual(70 + 1e-9)
    expect(fitCallText('Mesh', 70, 30, measure).lines).toEqual(['Mesh'])
  })
})
