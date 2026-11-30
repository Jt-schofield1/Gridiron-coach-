import { describe, expect, it } from 'vitest'
import { ByteTracker, iou } from './bytetrack'
import { hungarian, linearAssignment } from './hungarian'
import { boxToZ, inv, kfInitiate, kfPredict, kfUpdate, zToBox } from './kalman'
import type { Box } from './types'

const B = (x: number, y: number, score = 0.9, w = 20, h = 50): Box => ({ x, y, w, h, score, cls: 'player' })

describe('hungarian', () => {
  it('solves a square problem optimally', () => {
    const c = [
      [4, 1, 3],
      [2, 0, 5],
      [3, 2, 2],
    ]
    const a = hungarian(c)
    const total = a.reduce((s, j, i) => s + c[i][j], 0)
    expect(total).toBe(5) // 1 + 2 + 2
    expect(new Set(a).size).toBe(3)
  })

  it('handles rectangular matrices and Infinity gates', () => {
    expect(hungarian([[1, 2, 0.5]])).toEqual([2])
    expect(hungarian([[1], [0.2], [3]])).toEqual([-1, 0, -1])
    expect(hungarian([[Infinity, 1], [Infinity, 2]]).filter((x) => x >= 0)).toHaveLength(1)
    const la = linearAssignment([[0.1, 0.9], [0.95, 0.99]], 0.8)
    expect(la.matches).toEqual([[0, 0]])
    expect(la.unmatchedRows).toEqual([1])
    expect(la.unmatchedCols).toEqual([1])
  })
})

describe('kalman', () => {
  it('box <-> measurement round trip', () => {
    const b = { x: 10, y: 20, w: 30, h: 60 }
    expect(zToBox(boxToZ(b))).toEqual(b)
  })
  it('learns constant velocity', () => {
    let s = kfInitiate(boxToZ({ x: 0, y: 0, w: 20, h: 50 }))
    for (let i = 1; i <= 10; i++) {
      s = kfPredict(s)
      s = kfUpdate(s, boxToZ({ x: 5 * i, y: 0, w: 20, h: 50 }))
    }
    const p = kfPredict(s)
    expect(zToBox(p.mean).x).toBeCloseTo(55, 0)
  })
  it('inverts', () => {
    const m = inv([[4, 7], [2, 6]])
    expect(m[0][0]).toBeCloseTo(0.6)
    expect(m[1][0]).toBeCloseTo(-0.2)
  })
})

describe('ByteTracker', () => {
  it('iou / buffered iou', () => {
    expect(iou(B(0, 0), B(0, 0))).toBeCloseTo(1)
    expect(iou(B(0, 0), B(25, 0))).toBe(0)
    expect(iou(B(0, 0), B(25, 0), 0.5)).toBeGreaterThan(0)
  })

  it('keeps ids when two players cross', () => {
    const tr = new ByteTracker()
    let ids: Record<string, number> = {}
    for (let f = 0; f < 20; f++) {
      const a = B(10 + f * 8, 100)
      const b = B(170 - f * 8, 110)
      const out = tr.update([a, b], f)
      if (f === 0) {
        const sorted = [...out].sort((p, q) => p.box.x - q.box.x)
        ids = { a: sorted[0].id, b: sorted[1].id }
      }
      if (f === 19) {
        const byId = Object.fromEntries(out.map((t) => [t.id, t.box.x]))
        expect(byId[ids.a]).toBeGreaterThan(byId[ids.b]) // a moved right, b left
      }
    }
    expect(tr.histories().length).toBe(2)
  })

  it('recovers an occluded player through low-score detections (BYTE)', () => {
    const tr = new ByteTracker()
    for (let f = 0; f < 5; f++) tr.update([B(100 + f * 4, 100, 0.9)], f)
    const id = tr.histories()[0].id
    for (let f = 5; f < 9; f++) {
      const out = tr.update([B(100 + f * 4, 100, 0.25)], f) // partially hidden in a pile
      expect(out.find((t) => t.state === 'tracked')?.id).toBe(id)
    }
    expect(tr.histories().length).toBe(1)
  })

  it('re-acquires a lost track within the buffer and does not spawn low-score tracks', () => {
    const tr = new ByteTracker({ trackBuffer: 10 })
    for (let f = 0; f < 5; f++) tr.update([B(100 + f * 5, 100)], f)
    for (let f = 5; f < 8; f++) tr.update([], f) // fully occluded
    const out = tr.update([B(140, 100)], 8)
    expect(out.filter((t) => t.state === 'tracked').map((t) => t.id)).toEqual([1])
    tr.update([B(400, 400, 0.3)], 9)
    expect(tr.histories().length).toBe(1)
  })

  it('handles low-fps jumps thanks to buffered IoU + Kalman velocity', () => {
    const tr = new ByteTracker()
    // 18 px per frame with a 20 px wide box: plain IoU would be ~0.05 at first.
    for (let f = 0; f < 15; f++) tr.update([B(f * 18, 100)], f)
    expect(tr.histories().length).toBe(1)
    expect(tr.histories()[0].points.length).toBe(15)
  })
})
