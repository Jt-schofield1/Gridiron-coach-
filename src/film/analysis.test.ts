import { describe, expect, it } from 'vitest'
import { FieldCalibration, invertH, mulH, type H3 } from './ai/homography'
import type { PlayField } from './ai/fieldreg'
import type { TeamLabel, TrackHistory } from './ai/types'
import { calibrationPlan, checkTaps, fieldPointsFor, fieldSource, fieldStatus, suggest, toPlaybookPlay, toTagged, topFormationBySituation, yardName } from './analysis'
import type { Calibration, FilmPlay } from './model'
import gtRaw from './ai/testdata/synth-2plays.json?raw'

const gt = JSON.parse(gtRaw) as {
  width: number
  height: number
  plays: { start: number; snapTime: number; end: number; formation: string; type: 'run' | 'pass'; ball: { x: number; y: number } }[]
  samples: { t: number; players: { gtId: string; team: string; field: { x: number; y: number } }[] }[]
  fieldToImage: H3
  calibration: { fieldPts: { x: number; y: number }[]; imagePts: { x: number; y: number }[] }
}

const taps = gt.calibration.imagePts.map((p) => ({ u: p.x / gt.width, v: p.y / gt.height }))

function calibration(): Calibration {
  const plan = calibrationPlan(30, 50)
  return { taps, field: fieldPointsFor(plan, 'hs'), labels: plan.map((p) => p.label), hashSpec: 'hs', t: 3, error: 0, at: 0 }
}

/** A perfect trace for one ground-truth play: boxes whose feet sit on each player's true field spot. */
function traceFor(i: number): FilmPlay {
  const play = gt.plays[i]
  const cal = new FieldCalibration(gt.calibration.imagePts, gt.calibration.fieldPts)
  const byId = new Map<string, TrackHistory>()
  const team = new Map<string, TeamLabel>()
  for (const s of gt.samples) {
    if (s.t < play.start || s.t > play.end) continue
    for (const p of s.players) {
      const foot = cal.toImage(p.field)
      const h = 40
      const box = { x: foot.x - 8, y: foot.y - h, w: 16, h, score: 0.9, cls: 'player' as const }
      if (!byId.has(p.gtId)) byId.set(p.gtId, { id: byId.size + 1, cls: 'player', points: [] })
      byId.get(p.gtId)!.points.push({ t: s.t, box })
      team.set(p.gtId, p.team === 'O' ? 'A' : p.team === 'D' ? 'B' : 'REF')
    }
  }
  const histories = [...byId.values()]
  const teams = [...byId.entries()].map(([gid, h]) => [h.id, team.get(gid)!] as [number, TeamLabel])
  return {
    id: `p${i}`, filmId: 'f', index: i,
    segment: { fileIndex: 0, start: play.start, end: play.end, snapTime: play.snapTime, confidence: 0.9, source: 'motion' },
    trace: { frameSize: { width: gt.width, height: gt.height }, teams, histories },
    tags: {}, drawings: [], updatedAt: 0,
  }
}

describe('calibration', () => {
  it('asks for two yard lines at both hashes, far hash first', () => {
    const plan = calibrationPlan(30, 50)
    expect(plan.map((p) => p.label)).toEqual(['30 yard line at the far hash', '30 yard line at the near hash', '50 yard line at the far hash', '50 yard line at the near hash'])
    expect(fieldPointsFor(plan, 'hs')).toEqual(gt.calibration.fieldPts.map((p) => ({ x: expect.closeTo(p.x, 2), y: p.y })))
    expect(calibrationPlan(70, 90)[0].label).toBe('30 yard line at the far hash')
    expect(yardName(70)).toBe('right 30')
  })

  it('accepts the ground-truth taps and rejects swapped or bunched ones', () => {
    const field = fieldPointsFor(calibrationPlan(30, 50), 'hs')
    expect(checkTaps(taps, field)).toBeNull()
    expect(checkTaps([taps[1], taps[0], taps[2], taps[3]], field)).toMatch(/swapped/)
    expect(checkTaps(taps.map((t) => ({ u: t.u * 0.01, v: t.v * 0.01 })), field)).toMatch(/too close/)
    expect(checkTaps(taps.slice(0, 3), field)).toMatch(/four/)
  })
})

