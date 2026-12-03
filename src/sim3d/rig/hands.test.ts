/**
 * Ball exchanges hand to hand: the timeline that says where the ball is (between body anchors) and
 * whose hands are on it. Checked on every library offense:
 *  - before the snap the center's hand is on the spotted ball (and an under-center QB's hands are under him);
 *  - an under-center snap reaches the QB's hands in 0.1–0.3 s, a shotgun snap flies into them;
 *  - a handoff is carried hand to hand into the back's pocket and arrives at the drawn exchange time;
 *  - the ball never teleports: every change of anchors happens where the previous blend ended.
 */
import { describe, expect, it } from 'vitest'
import type { DefenseCall, Play } from '../../playbook/model'
import { OFFENSE_CATALOG, offenseById } from '../../playbook/library/offense'
import { buildDefense } from '../../playbook/library/defense'
import { BALL_STRIDE, simulate, type SimResult } from '../sim'
import { bakeAnimTracks, CH, NCH } from './animTrack'
import { MESH_LEAD, findExchanges, newPlan, planAt, type Anchor, type BallPlan } from './hands'

const stamp = (p: Omit<Play, 'id' | 'createdAt' | 'updatedAt'>, id: string) => ({ ...p, id, createdAt: 0, updatedAt: 0 }) as Play
const DEF: DefenseCall = { front: '43-over', coverage: 'c3s', pressure: 'none' }

function run(id: string) {
  const o = stamp(offenseById(id)!, 'o')
  return simulate(o, stamp(buildDefense(DEF, o), 'd'))
}
const holderAt = (sim: SimResult, t: number) =>
  sim.ball[Math.round(Math.max(0, Math.min(sim.frameCount - 1, (t - sim.tStart) / sim.dt))) * BALL_STRIDE + 3]
const same = (a: Anchor, b: Anchor) => a.p === b.p && a.k === b.k

function timeline(sim: SimResult) {
  const xs = findExchanges(sim)
  const tr = bakeAnimTracks(sim)
  const chest = (i: number, t: number) => {
    const f = Math.round(Math.max(0, Math.min(tr.frames - 1, (t - sim.tStart) / sim.dt)))
    return tr.data[(f * tr.n + i) * NCH + CH.chest]
  }
  const plans: { t: number; p: BallPlan }[] = []
  for (let f = 0; f < sim.frameCount; f++) {
    const t = sim.tStart + f * sim.dt
    const p = planAt(xs, t, holderAt(sim, t), (i) => chest(i, t), newPlan())
    plans.push({ t, p: { ...p, from: { ...p.from }, to: { ...p.to }, grips: p.grips.map((g) => ({ ...g })) } })
  }
  return { xs, plans }
}

describe('hands on the ball', () => {
  it('I-right Power: center hand on the ball, under-center snap, ride into the pocket, tuck', () => {
    const sim = run('off:i-right:Power:R')
    const { xs, plans } = timeline(sim)
    const snap = xs.find((x) => x.kind === 'snap')!
    const give = xs.find((x) => x.kind === 'handoff')!
    expect(snap.gun).toBe(false)
    expect(snap.t1 - snap.t0).toBeGreaterThan(0.1)
    expect(snap.t1 - snap.t0).toBeLessThan(0.3)
    const at = (t: number) => plans.reduce((a, b) => (Math.abs(b.t - t) < Math.abs(a.t - t) ? b : a)).p
    // pre-snap
    const pre = at(-0.5)
    expect(pre.from.k).toBe('spot')
    expect(pre.grips.find((g) => g.p === snap.a)?.style).toBe('top')
    expect(pre.grips.find((g) => g.p === snap.b)?.style).toBe('stack')
    // mid-snap: from the spot into the QB's hands under center
    const mid = at((snap.t0 + snap.t1) / 2)
    expect(mid.from.k).toBe('spot')
    expect(mid.to).toEqual({ p: snap.b, k: 'under' })
    // the drawn handoff time is the exchange: the ball is in the back's belly then (sim.ts HANDOFF_REACH)
    const drawn = offenseById('off:i-right:Power:R')!.ballPath!.find((b) => b.kind === 'handoff')!.t
    expect(Math.abs(give.t1 - drawn)).toBeLessThan(0.04)
    const ride = at(give.t1 - 0.02)
    expect(ride.to).toEqual({ p: give.b, k: 'belly' })
    expect(ride.u).toBeGreaterThan(0.95)
    expect(ride.grips.find((g) => g.p === give.b)?.style).toBe('clamp')
    // the ride starts before the sim's exchange (QB extends the ball)
    expect(at(give.t0 - MESH_LEAD / 2).to.k).toBe('belly')
    // after the tuck nothing overrides the carrier's arm anchor
    const late = at(give.t1 + 1.2)
    expect(late.active ? late.to.k : 'carry').toBe('carry')
  })

  it('shotgun snap flies into the QB\'s hands at the chest', () => {
    const id = OFFENSE_CATALOG.find((e) => /gun/i.test(e.id) && /Inside Zone/.test(e.id))!.id
    const sim = run(id)
    const { xs, plans } = timeline(sim)
    const snap = xs.find((x) => x.kind === 'snap')!
    expect(snap.gun).toBe(true)
    const inAir = plans.filter((p) => p.t >= snap.t0 && p.t < snap.t1)
    expect(inAir.length).toBeGreaterThan(5)
    for (const { p } of inAir) expect(p.gunFlight).toBe(true)
    // the QB's hands come up to meet it before it arrives
    const last = inAir[inAir.length - 1].p
    expect(last.grips.find((g) => g.p === snap.b)?.w ?? 0).toBeGreaterThan(0.8)
  })

  it('every library offense: no teleporting ball, hands on it through every exchange', () => {
    const bad: string[] = []
    for (const e of OFFENSE_CATALOG) {
      const sim = run(e.id)
      const { xs, plans } = timeline(sim)
      if (!xs.some((x) => x.kind === 'snap')) { bad.push(`${e.id}: no snap`); continue }
      for (let k = 1; k < plans.length; k++) {
        const a = plans[k - 1].p, b = plans[k].p
        if (!a.active || !b.active || a.gunFlight || b.gunFlight) continue
        if (same(a.from, b.from) && same(a.to, b.to)) {
          // same blend: u moves smoothly (no jump bigger than a fast 0.1 s blend allows per frame)
          if (Math.abs(b.u - a.u) > 0.35) bad.push(`${e.id} t=${plans[k].t.toFixed(2)} u jump ${a.u.toFixed(2)}->${b.u.toFixed(2)}`)
          continue
        }
        // a new blend must start where the old one ended
        const endA = a.u > 0.9 ? a.to : a.u < 0.1 ? a.from : null
        const startB = b.u < 0.1 ? b.from : b.u > 0.9 ? b.to : null
        if (!endA || !startB || !same(endA, startB)) bad.push(`${e.id} t=${plans[k].t.toFixed(2)} ${a.from.k}>${a.to.k}@${a.u.toFixed(2)} then ${b.from.k}>${b.to.k}@${b.u.toFixed(2)}`)
      }
    }
    expect(bad).toEqual([])
  }, 120_000) // simulates and bakes every library play (like fidelity.test.ts); CI runners are ~4x slower
})

