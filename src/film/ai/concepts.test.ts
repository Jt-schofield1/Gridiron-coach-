import { describe, expect, it } from 'vitest'
import { OFFENSE_CATALOG, offenseById } from '../../playbook/library/offense'
import { rebuildPlay } from './concepts'
import { reconstructPlay } from './reconstruct'
import { simulatePlay, type FilmNoise } from './simTracks'
import { stitchTracks } from './stitch'

/** What counts as a right answer when the film can't show the difference (no ball, no QB read). */
const ACCEPT: Record<string, string[]> = {
  'Inside Zone': ['Inside Zone'], Duo: ['Inside Zone'], Iso: ['Inside Zone'], 'Zone Read': ['Inside Zone', 'QB Run'],
  Wham: ['Trap', 'Inside Zone'], 'Outside Zone': ['Outside Zone', 'Toss'], Toss: ['Toss', 'Outside Zone'],
  Power: ['Power'], 'QB Power': ['QB Power', 'Power'], 'Counter GT': ['Counter GT', 'Counter'], Trap: ['Trap'],
  'Buck Sweep': ['Buck Sweep'], 'Jet Sweep': ['Jet Sweep'], 'Speed Option': ['Toss', 'Outside Zone', 'QB Run'],
}

export function evaluate(noise: Partial<FilmNoise>, seeds: number[]) {
  let n = 0, typeOk = 0, conceptOk = 0, formOk = 0, hi = 0, hiOk = 0
  const misses = new Map<string, number>()
  for (const e of OFFENSE_CATALOG) {
    const truth = offenseById(e.id)!
    for (const seed of seeds) {
      const raw = simulatePlay(truth, { seed: seed * 977 + n, noise, attack: seed % 2 ? 1 : -1, offenseTeam: seed % 3 ? 'A' : 'B' })
      const { tracks } = stitchTracks(raw)
      const rec = reconstructPlay(tracks, { snapTime: 10, endTime: 14, now: 1 })
      const reb = rebuildPlay(rec)
      n++
      const want = e.type === 'run' ? ACCEPT[e.concept] ?? [e.concept] : [e.concept]
      if (rec.runPass.type === e.type) typeOk++
      const ok = want.includes(reb.concept.name)
      if (ok) conceptOk++
      else misses.set(`${e.concept}->${reb.concept.name}`, (misses.get(`${e.concept}->${reb.concept.name}`) ?? 0) + 1)
      const fName = rec.formations[0]?.name.replace(/ \(flipped\)$/, '')
      const tName = truth.formation.replace(/ \(.*\)$/, '')
      const mirror = (s: string) => s.replace(/ Rt$/, ' X').replace(/ Lt$/, ' Rt').replace(/ X$/, ' Lt').replace(/Right$/, 'X').replace(/Left$/, 'Right').replace(/X$/, 'Left')
      if (fName === tName || fName === mirror(tName)) formOk++
      if (reb.concept.confidence >= 0.6) {
        hi++
        if (ok) hiOk++
      }
    }
  }
  return {
    plays: n, runPass: typeOk / n, concept: conceptOk / n, formation: formOk / n,
    confidentShare: hi / n, confidentConcept: hiOk / Math.max(1, hi),
    topMisses: [...misses].sort((a, b) => b[1] - a[1]).slice(0, 8),
  }
}

describe('library plays through simulated film (accuracy report)', () => {
  it('clean tracking (0.3 yd, 10 fps, no breaks)', () => {
    const r = evaluate({ sigma: 0.3, fps: 10, bias: 0.2, scale: 0, breaks: 0, missing: 0, speedVar: 0.05 }, [1, 2])
    console.log('clean:', JSON.stringify(r))
    expect(r.runPass).toBeGreaterThan(0.85)
    expect(r.concept).toBeGreaterThan(0.6)
  }, 60_000)
  it('film-like tracking (0.7 yd, 5 fps, breaks, missed players)', () => {
    const r = evaluate({}, [1, 2, 3])
    console.log('film-like:', JSON.stringify(r))
    expect(r.runPass).toBeGreaterThan(0.75)
    expect(r.concept).toBeGreaterThan(0.45)
  }, 60_000)
})
