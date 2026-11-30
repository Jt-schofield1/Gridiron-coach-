import { describe, expect, it } from 'vitest'
import {
  GRID, HALF_W, LINE_SPACING, ON_LINE, arrowHead, catmullRom, clampToField, cubicAt, endAngle, fitAspect, mirrorName, mirrorPlay,
  movePlayer, pathD, playBounds, pointAtLength, polylineDistance, polylineLength, samplePath, simplify, snapPoint, snapPosition, tBar, zigzag,
} from './geometry'
import { FIELD, type Play, type PlayPlayer } from './model'
import { OFFENSE_FORMATIONS } from './formations'

const pl = (id: string, team: 'O' | 'D', x: number, y: number): PlayPlayer => ({ id, pos: id, team, at: { x, y }, actions: [] })

describe('snapPoint', () => {
  it('snaps to the half-yard grid', () => {
    expect(snapPoint({ x: 3.26, y: 7.74 })).toEqual({ x: 3.5, y: 7.5 })
    expect(snapPoint({ x: -0.2, y: 0.1 })).toEqual({ x: 0, y: 0 })
    expect(GRID).toBe(0.5)
  })
  it('keeps points inside the sidelines', () => {
    expect(snapPoint({ x: 40, y: 0 }).x).toBeLessThanOrEqual(HALF_W)
    expect(clampToField({ x: -99, y: 99 }).x).toBeCloseTo(-HALF_W + 0.5)
  })
})

describe('snapPosition', () => {
  const ol = [pl('LT', 'O', -4.4, -0.6), pl('LG', 'O', -2.2, -0.6), pl('C', 'O', 0, -0.5), pl('RG', 'O', 2.2, -0.6), pl('RT', 'O', 4.4, -0.6)]

  it('snaps an offensive player onto the line of scrimmage depth', () => {
    const r = snapPosition({ x: 12.1, y: -0.85 }, 'O', ol)
    expect(r.at.y).toBe(ON_LINE.O)
    expect(r.guides.some((g) => g.axis === 'y' && g.kind === 'los')).toBe(true)
  })

  it('snaps a tight end to a standard split off the tackle', () => {
    const r = snapPosition({ x: 6.45, y: -0.7 }, 'O', ol)
    expect(r.at.x).toBeCloseTo(4.4 + LINE_SPACING)
    expect(r.guides.find((g) => g.axis === 'x')?.kind).toBe('split')
  })

  it('snaps to the hash and the numbers', () => {
    expect(snapPosition({ x: FIELD.hash + 0.2, y: -5 }, 'O', []).at.x).toBeCloseTo(FIELD.hash)
    const nums = HALF_W - 9
    expect(snapPosition({ x: -nums - 0.25, y: -1 }, 'O', []).guides.some((g) => g.kind === 'numbers')).toBe(true)
  })

  it('falls back to the grid away from landmarks', () => {
    const r = snapPosition({ x: 13.8, y: -7.3 }, 'O', [])
    expect(r.at).toEqual({ x: 14, y: -7.5 })
    expect(r.guides).toEqual([])
  })

  it('keeps the offense behind the ball and the defense off the ball', () => {
    expect(snapPosition({ x: 3, y: 4 }, 'O', []).at.y).toBeLessThanOrEqual(-0.5)
    expect(snapPosition({ x: 3, y: -4 }, 'D', []).at.y).toBeGreaterThanOrEqual(0.5)
  })

  it('aligns with teammates (stacks) but ignores opponents', () => {
    const r = snapPosition({ x: 14.8, y: -4.2 }, 'O', [pl('Z', 'O', 15, -1), pl('CB', 'D', 14.7, 6)])
    expect(r.at.x).toBe(15)
  })
})

describe('mirroring', () => {
  it('swaps left/right words', () => {
    expect(mirrorName('Gun Trips Rt Jet')).toBe('Gun Trips Lt Jet')
    expect(mirrorName('I Left Power Right')).toBe('I Right Power Left')
    expect(mirrorName('Cover 3')).toBe('Cover 3')
  })

  it('flips every position and path, and is its own inverse', () => {
    const play: Play = {
      id: 'p', name: 'Gun Trips Rt Slant', side: 'O', formation: 'Gun Trips Rt', tags: [], createdAt: 0, updatedAt: 0,
      players: OFFENSE_FORMATIONS['Gun Trips Rt']().map((p) => ({ ...p, actions: [{ kind: 'route', path: [{ x: Math.round((p.at.x + 2) * 10) / 10, y: 5 }] }] })),
    }
    const m = mirrorPlay(play)
    expect(m.formation).toBe('Gun Trips Lt')
    const z = m.players.find((p) => p.id === 'Z')!
    expect(z.at.x).toBe(-20)
    expect(z.actions[0].path[0]).toEqual({ x: -22, y: 5 })
    expect(m.players.find((p) => p.id === 'C')!.at.x).toBe(0)
    expect(Object.is(m.players.find((p) => p.id === 'C')!.at.x, -0)).toBe(false)
    expect(mirrorPlay(m)).toEqual(play)
    expect(play.players.find((p) => p.id === 'Z')!.at.x).toBe(20) // original untouched
  })
})

