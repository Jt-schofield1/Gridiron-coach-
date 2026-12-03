import { describe, expect, it } from 'vitest'
import { applyH, fitHomography, HALF_WIDTH, HASH_FROM_CENTER, type H3 } from './homography'
import { cameraPlausibility, FieldTracker, keyAt, lineMap, registerFrame, smoothKeys, snapToLines, toKey, type FieldKey } from './fieldreg'
import { cameraH, fieldError, renderField, type Camera, type Look } from './fieldSynth'

const W = 960
const H = 540
const cam = (o: Partial<Camera> & Pick<Camera, 'pos' | 'look' | 'fov'>): Camera => ({ width: W, height: H, ...o })

/** Named test conditions: camera + look. Accuracy limits are in yards (mean / max over visible field). */
const CASES: { name: string; cam: Camera; look?: Look; mean: number; max: number }[] = [
  { name: 'high sideline, wide', cam: cam({ pos: [HALF_WIDTH + 30, 45, 22], look: [0, 45], fov: 62 }), mean: 0.25, max: 0.8 },
  { name: 'high sideline, zoomed on the ball', cam: cam({ pos: [HALF_WIDTH + 30, 38, 22], look: [2, 38], fov: 36 }), mean: 0.25, max: 0.8 },
  { name: 'low sideline (bleachers), steep perspective', cam: cam({ pos: [HALF_WIDTH + 12, 60, 7], look: [0, 60], fov: 70 }), mean: 0.35, max: 1.2 },
  { name: 'sideline, panned toward the end zone', cam: cam({ pos: [HALF_WIDTH + 30, 50, 22], look: [-2, 22], fov: 55 }), mean: 0.35, max: 1.2 },
  { name: 'end-zone camera', cam: cam({ pos: [3, -22, 16], look: [0, 20], fov: 50 }), mean: 0.35, max: 1.5 },
  { name: 'handheld tilt (4 deg roll)', cam: cam({ pos: [HALF_WIDTH + 25, 50, 18], look: [0, 48], fov: 58, roll: 4 }), mean: 0.3, max: 1 },
  { name: 'turf, bright', cam: cam({ pos: [HALF_WIDTH + 30, 45, 22], look: [0, 45], fov: 60 }), look: { surface: 'turf' }, mean: 0.25, max: 0.8 },
  { name: 'night game', cam: cam({ pos: [HALF_WIDTH + 30, 45, 22], look: [0, 45], fov: 60 }), look: { night: true, noise: 6 }, mean: 0.3, max: 1 },
  { name: 'worn middle-school paint', cam: cam({ pos: [HALF_WIDTH + 30, 45, 22], look: [0, 45], fov: 60 }), look: { wear: 0.5, paint: 0.6 }, mean: 0.4, max: 1.5 },
  { name: 'scoreboard overlay + players', cam: cam({ pos: [HALF_WIDTH + 30, 45, 22], look: [0, 45], fov: 60 }), look: { overlay: true, players: 22 }, mean: 0.3, max: 1 },
  { name: 'noisy phone video', cam: cam({ pos: [HALF_WIDTH + 20, 40, 14], look: [0, 42], fov: 64 }), look: { noise: 14 }, mean: 0.4, max: 1.5 },
  { name: 'college hash marks', cam: cam({ pos: [HALF_WIDTH + 30, 45, 22], look: [0, 45], fov: 60 }), look: { hash: 'college' }, mean: 0.3, max: 1 },
]

const results: { name: string; mean: number; max: number; conf: number; ms: number }[] = []