describe('suggestions from a tracked play', () => {
  it('reads formation, run/pass, hash and field position (play 1: Gun Trips Rt pass, right hash, own 34)', () => {
    const s = suggest(traceFor(0), calibration())!
    expect(s.formation?.name).toBe('Gun Trips Rt')
    expect(s.playType?.type).toBe('pass')
    expect(s.hash).toBe('R')
    expect(s.yardLine).toBe(34)
    // the rebuilt play is the offense only (defenders are picked in the 3D sim), with a concept read
    expect(s.play?.players.filter((p) => p.team === 'O').length).toBe(11)
    expect(s.concept?.kind).toBe('pass')
  })

  it('play 2: I Right run from the middle at the 40', () => {
    const s = suggest(traceFor(1), calibration())!
    expect(s.formation?.name).toBe('I Right')
    expect(s.playType?.type).toBe('run')
    expect(s.hash).toBe('M')
    expect(s.yardLine).toBe(40)
  })

  it('adds pre-snap reads from the tracking: personnel, strength, backfield (ground truth: Gun Trips Rt and I Right)', () => {
    const a = suggest(traceFor(0), calibration())!
    expect(a.personnel?.code).toBe('11')
    expect(a.strength?.side).toBe('R')
    expect(a.backfield?.set).toMatch(/^gun-/)
    const b = suggest(traceFor(1), calibration())!
    expect(b.personnel?.code).toBe('21')
    expect(b.backfield?.set).toBe('i')
    // Confidence is a geometry score shown to the coach, never a claimed accuracy.
    for (const s of [a, b]) expect(s.personnel!.confidence).toBeLessThanOrEqual(0.85)
  })

  it('has nothing to suggest without a field map', () => {
    expect(suggest(traceFor(0), undefined)).toBeUndefined()
  })

  it('turns the rebuilt play into a playbook play tagged from-film, using the coach’s tags', () => {
    const fp = traceFor(0)
    fp.suggestion = suggest(fp, calibration())
    fp.tags = { formation: 'Trips Right', playType: 'pass' }
    const p = toPlaybookPlay(fp, { opponent: 'Hawks', date: '2026-10-02' }, 'new-id', 5)!
    expect(p.id).toBe('new-id')
    expect(p.tags).toEqual(['from-film', 'Hawks'])
    expect(p.formation).toBe('Trips Right')
    expect(p.name).toBe('Hawks Trips Right Pass (play 1)')
    expect(p.vs).toBeUndefined()
    expect(toPlaybookPlay({ ...fp, suggestion: undefined }, { opponent: '', date: '' }, 'x')).toBeNull()
  })
})

describe('tendency input', () => {
  it('only counts plays the coach tagged with down, distance and type', () => {
    const t = toTagged([
      { tags: { down: 1, distance: 10, playType: 'run', formation: 'I Right' } },
      { tags: { down: 3, distance: 8, playType: 'pass', formation: 'Gun Trips Rt', hash: 'R' } },
      { tags: { down: 3, distance: 7, playType: 'pass', formation: 'Gun Trips Rt' } },
      { tags: { down: 2, distance: 4 } },
      { tags: {} },
    ])
    expect(t).toHaveLength(3)
    expect(topFormationBySituation(t).get('3rd & long')).toBe('Gun Trips Rt')
    expect(topFormationBySituation(t).get('1st & long')).toBe('I Right')
  })
})

/** An automatic fit as the engine stores it: image -> field, with y off by `dy` yards (lines alone can't number themselves). */
function autoField(dy: number, o: Partial<PlayField> = {}): PlayField {
  const i2f = mulH([1, 0, 0, 0, 1, dy, 0, 0, 1], invertH(gt.fieldToImage))
  return { keys: [0, 2, 4, 6, 8, 10, 12, 14, 16, 18, 20].map((t) => ({ t, h: [...i2f], c: 0.95 })), confidence: 0.95, view: 'sideline', hashSpec: 'hs', ...o }
}

describe('suggestions from the automatic field fit (no setup by the coach)', () => {
  it('reads formation, run/pass and hash; field position stays unknown until a yard line is anchored', () => {
    const s = suggest({ ...traceFor(0), field: autoField(5) }, undefined)!
    expect(s.formation?.name).toBe('Gun Trips Rt')
    expect(s.playType?.type).toBe('pass')
    expect(s.hash).toBe('R')
    expect(s.yardLine).toBeUndefined()
    expect(s.warnings.join(' ')).not.toMatch(/hard to read/)
    const b = suggest({ ...traceFor(1), field: autoField(-5) }, undefined)!
    expect(b.formation?.name).toBe('I Right')
    expect(b.hash).toBe('M')
  })

  it('gives the yard line once the numbering is anchored', () => {
    expect(suggest({ ...traceFor(0), field: autoField(5, { anchor: -5 }) }, undefined)!.yardLine).toBe(34)
  })

  it('prefers the coach’s adjustment, then a confident fit, then the old setup, then a weak fit (flagged)', () => {
    const cal = calibration()
    expect(fieldStatus({ field: autoField(0) }, undefined)).toBe('found')
    expect(fieldStatus({ field: autoField(0, { confidence: 0.2, manual: true }) }, cal)).toBe('manual')
    expect(fieldStatus({ field: autoField(0, { confidence: 0.4 }) }, cal)).toBe('legacy')
    expect(fieldStatus({ field: autoField(0, { confidence: 0.4 }) }, undefined)).toBe('rough')
    expect(fieldStatus({ field: autoField(0, { confidence: 0.1 }) }, undefined)).toBe('missing')
    expect(fieldStatus({}, undefined)).toBe('missing')
    expect(fieldSource({ field: autoField(0, { keys: [] }) }, undefined)).toBeNull()
    const weak = suggest({ ...traceFor(0), field: autoField(0, { confidence: 0.4 }) }, undefined)!
    expect(weak.warnings[0]).toMatch(/hard to read/)
    expect(weak.formation?.name).toBe('Gun Trips Rt')
  })
})
