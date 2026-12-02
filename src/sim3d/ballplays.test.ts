/**
 * Plays on the ball and pre-snap adjustments:
 *  - a defender at the spot when a pass arrives breaks it up (or, undercutting it, intercepts and returns it);
 *  - a dead ball falls and bounces instead of appearing on the turf;
 *  - rule defenses re-align to pre-snap motion (off-ball defenders only, linemen stay in their stance).
 */
import { describe, expect, it } from 'vitest'
import type { DefenseCall, Play } from '../playbook/model'
import { OFFENSE_CATALOG, offenseById } from '../playbook/library/offense'
import { buildDefense } from '../playbook/library/defense'
import { BALL_STRIDE, CONTEST_R, STRIDE, simulate } from './sim'

const stamp = (p: Omit<Play, 'id' | 'createdAt' | 'updatedAt'>, id: string) => ({ ...p, id, createdAt: 0, updatedAt: 0 }) as Play
const run = (o: Omit<Play, 'id' | 'createdAt' | 'updatedAt'>, coverage = 'c3s', contested = true) => {
  const off = stamp(o, 'o')
  const def: DefenseCall = { front: '43-over', coverage, pressure: 'none' }
  return simulate(off, stamp(buildDefense(def, off), 'd'), { contested, progression: !contested })
}
const pos = (sim: ReturnType<typeof simulate>, i: number, t: number) => {
  const f = Math.round((t - sim.tStart) / sim.dt), n = sim.players.length
  return { x: sim.frames[(f * n + i) * STRIDE], y: sim.frames[(f * n + i) * STRIDE + 1] }
}

describe('plays on the ball (contested catches: an opt-in sim option)', () => {
  it('off by default: a play runs as drawn, nobody breaks up a pass', () => {
    for (const e of OFFENSE_CATALOG) {
      const sim = run(offenseById(e.id)!, 'c3s', false)
      expect(sim.events.some((x) => x.kind === 'breakup' || x.kind === 'interception')).toBe(false)
    }
  }, 60_000)

  it('a defender at the catch point breaks it up: incomplete, the ball pops off and falls to the turf', () => {
    const sim = run(offenseById('off:gun-doubles:Dagger:R')!, 'c3s')
    const bu = sim.events.find((e) => e.kind === 'breakup')!
    expect(bu).toBeTruthy()
    expect(sim.result.kind).toBe('incomplete')
    expect(sim.players[bu.a!].team).toBe('D')
    const d = pos(sim, bu.a!, bu.t)
    expect(Math.hypot(d.x - bu.at!.x, d.y - bu.at!.y)).toBeLessThan(CONTEST_R + 0.15)
    // the ball goes up off his hand, then comes down and stays on the ground
    const zAt = (t: number) => sim.ball[Math.round((t - sim.tStart) / sim.dt) * BALL_STRIDE + 2]
    expect(zAt(bu.t + 0.15)).toBeGreaterThan(zAt(bu.t))
    let landed = -1
    for (let t = bu.t; t < sim.tEnd; t += sim.dt) { expect(zAt(t)).toBeGreaterThanOrEqual(0.119); if (landed < 0 && zAt(t) <= 0.121) landed = t }
    expect(landed - bu.t).toBeGreaterThan(0.2)
    expect(landed - bu.t).toBeLessThan(1.4)
  })

  it('an undercut throw is intercepted and returned the other way', () => {
    const sim = run(offenseById('off:gun-trey-rt:Smash:R')!, 'c2m')
    const pick = sim.events.find((e) => e.kind === 'interception')!
    expect(pick).toBeTruthy()
    expect(sim.result.kind).toBe('interception')
    const f = Math.round((pick.t + 0.1 - sim.tStart) / sim.dt)
    expect(sim.ball[f * BALL_STRIDE + 3]).toBe(pick.a)
    // he runs it back toward the offense's goal line
    expect(pos(sim, pick.a!, pick.t + 1.5).y).toBeLessThan(pos(sim, pick.a!, pick.t).y - 3)
    // and nobody runs through him on the return
    for (let t = pick.t; t < sim.tEnd; t += sim.dt) for (let i = 0; i < sim.players.length; i++) {
      if (i === pick.a) continue
      const a = pos(sim, i, t), b = pos(sim, pick.a!, t)
      expect(Math.hypot(a.x - b.x, a.y - b.y)).toBeGreaterThan(0.45)
    }
  })

  it('library-wide: contested throws are the exception', () => {
    let passes = 0, contested = 0, picks = 0
    for (const cov of ['c3s', 'c1r', 'c2', 'c4', 'c0', 'c2m']) for (const e of OFFENSE_CATALOG) {
      const sim = run(offenseById(e.id)!, cov)
      if (!sim.events.some((x) => x.kind === 'pass')) continue
      passes++
      if (sim.events.some((x) => x.kind === 'breakup' || x.kind === 'interception')) contested++
      if (sim.result.kind === 'interception') picks++
    }
    expect(contested).toBeGreaterThan(0)
    expect(contested / passes).toBeLessThan(0.15) // NFL: ~10 % of throws are defended
    expect(picks / passes).toBeLessThan(0.04)
  }, 120_000)
})

