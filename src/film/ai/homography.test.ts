import { describe, expect, it } from 'vitest'
import { applyH, FieldCalibration, fitHomography, footPoint, fromPlayCoords, HASH_FROM_CENTER, type H3, invertH, landmark, toPlayCoords } from './homography'

/** A plausible sideline-camera projection: field yards -> pixels. */
const TRUE: H3 = [12, 3, 640, -0.5, -4, 900, 0.0004, -0.012, 1]

describe('homography', () => {
  it('recovers a known projection from 4 landmark taps', () => {
    const field = [landmark(30, 'leftHash'), landmark(30, 'rightHash'), landmark(40, 'leftHash'), landmark(40, 'rightHash')]
    const img = field.map((f) => applyH(TRUE, f))
    const cal = new FieldCalibration(img, field)
    expect(cal.error).toBeLessThan(1e-6)
    // A point that was not tapped maps correctly too (35 yd line, middle of field).
    const p = applyH(TRUE, { x: 0, y: 35 })
    const f = cal.toField(p)
    expect(f.x).toBeCloseTo(0, 4)
    expect(f.y).toBeCloseTo(35, 4)
    const back = cal.toImage({ x: 0, y: 35 })
    expect(back.x).toBeCloseTo(p.x, 3)
  })

  it('least-squares fit is robust to small click noise with > 4 points', () => {
    const field = [10, 20, 30, 40].flatMap((y) => [landmark(y, 'leftHash'), landmark(y, 'rightHash')])
    let s = 3
    const noise = () => ((s = (s * 16807) % 2147483647) / 2147483647 - 0.5) * 3 // +/-1.5 px
    const img = field.map((f) => {
      const p = applyH(TRUE, f)
      return { x: p.x + noise(), y: p.y + noise() }
    })
    const H = fitHomography(img, field)
    const q = applyH(H, applyH(TRUE, { x: 5, y: 25 }))
    expect(Math.hypot(q.x - 5, q.y - 25)).toBeLessThan(0.6) // under 2 feet
  })

  it('throws on degenerate (collinear) taps', () => {
    const field = [landmark(10, 'center'), landmark(20, 'center'), landmark(30, 'center'), landmark(40, 'center')]
    expect(() => fitHomography(field, field)).toThrow()
  })

  it('invertH is an inverse', () => {
    const I = invertH(TRUE)
    const p = applyH(I, applyH(TRUE, { x: 3, y: 7 }))
    expect(p.x).toBeCloseTo(3)
    expect(p.y).toBeCloseTo(7)
  })

  it('maps to model.ts play coordinates in both directions of attack', () => {
    const ball = { x: HASH_FROM_CENTER.hs, y: 30 } // ball on the right hash at the 30
    // Offense going toward the 100: a WR 20 yd to the offense's right, 1 yd off the ball.
    expect(toPlayCoords({ x: ball.x + 20, y: 29 }, ball, 1)).toEqual({ x: 20, y: -1 })
    // Offense going toward 0: same physical spot is to the offense's LEFT and downfield.
    const v = toPlayCoords({ x: ball.x + 20, y: 29 }, ball, -1)
    expect(v.x).toBeCloseTo(-20)
    expect(v.y).toBeCloseTo(1)
    expect(fromPlayCoords(v, ball, -1)).toEqual({ x: ball.x + 20, y: 29 })
    expect(footPoint({ x: 10, y: 20, w: 6, h: 30 })).toEqual({ x: 13, y: 50 })
  })
})
