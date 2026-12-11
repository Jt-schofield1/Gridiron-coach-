import { describe, expect, it } from 'vitest'
import { polylineLength } from '../../playbook/geometry'
import { ROUTES } from '../../playbook/quick'
import { dejitter, FAMILY, OPEN_ENDED, readRoute } from './routes'
import { gauss, rng, trackRoute } from './simTracks'

describe('dejitter', () => {
  it('does not add length while a player stands still', () => {
    const r = gauss(rng(3))
    const pts = Array.from({ length: 20 }, () => ({ x: 5 + r() * 0.3, y: 5 + r() * 0.3 }))
    expect(polylineLength(dejitter(pts))).toBeLessThan(1.5)
  })
})

describe('readRoute', () => {
  it('reads clean routes exactly', () => {
    for (const p of ROUTES) {
      const at = { x: 15, y: -1 }
      const pl = { id: 'Z', pos: 'Z', team: 'O' as const, at, actions: [] }
      const a = p.build(pl, p.depth ?? 0, { players: [pl] })!
      const r = readRoute(at, trackRoute(at, a.path, { r: rng(1), sigma: 0, round: a.style === 'curve', open: OPEN_ENDED.has(p.id) }))
      expect(r, p.id).not.toBeNull()
      expect(FAMILY[r!.id], p.id).toBe(FAMILY[p.id])
    }
  })

  it('reads noisy film-like routes (accuracy report)', () => {
    const r = rng(11)
    const spots = [-20, -14, -9, -4.5, 4.5, 9, 14, 20]
    let n = 0, famOk = 0, exactOk = 0, confSum = 0, hiN = 0, hiOk = 0
    const confusion = new Map<string, number>()
    for (let trial = 0; trial < 600; trial++) {
      const p = ROUTES[Math.floor((r() + 0.5) * ROUTES.length)]
      const x = spots[Math.floor((r() + 0.5) * spots.length)] + r() * 2
      const at = { x, y: -1 + r() * 0.6 }
      const d = p.depth === undefined ? 0 : (p.min ?? 0) + (r() + 0.5) * ((p.max ?? p.depth) - (p.min ?? 0))
      const pl = { id: 'R', pos: 'WR', team: 'O' as const, at, actions: [] }
      const a = p.build(pl, d, { players: [pl] })!
      // film-like: 0.8 yd jitter, rounded cuts half the time, speed 6-8 yd/s, plus a 0.6 yd field-map bias
      const bias = { x: r() * 1.2, y: r() * 1.2 }
      const tr = trackRoute(at, a.path, { r, sigma: 0.8, round: r() > 0, speed: 7 + r() * 2, open: OPEN_ENDED.has(p.id) }).map((s) => ({ dt: s.dt, p: { x: s.p.x + bias.x, y: s.p.y + bias.y } }))
      const got = readRoute({ x: at.x + bias.x, y: at.y + bias.y }, tr)
      n++
      if (!got) continue
      const ok = got.family === FAMILY[p.id]
      if (ok) famOk++
      else confusion.set(`${FAMILY[p.id]}->${got.family}`, (confusion.get(`${FAMILY[p.id]}->${got.family}`) ?? 0) + 1)
      if (got.id === p.id) exactOk++
      confSum += got.confidence
      if (got.confidence >= 0.6) {
        hiN++
        if (ok) hiOk++
      }
    }
    const report = {
      familyAccuracy: famOk / n, exactPresetAccuracy: exactOk / n, meanConfidence: confSum / n,
      highConfidenceShare: hiN / n, highConfidenceAccuracy: hiOk / Math.max(1, hiN),
      topConfusions: [...confusion].sort((a, b) => b[1] - a[1]).slice(0, 6),
    }
    console.log('route reading (synthetic, 0.8 yd jitter, 5 fps):', JSON.stringify(report))
    expect(report.familyAccuracy).toBeGreaterThan(0.8)
    expect(report.highConfidenceAccuracy).toBeGreaterThan(0.9)
  })
})