describe('defense vs pre-snap motion', () => {
  // the Z goes in motion all the way across the formation
  const base = offenseById('off:gun-doubles:Four Verts:R')!
  const motion = { ...base, players: base.players.map((p) => p.id === 'Z' ? { ...p, actions: [{ kind: 'motion' as const, path: [{ x: -10, y: p.at.y }], t0: -2.6, speed: 5 }, ...p.actions] } : p) }

  it('off-ball defenders re-align by rule while he moves; the line stays in its stance', () => {
    const sim = run(motion, 'c3s')
    const still = run(base, 'c3s')
    const moved = sim.players.map((p, i) => ({ p, d: Math.hypot(pos(sim, i, 0).x - pos(sim, i, sim.tStart).x, pos(sim, i, 0).y - pos(sim, i, sim.tStart).y) }))
    const D = moved.filter((m) => m.p.team === 'D')
    expect(D.filter((m) => m.d > 1).length).toBeGreaterThanOrEqual(2) // the motion side's corner / overhang move
    for (const m of D) if (['DE', 'DT', 'NT'].includes(m.p.pos)) expect(m.d).toBeLessThan(0.05)
    // without motion nobody moves before the snap
    for (let i = 0; i < still.players.length; i++) if (still.players[i].team === 'D') {
      expect(Math.hypot(pos(still, i, 0).x - pos(still, i, still.tStart).x, pos(still, i, 0).y - pos(still, i, still.tStart).y)).toBeLessThan(0.05)
    }
    // nobody skates: pre-snap speeds stay within a shuffle / run
    for (let f = 1; f < Math.round(-sim.tStart / sim.dt); f++) for (let i = 0; i < sim.players.length; i++) {
      const n = sim.players.length
      const v = Math.hypot(sim.frames[(f * n + i) * STRIDE] - sim.frames[((f - 1) * n + i) * STRIDE], sim.frames[(f * n + i) * STRIDE + 1] - sim.frames[((f - 1) * n + i) * STRIDE + 1]) / sim.dt
      expect(v).toBeLessThan(9.5)
    }
  })
})

describe('the QB reads the defense (progression)', () => {
  const reads = (id: string, coverage: string) => {
    const sim = run(offenseById(id)!, coverage, false)
    const looks = sim.events.filter((e) => e.kind === 'read')
    return { sim, ids: looks.map((e) => sim.players[e.b!].id), target: sim.players[sim.events.find((e) => e.kind === 'pass')!.b!].id }
  }
  it('Curl/Flat: the curl/flat defender takes the curl in Cover 3 (throw the flat); Cover 2 leaves the curl open', () => {
    const c3 = reads('off:gun-doubles:Curl-Flat:R', 'c3s')
    const c2 = reads('off:gun-doubles:Curl-Flat:R', 'c2')
    expect(c3.ids.length).toBeGreaterThan(1)
    expect(c3.target).not.toBe(c3.ids[0])
    expect(c2.ids).toEqual([c2.target])
  })
  it('the throw goes to the read he saw open, on time, and every look is recorded in order', () => {
    for (const e of OFFENSE_CATALOG) {
      const sim = run(offenseById(e.id)!, 'c3s', false)
      const pass = sim.events.find((x) => x.kind === 'pass')
      const looks = sim.events.filter((x) => x.kind === 'read')
      if (!pass || !looks.length) continue
      expect(looks.map((l) => l.step)).toEqual([...looks.map((l) => l.step)].sort((a, b) => (a ?? 0) - (b ?? 0)))
      const last = looks[looks.length - 1]
      expect(last.b).toBe(pass.b)
      expect(last.open).toBe(true)
      for (const l of looks.slice(0, -1)) expect(l.open).toBe(false)
      const drawn = sim.offense.ballPath!.find((b) => b.kind === 'pass')!.t
      expect(looks[0].t).toBeCloseTo(drawn, 1)
      expect(pass.t - looks[0].t).toBeLessThan(0.5 * looks.length + 0.05)
    }
  })
  it('without a progression (coach-drawn plays) he throws to the drawn receiver at the drawn time', () => {
    const base = offenseById('off:gun-doubles:Curl-Flat:R')!
    const drawn = { ...base, ballPath: base.ballPath!.map((b) => ({ ...b, reads: undefined })) }
    const sim = run(drawn, 'c3s', false)
    const pass = sim.events.find((x) => x.kind === 'pass')!
    const bp = drawn.ballPath.find((b) => b.kind === 'pass')!
    expect(sim.players[pass.b!].id).toBe(bp.to)
    expect(pass.t).toBeCloseTo(bp.t, 1)
  })
})

describe('long runs finish', () => {
  it('a runner in the open is not stopped by the clock: every library play vs every coverage ends in a tackle, score, incompletion or out of bounds', () => {
    const left: string[] = []
    for (const e of OFFENSE_CATALOG) for (const c of ['c0', 'c1r', 'c2', 'c3s', 'c4', 'c2m']) {
      const sim = run(offenseById(e.id)!, c, false)
      if (sim.result.kind === 'time') left.push(`${e.id} ${c}`)
    }
    expect(left).toEqual([])
  }, 300_000)
})
