import { describe, expect, it } from 'vitest'
import { blobDetect } from './blobDetector'
import { COCO91_CLASSMAP, decodeDetr, nms, toTensor } from './preprocess'

describe('detector pre/post-processing', () => {
  it('toTensor resizes + normalises into CHW', () => {
    const px = { width: 8, height: 4, data: new Uint8ClampedArray(8 * 4 * 4) }
    for (let i = 0; i < 32; i++) px.data.set([255, 0, 128, 255], i * 4)
    const t = toTensor(px, 4)
    expect(t.length).toBe(48)
    expect(t[0]).toBeCloseTo((1 - 0.485) / 0.229, 4) // R plane
    expect(t[16]).toBeCloseTo((0 - 0.456) / 0.224, 4) // G plane
    expect(t[32]).toBeCloseTo((128 / 255 - 0.406) / 0.225, 4)
  })

  it('decodeDetr maps COCO person/ball, scales boxes, applies sigmoid threshold', () => {
    const Q = 3
    const C = 91
    const boxes = new Float32Array([0.5, 0.5, 0.1, 0.2, 0.2, 0.2, 0.05, 0.05, 0.9, 0.9, 0.1, 0.1])
    const logits = new Float32Array(Q * C).fill(-10)
    logits[1] = 3 // person, query 0
    logits[1 * C + 37] = 1 // sports ball, query 1
    logits[2 * C + 3] = 5 // car: not mapped, ignored
    const out = decodeDetr(boxes, logits, Q, C, COCO91_CLASSMAP, 1000, 500, 0.5)
    expect(out).toHaveLength(2)
    const p = out.find((b) => b.cls === 'player')!
    expect(p.x).toBeCloseTo(450)
    expect(p.y).toBeCloseTo(200)
    expect(p.w).toBeCloseTo(100)
    expect(p.h).toBeCloseTo(100)
    expect(p.score).toBeCloseTo(1 / (1 + Math.exp(-3)))
    expect(out.find((b) => b.cls === 'ball')!.rawCls).toBe(37)
  })

  it('nms removes duplicate queries', () => {
    const b = { x: 0, y: 0, w: 10, h: 20, cls: 'player' as const }
    expect(nms([{ ...b, score: 0.9 }, { ...b, x: 1, score: 0.8 }, { ...b, x: 50, score: 0.7 }], 0.7)).toHaveLength(2)
  })

  it('blob detector finds players on grass and ignores painted lines', () => {
    const W = 320
    const H = 180
    const data = new Uint8ClampedArray(W * H * 4)
    for (let i = 0; i < W * H; i++) data.set([60, 130, 50, 255], i * 4)
    for (let y = 0; y < H; y++) data.set([250, 250, 250, 255], (y * W + 100) * 4) // 1px yard line
    const players = [[40, 50], [150, 60], [250, 100]]
    for (const [px, py] of players)
      for (let y = py; y < py + 24; y++) for (let x = px; x < px + 9; x++) data.set(y < py + 5 ? [200, 170, 40, 255] : [170, 25, 40, 255], (y * W + x) * 4)
    const boxes = blobDetect({ data, width: W, height: H })
    expect(boxes).toHaveLength(3)
    for (const b of boxes) expect(b.h / b.w).toBeGreaterThan(1.5)
  })
})
