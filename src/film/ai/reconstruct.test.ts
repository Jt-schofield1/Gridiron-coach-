import { describe, expect, it } from 'vitest'
import { DEFENSE_FRONTS, OFFENSE_FORMATIONS } from '../../playbook/formations'
import type { Vec } from '../../playbook/model'
import { fromPlayCoords } from './homography'
import { guessRunPass, matchFormation, mirrorName, positionAt, reconstructPlay, simplify, templatesFrom, type FieldTrack } from './reconstruct'

function rng(seed: number) {
  let s = seed >>> 0
  return () => ((s = (s * 1664525 + 1013904223) >>> 0) / 2 ** 32 - 0.5)
}

/**
 * Simulate tracked players in FIELD coordinates: formation at the snap, then
 * each player moves along `move(id, pos, at, dt)` (play coords) for 4 s at 5 fps.
 */
function simulate(opts: {
  formation: string
  front: string
  ball: { x: number; y: number }
  attack: 1 | -1
  offenseTeam: 'A' | 'B'
  mirror?: boolean
  move: (id: string, at: Vec, dt: number) => Vec
  noise?: number
}): FieldTrack[] {
  const r = rng(9)
  const n = opts.noise ?? 0.3
  const tracks: FieldTrack[] = []
  let id = 1
  const add = (team: 'A' | 'B', at: Vec, mover: (dt: number) => Vec) => {
    const pts = []
    for (let k = -5; k <= 20; k++) {
      const dt = k / 5
      const v = dt <= 0 ? at : mover(dt)
      pts.push({ t: 10 + dt, p: fromPlayCoords({ x: v.x + r() * n, y: v.y + r() * n }, opts.ball, opts.attack) })
    }
    tracks.push({ id: id++, team, pts })
  }
  const defTeam = opts.offenseTeam === 'A' ? 'B' : 'A'
  for (const p of OFFENSE_FORMATIONS[opts.formation]()) {
    const at = opts.mirror ? { x: -p.at.x, y: p.at.y } : p.at
    add(opts.offenseTeam, at, (dt) => opts.move(p.id, at, dt))
  }
  for (const p of DEFENSE_FRONTS[opts.front]()) add(defTeam, p.at, (dt) => ({ x: p.at.x, y: p.at.y - (p.pos.startsWith('D') || p.pos === 'NT' ? dt * 0.5 : -dt) }))
  tracks.push({ id: 99, team: 'REF', pts: [{ t: 10, p: { x: 0, y: 0 } }] })
  return tracks
}

const OL = new Set(['LT', 'LG', 'C', 'RG', 'RT'])
const passMove = (id: string, at: Vec, dt: number): Vec => {
  if (OL.has(id)) return { x: at.x, y: at.y - Math.min(dt, 1.2) * 1.3 } // pass set
  if (id === 'QB') return { x: at.x, y: at.y - Math.min(dt, 1) * 2 }
  if (id === 'RB') return { x: at.x + dt * 0.5, y: at.y }
  return { x: at.x, y: at.y + dt * 5 } // verticals
}
const runMove = (id: string, at: Vec, dt: number): Vec => {
  if (OL.has(id)) return { x: at.x + dt * 0.4, y: at.y + Math.min(dt, 1.5) * 1.5 } // drive block
  if (id === 'RB') return { x: at.x + dt * 0.6, y: at.y + dt * 4 }
  if (id === 'QB') return { x: at.x, y: at.y }
  return { x: at.x, y: at.y + Math.min(dt, 1) * 3 } // stalk
}

describe('formation matching', () => {
  it('identifies a clean formation, and its mirror', () => {
    const t = templatesFrom()
    const trips = OFFENSE_FORMATIONS['Gun Trips Rt']().map((p) => p.at)
    expect(matchFormation(trips, t)[0].name).toBe('Gun Trips Rt')
    const lt = trips.map((v) => ({ x: -v.x, y: v.y }))
    const m = matchFormation(lt, t)[0]
    expect(m.name).toBe('Gun Trips Lt')
    expect(m.mirrored).toBe(true)
    expect(mirrorName('I Right')).toBe('I Left')
    expect(mirrorName('Double Wing')).toBe('Double Wing (flipped)')
  })

  it('tolerates noise and a missing (undetected) player', () => {
    const r = rng(4)
    const pts = OFFENSE_FORMATIONS['I Right']().map((p) => ({ x: p.at.x + r() * 1.2, y: p.at.y + r() * 0.8 })).slice(0, 10)
    const res = matchFormation(pts, templatesFrom())
    expect(res[0].name).toBe('I Right')
    expect(res[0].confidence).toBeGreaterThan(res[1].confidence)
  })

  it('includes playbook plays as templates', () => {
    const custom = { id: 'p1', formation: 'Bunch Rt', side: 'O' as const, players: OFFENSE_FORMATIONS['Gun Doubles']().map((p) => (['H', 'Y', 'Z'].includes(p.id) ? { ...p, at: { x: 10 + (p.id === 'Z' ? 2 : 0), y: p.id === 'Y' ? -1 : -2.5 } } : p)) }
    const pts = custom.players.map((p) => p.at)
    const res = matchFormation(pts, templatesFrom([custom]))
    expect(res[0].name).toBe('Bunch Rt')
    expect(res[0].playId).toBe('p1')
  })
})