describe('field registration on synthetic frames', () => {
  for (const c of CASES) {
    it(c.name, { timeout: 30_000 }, () => {
      const { px, f2i } = renderField(c.cam, { seed: 3, ...c.look })
      const t0 = performance.now()
      const fit = registerFrame(px)
      const ms = performance.now() - t0
      expect(fit, 'a field should be found').not.toBeNull()
      const err = fieldError(fit!.imageToField, f2i, W, H)
      results.push({ name: c.name, mean: err.mean, max: err.max, conf: fit!.confidence, ms })
      expect(err.mean).toBeLessThan(c.mean)
      expect(err.max).toBeLessThan(c.max)
      expect(fit!.confidence).toBeGreaterThan(0.5)
    })
  }

  it('reports the measured accuracy', () => {
    // Printed so the numbers in the PR come from the test run itself.
    console.log('\nfield registration accuracy (yards, after the 5-yd numbering offset):')
    for (const r of results) console.log(`  ${r.name.padEnd(46)} mean ${r.mean.toFixed(3)}  max ${r.max.toFixed(3)}  conf ${r.conf.toFixed(2)}  ${r.ms.toFixed(0)} ms`)
    expect(results.length).toBe(CASES.length)
  })
})

/** Harder frames: the rule is never confidently wrong. Either accurate, or low confidence (coach gets asked). */
const HARD: { name: string; cam: Camera; look?: Look }[] = [
  { name: 'paint almost gone', cam: cam({ pos: [HALF_WIDTH + 30, 45, 22], look: [0, 45], fov: 60 }), look: { wear: 0.85, paint: 0.45 } },
  { name: 'very tight zoom (3 yard lines)', cam: cam({ pos: [HALF_WIDTH + 30, 45, 22], look: [0, 45], fov: 16 }) },
  { name: 'far side only', cam: cam({ pos: [HALF_WIDTH + 30, 45, 22], look: [-18, 45], fov: 30 }) },
  { name: 'low end-zone camera', cam: cam({ pos: [0, -12, 6], look: [0, 15], fov: 60 }) },
  { name: 'everything at once: night, crowd of players, overlay, noise', cam: cam({ pos: [HALF_WIDTH + 25, 55, 18], look: [0, 55], fov: 58 }), look: { night: true, players: 40, overlay: true, noise: 10, wear: 0.3 } },
]

describe('field registration: hard frames are accurate or flagged', () => {
  for (const c of HARD) {
    it(c.name, { timeout: 30_000 }, () => {
      const { px, f2i } = renderField(c.cam, { seed: 5, ...c.look })
      const fit = registerFrame(px)
      const err = fit ? fieldError(fit.imageToField, f2i, W, H) : null
      console.log(`  hard: ${c.name.padEnd(58)} ${fit ? `mean ${err!.mean.toFixed(3)} max ${err!.max.toFixed(3)} conf ${fit.confidence.toFixed(2)} sup ${fit.support} expl ${fit.explained} rms ${fit.rms} lines ${fit.yardLines}/${fit.sideLines}` : 'no fit'}`)
      if (fit && fit.confidence >= 0.5) expect(err!.mean).toBeLessThan(0.6)
    })
  }
})

describe('field registration: knows when it has nothing', () => {
  it('returns nothing (or low confidence) for a frame with no field', () => {
    const data = new Uint8ClampedArray(W * H * 4)
    let s = 7
    for (let i = 0; i < data.length; i += 4) {
      s = (s * 1664525 + 1013904223) >>> 0
      const v = 60 + (s >>> 24) / 2
      data[i] = v; data[i + 1] = v * 0.9; data[i + 2] = v * 0.8; data[i + 3] = 255
    }
    const fit = registerFrame({ data, width: W, height: H })
    expect(fit === null || fit.confidence < 0.3).toBe(true)
  })

  it('returns low confidence for bare grass with no paint', () => {
    const { px } = renderField(cam({ pos: [HALF_WIDTH + 30, 45, 22], look: [0, 45], fov: 60 }), { wear: 1.2, paint: 0 })
    const fit = registerFrame(px)
    expect(fit === null || fit.confidence < 0.3).toBe(true)
  })

  it('finds the field area and paint pixels on a night game', () => {
    const { px } = renderField(cam({ pos: [HALF_WIDTH + 30, 45, 22], look: [0, 45], fov: 60 }), { night: true })
    const m = lineMap(px)
    expect(m.fieldHue).not.toBeNull()
    expect(m.fieldFrac).toBeGreaterThan(0.4)
    expect(m.count).toBeGreaterThan(500)
  })
})

