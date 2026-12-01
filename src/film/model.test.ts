import { describe, expect, it } from 'vitest'
import { downDistance, fieldPosLabel, filmTitle, gainLabel, hashFromBall, isTagged, nextSituation, yardLineFromBall } from './model'
import { arrowHead, ellipseOf, smoothPath, thin } from './telestrate'

describe('labels', () => {
  it('formats down & distance, field position and gain', () => {
    expect(downDistance({ down: 3, distance: 8 })).toBe('3rd & 8')
    expect(downDistance({ down: 1, distance: 0 })).toBe('1st & goal')
    expect(downDistance({ down: 2 })).toBe('2nd')
    expect(downDistance({})).toBeNull()
    expect(fieldPosLabel(34)).toBe('Own 34')
    expect(fieldPosLabel(50)).toBe('Midfield')
    expect(fieldPosLabel(60)).toBe('Opp 40')
    expect(gainLabel(7)).toBe('+7')
    expect(gainLabel(-2)).toBe('-2')
    expect(filmTitle({ opponent: 'Hawks', type: 'game', date: '2026-10-02' })).toBe('vs Hawks')
    expect(filmTitle({ opponent: 'Team period', type: 'practice', date: '2026-10-02' })).toBe('Team period')
  })
  it('needs down, distance and play type to count as tagged', () => {
    expect(isTagged({ down: 1, distance: 10, playType: 'run' })).toBe(true)
    expect(isTagged({ down: 1, distance: 10 })).toBe(false)
  })
})

describe('next situation', () => {
  it('moves the chains', () => {
    expect(nextSituation({ down: 1, distance: 10, gain: 4, yardLine: 30 })).toEqual({ down: 2, distance: 6, yardLine: 34 })
    expect(nextSituation({ down: 3, distance: 2, gain: 5, yardLine: 40 })).toEqual({ down: 1, distance: 10, yardLine: 45 })
    expect(nextSituation({ down: 2, distance: 10, result: 'incomplete' })).toEqual({ down: 3, distance: 10, yardLine: undefined })
    expect(nextSituation({ down: 1, distance: 10, gain: 12, yardLine: 85 })).toEqual({ down: 1, distance: 0, yardLine: 97 })
  })
  it('stops when the drive ends or info is missing', () => {
    expect(nextSituation({ down: 4, distance: 3, gain: 1 })).toBeNull()
    expect(nextSituation({ down: 1, distance: 10, gain: 30, result: 'touchdown' })).toBeNull()
    expect(nextSituation({ down: 1, distance: 10 })).toBeNull()
  })
})

describe('ball spot to tags', () => {
  it('reads hash from the offense’s view', () => {
    expect(hashFromBall(8.9, 1, 8.889)).toBe('R')
    expect(hashFromBall(8.9, -1, 8.889)).toBe('L')
    expect(hashFromBall(1, 1, 8.889)).toBe('M')
  })
  it('reads yards from the offense’s own goal line', () => {
    expect(yardLineFromBall(34, 1)).toBe(34)
    expect(yardLineFromBall(34, -1)).toBe(66)
  })
})

describe('telestrator geometry', () => {
  it('thins jittery pen input but keeps both ends', () => {
    const pts = Array.from({ length: 50 }, (_, i) => ({ x: i * 0.5, y: 0 }))
    const t = thin(pts, 5)
    expect(t[0]).toEqual(pts[0])
    expect(t[t.length - 1]).toEqual(pts[49])
    expect(t.length).toBeLessThan(10)
  })
  it('builds paths, arrow heads and ellipses', () => {
    expect(smoothPath([{ x: 0, y: 0 }, { x: 10, y: 0 }])).toBe('M0 0L10 0')
    expect(smoothPath([{ x: 0, y: 0 }, { x: 10, y: 0 }, { x: 20, y: 10 }])).toMatch(/^M0 0Q10 0 15 5L20 10$/)
    const [l, r] = arrowHead({ x: 0, y: 0 }, { x: 100, y: 0 }, 10)
    expect(l.x).toBeLessThan(100)
    expect(l.y).toBeCloseTo(-r.y)
    expect(ellipseOf({ x: 0, y: 0 }, { x: 10, y: 20 })).toEqual({ cx: 5, cy: 10, rx: 5, ry: 10 })
  })
})
