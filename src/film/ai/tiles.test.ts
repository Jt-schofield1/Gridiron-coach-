import { describe, expect, it } from 'vitest'
import { crop, detectTiled, dropFragments, mergeTiles, tileLayout, tilePasses } from './tiles'
import type { Box, Pixels } from './types'

const box = (x: number, y: number, w: number, h: number, score = 0.9): Box => ({ x, y, w, h, score, cls: 'player' })

describe('tileLayout', () => {
  it('a 16:9 frame gets two square full-height tiles that overlap and reach both edges', () => {
    const t = tileLayout(960, 540, 1, 0.2)
    expect(t).toEqual([{ x: 0, y: 0, w: 540, h: 540 }, { x: 420, y: 0, w: 540, h: 540 }])
    expect((t[0].x + t[0].w - t[1].x) / 540).toBeGreaterThanOrEqual(0.2)
  })

  it('two rows halve the tile side (with overlap) and cover the whole frame', () => {
    const t = tileLayout(1920, 1080, 2, 0.2)
    const side = t[0].w
    expect(side).toBe(600)
    expect(new Set(t.map((r) => r.y)).size).toBe(2)
    expect(Math.max(...t.map((r) => r.x + r.w))).toBe(1920)
    expect(Math.max(...t.map((r) => r.y + r.h))).toBe(1080)
    const xs = [...new Set(t.map((r) => r.x))].sort((a, b) => a - b)
    for (let i = 1; i < xs.length; i++) expect(xs[i - 1] + side - xs[i]).toBeGreaterThanOrEqual(side * 0.2 - 1)
  })

  it('a square or portrait frame is a single tile', () => {
    expect(tileLayout(500, 500)).toEqual([{ x: 0, y: 0, w: 500, h: 500 }])
    expect(tilePasses(500, 500)).toBe(1)
    expect(tilePasses(960, 540)).toBe(3)
  })

  it('is deterministic', () => {
    expect(tileLayout(1280, 720, 2)).toEqual(tileLayout(1280, 720, 2))
  })
})

describe('crop', () => {
  it('copies the right pixels', () => {
    const px: Pixels = { width: 4, height: 2, data: new Uint8ClampedArray(32).map((_, i) => i) }
    const c = crop(px, { x: 1, y: 1, w: 2, h: 1 })
    expect([...c.data]).toEqual([20, 21, 22, 23, 24, 25, 26, 27])
  })
})

describe('mergeTiles', () => {
  const full = { x: 0, y: 0, w: 960, h: 540 }
  const left = { x: 0, y: 0, w: 540, h: 540 }
  const right = { x: 420, y: 0, w: 540, h: 540 }

  it('shifts tile boxes into frame coordinates and removes overlap duplicates', () => {
    const out = mergeTiles([
      { rect: left, boxes: [box(450, 100, 20, 40, 0.8)] },
      { rect: right, boxes: [box(30, 100, 20, 40, 0.9)] },
    ], 960, 540)
    expect(out).toHaveLength(1)
    expect(out[0]).toMatchObject({ x: 450, y: 100, score: 0.9 })
  })

  it('drops a player cut by an inner tile edge but keeps one on the frame edge', () => {
    const out = mergeTiles([
      { rect: left, boxes: [box(525, 100, 15, 40), box(0, 200, 10, 40)] },
      { rect: right, boxes: [box(0, 300, 12, 40)] },
    ], 960, 540)
    expect(out.map((b) => [b.x, b.y])).toEqual([[0, 200]])
  })

  it('keeps full-frame boxes even at the edge, and two players side by side stay two', () => {
    const out = mergeTiles([
      { rect: full, boxes: [box(940, 10, 20, 50)] },
      { rect: right, boxes: [box(100, 100, 20, 40), box(118, 100, 20, 40, 0.8)] },
    ], 960, 540)
    expect(out).toHaveLength(3)
  })
})

describe('dropFragments', () => {
  it('drops a torso box inside a whole-player box, even when it scores higher', () => {
    const whole = box(100, 100, 20, 50, 0.6)
    const torso = box(102, 105, 16, 20, 0.9)
    expect(dropFragments([torso, whole], 0.8, 0.6)).toEqual([whole])
  })

  it('keeps overlapping players of similar size, and a small player only partly overlapping', () => {
    const a = box(100, 100, 20, 50)
    const b = box(105, 102, 20, 50)
    const far = box(115, 140, 10, 20)
    expect(dropFragments([a, b, far], 0.8, 0.6)).toHaveLength(3)
  })
})

describe('detectTiled', () => {
  it('runs full frame + each tile and finds a player only the tiles see', async () => {
    const seen: number[] = []
    const out = await detectTiled({ width: 960, height: 540, data: new Uint8ClampedArray(960 * 540 * 4) }, async (p) => {
      seen.push(p.width)
      return p.width === 540 && seen.length === 3 ? [box(200, 300, 10, 20)] : []
    })
    expect(seen).toEqual([960, 540, 540])
    expect(out).toEqual([box(620, 300, 10, 20)])
  })
})
