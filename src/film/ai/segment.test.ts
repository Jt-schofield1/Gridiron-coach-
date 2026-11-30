import { describe, expect, it } from 'vitest'
import { frameDiff, MotionMeter, toGray } from './motion'
import { findCuts, segmentFiles, segmentPlays } from './segment'

function rng(seed: number) {
  let s = seed >>> 0
  return () => ((s = (s * 1664525 + 1013904223) >>> 0) / 2 ** 32)
}

/** Build an energy signal from phases: [seconds, level]. Adds noise. */
function signal(phases: [number, number][], fps: number, noise = 0.01, seed = 1): number[] {
  const r = rng(seed)
  const out: number[] = []
  for (const [secs, level] of phases) for (let i = 0; i < Math.round(secs * fps); i++) out.push(Math.max(0, level + (r() - 0.5) * 2 * noise))
  return out
}

describe('segmentPlays', () => {
  const fps = 5

  it('finds two plays with snap times from stillness -> spike -> decay', () => {
    const e = signal([[3, 0.08], [2, 0.01], [6, 0.3], [3, 0.01], [2, 0.06], [2, 0.01], [5, 0.35], [3, 0.01]], fps)
    const segs = segmentPlays(e, { fps })
    expect(segs).toHaveLength(2)
    expect(segs[0].snapTime).toBeCloseTo(5, 0)
    expect(segs[1].snapTime).toBeCloseTo(18, 0)
    expect(segs[0].end).toBeGreaterThan(10.5)
    expect(segs[0].end).toBeLessThan(13)
    for (const s of segs) {
      expect(s.source).toBe('motion')
      expect(s.confidence).toBeGreaterThan(0.6)
      expect(s.start).toBeLessThan(s.snapTime)
    }
  })

  it('ignores motion that is not preceded by stillness (huddle jog)', () => {
    const e = signal([[4, 0.3], [6, 0.3], [2, 0.01]], fps)
    const segs = segmentPlays(e, { fps })
    expect(segs).toHaveLength(1)
    expect(segs[0].source).toBe('file')
    expect(segs[0].confidence).toBeLessThan(0.3)
  })

  it('rejects a twitch that is too short to be a play (false start / camera bump)', () => {
    const e = signal([[2, 0.01], [0.4, 0.3], [2, 0.01], [5, 0.3], [2, 0.01]], fps)
    const segs = segmentPlays(e, { fps })
    expect(segs).toHaveLength(1)
    expect(segs[0].snapTime).toBeCloseTo(4.4, 0)
  })

  it('a hard scene cut ends a play and is not mistaken for a snap', () => {
    const e = signal([[2, 0.01], [4, 0.3], [0.2, 0.01]], fps)
    const cut = e.length
    e.push(0.95) // edited film: hard cut to the next play
    e.push(...signal([[2, 0.01], [5, 0.3], [2, 0.01]], fps, 0.01, 7))
    expect(findCuts(e, 0.5)).toEqual([cut])
    const segs = segmentPlays(e, { fps })
    expect(segs).toHaveLength(2)
    expect(segs[0].end).toBeLessThanOrEqual(cut / fps + 0.6)
  })

  it('caps long plays at maxPlay', () => {
    const e = signal([[2, 0.01], [30, 0.3]], fps)
    const segs = segmentPlays(e, { fps, maxPlay: 10, postRoll: 0 })
    expect(segs[0].end - segs[0].snapTime).toBeLessThanOrEqual(10.01)
  })

  it('treats file boundaries as play boundaries', () => {
    const a = signal([[2, 0.01], [5, 0.3], [2, 0.01]], fps)
    const b = signal([[6, 0.2]], fps) // no stillness: whole file = one low-confidence play
    const segs = segmentFiles([a, b], { fps })
    expect(segs.map((s) => [s.fileIndex, s.source])).toEqual([[0, 'motion'], [1, 'file']])
    expect(segs[1].start).toBe(0)
    expect(segs[1].end).toBeCloseTo(6)
  })
})

describe('motion energy', () => {
  it('frameDiff counts changed pixels above the noise threshold', () => {
    const a = new Uint8Array(100).fill(50)
    const b = a.slice()
    for (let i = 0; i < 10; i++) b[i] = 200
    b[50] = 55 // noise, below threshold
    const s = frameDiff(a, b)
    expect(s.changed).toBeCloseTo(0.1)
    expect(s.mad).toBeCloseTo((10 * 150 + 5) / 100)
  })

  it('toGray downscales with a box filter and MotionMeter starts at 0', () => {
    const px = { width: 4, height: 2, data: new Uint8ClampedArray(4 * 2 * 4).fill(255) }
    const g = toGray(px, 2)
    expect(g.width).toBe(2)
    expect(g.height).toBe(1)
    expect(g.data[0]).toBeGreaterThanOrEqual(254)
    const m = new MotionMeter()
    expect(m.push(g.data).changed).toBe(0)
    expect(m.push(new Uint8Array(2)).changed).toBe(1)
  })
})
