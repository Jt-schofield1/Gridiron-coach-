import { describe, expect, it } from 'vitest'
import { defaultSpeed, type PlayPlayer } from './model'
import { ballAt, buildTimeline, playerSegments, positionsAt } from './timeline'

const wr = (actions: PlayPlayer['actions']): PlayPlayer => ({ id: 'Z', pos: 'Z', team: 'O', at: { x: 10, y: -1 }, actions })

describe('timeline', () => {
  it('runs a route at the position default speed from the snap', () => {
    const segs = playerSegments(wr([{ kind: 'route', path: [{ x: 10, y: 14 }] }]))
    expect(segs[0].start).toBe(0)
    expect(segs[0].end).toBeCloseTo(15 / defaultSpeed('Z'))
  })

  it('motion is pre-snap and ends at the snap; the route then starts at the snap', () => {
    const segs = playerSegments(wr([{ kind: 'motion', path: [{ x: 4, y: -1 }] }, { kind: 'route', path: [{ x: 4, y: 9 }] }]))
    expect(segs[0].end).toBeCloseTo(0)
    expect(segs[0].start).toBeCloseTo(-6 / 7.5)
    expect(segs[1].start).toBe(0)
  })

  it('honours explicit delays and speeds', () => {
    const segs = playerSegments(wr([{ kind: 'run', path: [{ x: 10, y: 9 }], t0: 0.5, speed: 5 }]))
    expect(segs[0].start).toBe(0.5)
    expect(segs[0].end).toBeCloseTo(2.5)
  })

  it('interpolates positions over time', () => {
    const play = { players: [wr([{ kind: 'route', path: [{ x: 10, y: 14 }] }])] }
    const tl = buildTimeline(play)
    expect(tl.start).toBeLessThan(0)
    expect(positionsAt(play, tl, -0.2).Z).toEqual({ x: 10, y: -1 })
    expect(positionsAt(play, tl, 1).Z.y).toBeCloseTo(-1 + 7.5)
    expect(positionsAt(play, tl, 99).Z).toEqual({ x: 10, y: 14 })
  })

  it('man coverage trails the receiver', () => {
    const cb: PlayPlayer = { id: 'CB', pos: 'CB', team: 'D', at: { x: 10, y: 6 }, actions: [{ kind: 'man', path: [{ x: 10, y: -1 }], target: 'Z' }] }
    const play = { players: [wr([{ kind: 'route', path: [{ x: 10, y: 20 }] }]), cb] }
    const tl = buildTimeline(play)
    const at = positionsAt(play, tl, 2)
    expect(at.CB.x).toBeCloseTo(at.Z.x)
    expect(at.CB.y).toBeCloseTo(at.Z.y + 1)
  })

  it('moves the ball along the ball path', () => {
    const pos = { C: { x: 0, y: -0.5 }, QB: { x: 0, y: -5 }, Z: { x: 10, y: 10 } }
    const play = { players: [], ballPath: [{ from: 'C', to: 'QB', t: 0, kind: 'snap' as const }, { from: 'QB', to: 'Z', t: 1.5, kind: 'pass' as const }] }
    expect(ballAt(play, pos, -1).p).toEqual(pos.C)
    expect(ballAt(play, pos, 1).p).toEqual(pos.QB)
    const mid = ballAt(play, pos, 1.5 + 0.2)
    expect(mid.h).toBeGreaterThan(0)
    expect(ballAt(play, pos, 5).p).toEqual(pos.Z)
  })
})