describe('hands on the ball: pitches, catches, breakups', () => {
  const runCov = (id: string, coverage: string) => {
    const o = stamp(offenseById(id)!, 'o')
    return simulate(o, stamp(buildDefense({ ...DEF, coverage }, o), 'd'), { contested: true, progression: false })
  }
  const plansOf = (sim: SimResult) => timeline(sim)
  const near = (plans: { t: number; p: BallPlan }[], t: number) => plans.reduce((a, b) => (Math.abs(b.t - t) < Math.abs(a.t - t) ? b : a)).p

  it('toss: two hands swing it out, it flies into the back\'s hands, he tucks it', () => {
    const sim = run('off:i-right:Toss:R')
    const { xs, plans } = plansOf(sim)
    const p = xs.find((x) => x.kind === 'pitch')!
    expect(p.done).toBe(true)
    const wind = near(plans, p.t0 - 0.05)
    expect(wind.to).toMatchObject({ p: p.a, k: 'toss', o: p.b })
    expect(wind.grips.find((g) => g.p === p.a)?.style).toBe('sides')
    const air = near(plans, (p.t0 + p.t1) / 2)
    expect(air.gunFlight).toBe(true)
    expect(air.to).toEqual({ p: p.b, k: 'hands', o: undefined })
    // the back's hands are set for it just before it gets there, on his catch spot
    const late = near(plans, p.t1 - 0.04).grips.find((g) => g.p === p.b)!
    expect(late.w).toBeGreaterThan(0.8)
    expect(late.at).toEqual({ p: p.b, k: 'hands' })
    expect(near(plans, p.t1 + 0.2).to).toEqual({ p: p.b, k: 'carry', o: undefined })
  })

  it('a caught pass ends in the receiver\'s hands, then the tuck', () => {
    const sim = run('off:gun-doubles:Four Verts:R')
    const { xs, plans } = plansOf(sim)
    const c = xs.find((x) => x.kind === 'pass')!
    expect(c.done).toBe(true)
    const pre = near(plans, c.t1 - 0.05)
    expect(pre.gunFlight).toBe(true)
    expect(pre.to.k).toBe('hands')
    expect(pre.grips.find((g) => g.p === c.b)?.w ?? 0).toBeGreaterThan(0.9)
    expect(near(plans, c.t1 + 0.3).to.k).toBe('carry')
  })

  it('a broken-up pass: the defender\'s hand goes through the ball, the receiver\'s hands are up', () => {
    const sim = runCov('off:gun-doubles:Dagger:R', 'c3s')
    const { xs, plans } = plansOf(sim)
    const bu = xs.find((x) => x.kind === 'breakup')!
    expect(bu).toBeTruthy()
    expect(sim.players[bu.a].team).toBe('D')
    expect(xs.find((x) => x.kind === 'pass')!.done).toBe(false)
    const at = near(plans, bu.t1 - 0.03)
    expect(at.grips.find((g) => g.p === bu.a)?.style).toBe('swat')
    expect(at.grips.find((g) => g.p === bu.a)!.w).toBeGreaterThan(0.8)
    expect(at.grips.find((g) => g.p === bu.b)?.at?.k).toBe('hands')
  })

  it('an interception goes into the defender\'s hands', () => {
    const sim = runCov('off:gun-trey-rt:Smash:R', 'c2m')
    const { xs, plans } = plansOf(sim)
    const c = xs.find((x) => x.kind === 'pass')!
    expect(c.done).toBe(true)
    expect(sim.players[c.b].team).toBe('D')
    expect(near(plans, c.t1 - 0.05).to).toEqual({ p: c.b, k: 'hands', o: undefined })
  })
})
