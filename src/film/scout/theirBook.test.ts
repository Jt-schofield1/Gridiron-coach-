import { describe, expect, it } from 'vitest'
import { offenseById } from '../../playbook/library/offense'
import { rebuildPlay } from '../ai/concepts'
import { reconstructPlay } from '../ai/reconstruct'
import { simulatePlay, type FilmNoise } from '../ai/simTracks'
import { stitchTracks } from '../ai/stitch'
import type { Suggestion } from '../model'
import { baseFormation, familyToPlays, theirBook, type BookPlay } from './theirBook'

/** An opponent's game script: what they actually ran (library ids), with repeats, both hands. */
const SCRIPT = [
  'off:gun-trips-rt:Inside Zone:R', 'off:gun-trips-rt:Inside Zone:R', 'off:gun-trips-lt:Stick:R', 'off:gun-trips-rt:Stick:R',
  'off:gun-doubles:Smash:R', 'off:gun-doubles:Smash:R', 'off:gun-doubles:Smash:R', 'off:i-right:Power:R', 'off:i-left:Power:L',
  'off:i-right:Power:R', 'off:gun-doubles:Mesh:R', 'off:gun-doubles:Mesh:R', 'off:gun-trips-rt:Four Verts:R', 'off:gun-trips-lt:Four Verts:R',
  'off:gun-trips-rt:Inside Zone:R', 'off:i-right:Counter GT:R', 'off:i-right:Counter GT:R', 'off:gun-doubles:Smash:R', 'off:i-right:Power:R', 'off:gun-trips-rt:Stick:R',
]

function season(noise: Partial<FilmNoise>, seed = 1): { plays: BookPlay[]; truth: Map<string, string> } {
  const truth = new Map<string, string>()
  const plays: BookPlay[] = SCRIPT.map((lib, i) => {
    const t = offenseById(lib)!
    const raw = simulatePlay(t, { seed: seed * 100 + i, noise, attack: i % 2 ? 1 : -1 })
    const rec = reconstructPlay(stitchTracks(raw).tracks, { snapTime: 10, endTime: 14, now: 1 })
    const reb = rebuildPlay(rec)
    const s: Suggestion = {
      formation: rec.formations[0] && { name: rec.formations[0].name, confidence: rec.formations[0].confidence, fit: rec.formations[0].fit },
      playType: { type: rec.runPass.type, confidence: rec.runPass.confidence },
      warnings: rec.warnings,
      play: reb.play,
      concept: reb.concept,
      routes: [...reb.routes].map(([player, r]) => ({ player, route: r.id, label: r.label, family: r.family, depth: r.depth, confidence: r.confidence })),
      coverage: reb.coverage,
    }
    const id = `p${i}`
    truth.set(id, `${baseFormation(t.formation).base}|${lib.split(':')[2]}`)
    return { id, filmId: 'f1', index: i, tags: {}, suggestion: s }
  })
  return { plays, truth }
}

/** Purity: share of plays that sit in a family whose majority truth is their own truth. */
function purity(book: ReturnType<typeof theirBook>, truth: Map<string, string>) {
  let ok = 0, n = 0
  for (const f of book.families) {
    const counts = new Map<string, number>()
    for (const r of f.reps) counts.set(truth.get(r.id)!, (counts.get(truth.get(r.id)!) ?? 0) + 1)
    const top = Math.max(...counts.values())
    ok += top
    n += f.reps.length
  }
  return ok / Math.max(1, n)
}

describe('theirBook', () => {
  it('names hands', () => {
    expect(baseFormation('Gun Trips Rt')).toEqual({ base: 'Gun Trips', hand: 'R' })
    expect(baseFormation('Gun Trips Lt')).toEqual({ base: 'Gun Trips', hand: 'L' })
    expect(baseFormation('Gun Trips Rt (flipped)')).toEqual({ base: 'Gun Trips', hand: 'L' })
    expect(baseFormation('I Left')).toEqual({ base: 'I', hand: 'L' })
    expect(baseFormation('Gun Doubles')).toEqual({ base: 'Gun Doubles', hand: 'R' })
  })

  it('rebuilds a game script into families (accuracy report)', () => {
    const truthFamilies = new Set(SCRIPT.map((s) => { const t = offenseById(s)!; return `${baseFormation(t.formation).base}|${s.split(':')[2]}` }))
    const report: Record<string, unknown> = { truthFamilies: truthFamilies.size }
    for (const [name, noise] of [['clean', { sigma: 0.3, fps: 10, bias: 0.2, scale: 0, breaks: 0, missing: 0, speedVar: 0.05 }], ['film-like', {}]] as const) {
      let pur = 0, fams = 0, exact = 0
      for (const seed of [1, 2, 3]) {
        const { plays, truth } = season(noise, seed)
        const book = theirBook(plays)
        pur += purity(book, truth)
        fams += book.families.length
        exact += book.families.filter((f) => truthFamilies.has(f.key)).reduce((m, f) => m + f.reps.length, 0) / plays.length
      }
      report[name] = { purity: pur / 3, families: fams / 3, playsInCorrectlyNamedFamily: exact / 3 }
    }
    console.log('their playbook (20-play script, 7 true families):', JSON.stringify(report))
    expect((report.clean as { purity: number }).purity).toBeGreaterThan(0.8)
  }, 60_000)

  it('turns a family into a base play plus spin-offs', () => {
    const { plays } = season({ sigma: 0.3, fps: 10, bias: 0.2, scale: 0, breaks: 0, missing: 0, speedVar: 0.05 }, 1)
    const book = theirBook(plays)
    const f = book.families[0]
    let n = 0
    const out = familyToPlays(f, 'Eagles', () => `id${n++}`, 5)
    expect(out[0].id).toBe('id0')
    expect(out[0].tags).toContain('from-film')
    expect(out[0].name.startsWith('Eagles')).toBe(true)
    for (const v of out.slice(1)) expect(v.parentId).toBe('id0')
    expect(out[0].players.filter((p) => p.team === 'O').length).toBeGreaterThanOrEqual(9)
  }, 30_000)

  it('keeps coach tags over the AI and skips non-scrimmage plays', () => {
    const { plays } = season({ sigma: 0.3, fps: 10, bias: 0.2, scale: 0, breaks: 0, missing: 0, speedVar: 0.05 }, 2)
    plays[0].tags = { formation: 'Gun Trey Rt' }
    plays[1].tags = { playType: 'kick' }
    plays[2].suggestion = undefined
    const book = theirBook(plays)
    expect(book.skipped.map((s) => s.id).sort()).toEqual(['p1', 'p2'])
    expect(book.families.some((f) => f.formation === 'Gun Trey' && f.reps.some((r) => r.id === 'p0'))).toBe(true)
  }, 30_000)
})