describe('movePlayer', () => {
  it('carries the drawn route with the player', () => {
    const p = { ...pl('X', 'O', -18, -1), actions: [{ kind: 'route' as const, path: [{ x: -18, y: 10 }, { x: -14, y: 14 }] }] }
    const m = movePlayer(p, { x: -16, y: -1 })
    expect(m.actions[0].path).toEqual([{ x: -16, y: 10 }, { x: -12, y: 14 }])
  })
  it('does not move a man-coverage pointer', () => {
    const p = { ...pl('CB', 'D', 10, 6), actions: [{ kind: 'man' as const, path: [{ x: 12, y: -1 }], target: 'Z' }] }
    expect(movePlayer(p, { x: 11, y: 6 }).actions[0].path).toEqual([{ x: 12, y: -1 }])
  })
})

describe('path math', () => {
  const sq = [{ x: 0, y: 0 }, { x: 0, y: 3 }, { x: 4, y: 3 }]

  it('measures polylines and walks them', () => {
    expect(polylineLength(sq)).toBe(7)
    const mid = pointAtLength(sq, 5)
    expect(mid.p).toEqual({ x: 2, y: 3 })
    expect(mid.angle).toBeCloseTo(0)
    expect(pointAtLength(sq, 1).angle).toBeCloseTo(Math.PI / 2)
    expect(pointAtLength(sq, 99).p).toEqual({ x: 4, y: 3 })
  })

  it('Catmull-Rom curves pass through every control point', () => {
    const cs = catmullRom(sq)
    expect(cs).toHaveLength(2)
    expect(cubicAt(cs[0], 0)).toEqual(sq[0])
    expect(cubicAt(cs[0], 1)).toEqual(sq[1])
    expect(cubicAt(cs[1], 1)).toEqual(sq[2])
    const s = samplePath(sq, 'curve', 8)
    expect(s).toHaveLength(17)
    expect(s[16]).toEqual(sq[2])
    expect(samplePath(sq, 'sharp')).toEqual(sq)
  })

  it('end angle uses the last real segment', () => {
    expect(endAngle([{ x: 0, y: 0 }, { x: 0, y: 5 }, { x: 0, y: 5 }])).toBeCloseTo(Math.PI / 2)
  })

  it('simplifies a noisy freehand stroke to its corners', () => {
    const stroke = [
      ...Array.from({ length: 20 }, (_, i) => ({ x: (i % 2) * 0.1, y: i * 0.5 })),
      ...Array.from({ length: 10 }, (_, i) => ({ x: 0.5 + i * 0.5, y: 10 + (i % 2) * 0.1 })),
    ]
    const s = simplify(stroke, 0.5)
    expect(s.length).toBeLessThanOrEqual(4)
    expect(s[0]).toEqual(stroke[0])
    expect(s[s.length - 1]).toEqual(stroke[stroke.length - 1])
  })

  it('zig-zag motion stays near the path and ends on it', () => {
    const line = [{ x: 0, y: 0 }, { x: 8, y: 0 }]
    const z = zigzag(line, 0.4, 1.1)
    expect(z.length).toBeGreaterThan(8)
    expect(z[z.length - 1]).toEqual({ x: 8, y: 0 })
    for (const p of z) expect(Math.abs(p.y)).toBeLessThanOrEqual(0.4 + 1e-9)
    expect(polylineDistance({ x: 4, y: 0 }, z)).toBeLessThan(0.5)
  })

  it('arrowheads point along the path and T-bars sit perpendicular', () => {
    const [tip, l, r] = arrowHead({ x: 0, y: 10 }, Math.PI / 2, 1, 0.4)
    expect(tip).toEqual({ x: 0, y: 10 })
    expect(l.y).toBeLessThan(10)
    expect(r.y).toBeLessThan(10)
    expect(l.x).toBeCloseTo(-r.x)
    const [a, b] = tBar({ x: 0, y: 2 }, Math.PI / 2, 0.75)
    expect(a.y).toBeCloseTo(2)
    expect(b.y).toBeCloseTo(2)
    expect(Math.abs(a.x - b.x)).toBeCloseTo(1.5)
  })

  it('emits SVG paths with y flipped (downfield is up)', () => {
    expect(pathD([{ x: 0, y: 0 }, { x: 1, y: 5 }])).toBe('M0 0L1 -5')
    expect(pathD(sq, 'curve').startsWith('M0 0C')).toBe(true)
  })

  it('fits a box to an aspect ratio without shrinking it', () => {
    const b = fitAspect({ x0: -10, x1: 10, y0: -5, y1: 5 }, 1.6, 10)
    expect((b.x1 - b.x0) / (b.y1 - b.y0)).toBeCloseTo(1.6)
    expect(b.x1 - b.x0).toBeGreaterThanOrEqual(20)
    const pb = playBounds({ players: [pl('A', 'O', 5, -5)] }, 1)
    expect(pb).toEqual({ x0: -1, x1: 6, y0: -6, y1: 1 })
  })
})