describe('field tracking through a pan and zoom', () => {
  it('keeps the yard numbering consistent while the camera follows the play', { timeout: 60_000 }, () => {
    const tracker = new FieldTracker()
    const keys: FieldKey[] = []
    const truths: H3[] = []
    let worst = 0
    for (let k = 0; k < 10; k++) {
      // pan 30 -> 48 and zoom in a little, like a camera following a run
      const c = cam({ pos: [HALF_WIDTH + 30, 30 + 2 * k, 22], look: [0, 30 + 2 * k], fov: 60 - k })
      const { px, f2i } = renderField(c, { seed: k + 1, players: 14 })
      const fit = tracker.update(px, k * 0.2)
      expect(fit).not.toBeNull()
      keys.push(toKey(k * 0.2, fit!))
      truths.push(f2i)
      worst = Math.max(worst, fieldError(fit!.imageToField, f2i, W, H).mean)
    }
    expect(worst).toBeLessThan(0.4)
    // The numbering offset must be the same on every frame: the ball's spot moves exactly as the truth does.
    const offsets = keys.map((key, i) => {
      const img = applyH(truths[i], { x: 0, y: 40 })
      return Math.round(applyH(key.h as H3, img).y - 40)
    })
    expect(new Set(offsets).size).toBe(1)
    // smoothing keeps every frame usable and doesn't move confident frames much
    const sm = smoothKeys(keys)
    expect(sm.every((s) => s.c > 0.3)).toBe(true)
    expect(keyAt(sm, 0.95)?.t).toBe(1)
  })
})

describe('camera plausibility', () => {
  it('is high for a real pinhole camera and low for a skewed mapping', () => {
    const real = cameraH(cam({ pos: [HALF_WIDTH + 30, 45, 22], look: [0, 45], fov: 60 }))
    expect(cameraPlausibility(real, W, H)).toBeGreaterThan(0.9)
    // the same camera with the field stretched 2.5x across: no pinhole camera sees that
    const stretched: H3 = [real[0] * 2.5, real[1], real[2], real[3] * 2.5, real[4], real[5], real[6] * 2.5, real[7], real[8]]
    expect(cameraPlausibility(stretched, W, H)).toBeLessThan(0.8)
  })
})

describe('snapping the coach’s rough handles onto the paint (manual fallback)', () => {
  it('pulls a slipped or skewed grid back onto the lines and keeps the yard numbering the coach chose', { timeout: 30_000 }, () => {
    const { px, f2i } = renderField(cam({ pos: [HALF_WIDTH + 30, 45, 22], look: [0, 45], fov: 60 }), { seed: 5, players: 22 })
    const h = HASH_FROM_CENTER.hs
    const fp = [{ x: -h, y: 40 }, { x: -h, y: 50 }, { x: h, y: 40 }, { x: h, y: 50 }]
    const truth = fp.map((p) => applyH(f2i, p))
    // the whole grid slipped a little, and one handle dragged well off its mark
    const slips = [truth.map((p) => ({ x: p.x + 9, y: p.y - 5 })), truth.map((p, i) => (i === 0 ? { x: p.x + 22, y: p.y + 12 } : p))]
    for (const rough of slips) {
      const fit = snapToLines(px, fitHomography(fp, rough), 'hs')
      expect(fit?.confidence ?? 0).toBeGreaterThan(0.6)
      const back = fp.map((p) => applyH(fit!.fieldToImage, p))
      expect(Math.max(...back.map((p, i) => Math.hypot(p.x - truth[i].x, p.y - truth[i].y)))).toBeLessThan(3)
    }
  })
})