describe('reconstructPlay', () => {
  it('rebuilds a pass play: offense going toward the 0, ball on the right hash', () => {
    const tracks = simulate({ formation: 'Gun Trips Rt', front: '4-3 Over', ball: { x: 8.9, y: 42 }, attack: -1, offenseTeam: 'B', move: passMove })
    const r = reconstructPlay(tracks, { snapTime: 10, now: 1 })
    expect(r.offenseTeam).toBe('B')
    expect(r.attack).toBe(-1)
    expect(r.los).toBeCloseTo(42, 0)
    expect(Math.abs(r.ball.x - 8.9)).toBeLessThan(1)
    expect(r.formations[0].name).toBe('Gun Trips Rt')
    expect(r.fronts[0].name).toBe('4-3 Over')
    expect(r.runPass.type).toBe('pass')
    const z = r.offense.players.find((p) => p.id === 'Z')!
    expect(z.at.x).toBeGreaterThan(17)
    expect(z.actions[0].kind).toBe('route')
    expect(z.actions[0].path.at(-1)!.y).toBeGreaterThan(15)
    expect(r.offense.players.find((p) => p.id === 'LT')!.actions[0].kind).toBe('block')
    expect(r.offense.players.filter((p) => p.team === 'O')).toHaveLength(11)
    expect(r.offense.type).toBe('pass')
    expect(r.defense.vs).toBe(r.offense.id)
  })

  it('rebuilds a run play and finds the ball carrier', () => {
    const tracks = simulate({ formation: 'I Right', front: '4-3 Over', ball: { x: -8.9, y: 65 }, attack: 1, offenseTeam: 'A', move: runMove })
    const r = reconstructPlay(tracks, { snapTime: 10, now: 2 })
    expect(r.formations[0].name).toBe('I Right')
    expect(r.runPass.type).toBe('run')
    const rb = r.offense.players.find((p) => p.id === 'RB')!
    expect(rb.actions[0].kind).toBe('run')
    expect(r.offense.ballPath?.some((b) => b.kind === 'handoff' && b.to === 'RB')).toBe(true)
  })
})

describe('helpers', () => {
  it('positionAt interpolates and respects slack', () => {
    const tr: FieldTrack = { id: 1, team: 'A', pts: [{ t: 0, p: { x: 0, y: 0 } }, { t: 1, p: { x: 2, y: 4 } }] }
    expect(positionAt(tr, 0.5)).toEqual({ x: 1, y: 2 })
    expect(positionAt(tr, 3)).toBeNull()
  })
  it('simplify keeps corners, drops collinear points', () => {
    const pts = [{ x: 0, y: 0 }, { x: 0, y: 1 }, { x: 0, y: 2 }, { x: 0, y: 5 }, { x: 3, y: 8 }, { x: 6, y: 11 }]
    expect(simplify(pts, 0.1)).toEqual([{ x: 0, y: 0 }, { x: 0, y: 5 }, { x: 6, y: 11 }])
  })
  it('guessRunPass on minimal paths', () => {
    const back = [[{ dt: 0, p: { x: 0, y: 0 } }, { dt: 1.5, p: { x: 0, y: -1.5 } }]]
    const deep = [[{ dt: 0, p: { x: 10, y: 0 } }, { dt: 2.5, p: { x: 10, y: 13 } }]]
    expect(guessRunPass(back, deep).type).toBe('pass')
    const fwd = [[{ dt: 0, p: { x: 0, y: 0 } }, { dt: 1.5, p: { x: 0, y: 2 } }]]
    const short = [[{ dt: 0, p: { x: 10, y: 0 } }, { dt: 2.5, p: { x: 10, y: 3 } }]]
    expect(guessRunPass(fwd, short).type).toBe('run')
  })
})
