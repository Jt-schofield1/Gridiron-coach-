import { describe, expect, it } from 'vitest'
import { OFFENSE_FORMATIONS } from '../../playbook/formations'
import type { Vec } from '../../playbook/model'
import { inferAlignment, inferMotion, type PathSample } from './infer'

const spots = (name: string, jitter = 0): Vec[] => OFFENSE_FORMATIONS[name]().map((p, i) => ({ x: p.at.x + (i % 2 ? jitter : -jitter), y: p.at.y }))
const mirror = (v: Vec[]): Vec[] => v.map((p) => ({ x: -p.x, y: p.y }))

describe('alignment from player spots', () => {
  it.each([
    ['Gun Trips Rt', '11', 'R', 'gun-l'],
    // The built-in Doubles has its Y flexed out 12 yd: from spots alone that's a slot, so 10 personnel.
    ['Gun Doubles', '10', undefined, 'gun-r'],
    ['I Right', '21', 'R', 'i'],
    ['Pistol Ace', '11', 'R', 'pistol'],
    ['Empty Trey', '01', 'R', 'empty'],
  ])('%s -> %s personnel, strength %s, %s', (name, personnel, strength, backfield) => {
    const a = inferAlignment(spots(name))
    expect(a.personnel?.code).toBe(personnel)
    expect(a.strength?.side).toBe(strength)
    expect(a.backfield?.set).toBe(backfield)
    expect(a.personnel!.confidence).toBeGreaterThan(0.5)
  })

  it('mirrors cleanly', () => {
    const a = inferAlignment(mirror(spots('Gun Trips Rt')))
    expect(a.strength?.side).toBe('L')
    expect(a.backfield?.set).toBe('gun-r')
  })

  it('small tracking jitter does not change the read', () => {
    expect(inferAlignment(spots('I Right', 0.3)).personnel?.code).toBe('21')
  })

  it('wings lower the confidence and say so', () => {
    const a = inferAlignment(spots('Wing T Rt'))
    expect(a.personnel?.detail).toMatch(/wing/)
    expect(a.personnel!.confidence).toBeLessThan(inferAlignment(spots('I Right')).personnel!.confidence)
  })

  it('missing players lower confidence; too few gives no personnel guess', () => {
    const ten = spots('Gun Trips Rt').slice(0, 10)
    expect(inferAlignment(ten).personnel!.confidence).toBeLessThan(inferAlignment(spots('Gun Trips Rt')).personnel!.confidence)
    expect(inferAlignment(spots('Gun Trips Rt').slice(0, 7)).personnel).toBeUndefined()
  })
})

/** A still player at `p` sampled every 0.2 s from t0 to t1. */
const still = (p: Vec, t0 = 0, t1 = 6): PathSample[] => Array.from({ length: Math.round((t1 - t0) / 0.2) + 1 }, (_, i) => ({ t: t0 + i * 0.2, p }))
/** Moves along waypoints (time, x, y), linear between them. */
const path = (wps: [number, number, number][], t1 = 6): PathSample[] => {
  const out: PathSample[] = []
  for (let t = 0; t <= t1 + 1e-9; t += 0.2) {
    let k = 0
    while (k < wps.length - 1 && wps[k + 1][0] <= t) k++
    const a = wps[k]
    const b = wps[Math.min(k + 1, wps.length - 1)]
    const u = b[0] > a[0] ? Math.min(1, Math.max(0, (t - a[0]) / (b[0] - a[0]))) : 0
    out.push({ t, p: { x: a[1] + u * (b[1] - a[1]), y: a[2] + u * (b[2] - a[2]) } })
  }
  return out
}
const team = (moving: PathSample[][]) => [...spots('Gun Trips Rt').slice(0, 9).map((p) => still(p)), ...moving]

describe('motion from pre-snap tracks (snap at 5 s)', () => {
  it('jet: fast across, still moving at the snap', () => {
    const m = inferMotion(team([path([[0, 14, -1.5], [3.5, 14, -1.5], [5, 4, -2], [6, -4, -2]])]), 5)
    expect(m).toMatchObject({ kind: 'jet', to: 'L' })
  })
  it('orbit: loops behind the QB, moving at the snap', () => {
    const m = inferMotion(team([path([[0, -12, -1.5], [3, -12, -1.5], [4.2, -5, -5], [5, 1, -6.5], [6, 5, -5]])]), 5)
    expect(m).toMatchObject({ kind: 'orbit', to: 'R' })
  })
  it('across: crosses the formation and sets', () => {
    const m = inferMotion(team([path([[0, -12, -1], [2, -12, -1], [3.6, 8, -1], [6, 8, -1]])]), 5)
    expect(m).toMatchObject({ kind: 'across', to: 'R' })
  })
  it('return: goes and comes back', () => {
    const m = inferMotion(team([path([[0, 14, -1.5], [2, 14, -1.5], [3, 7, -1.5], [4.2, 14, -1.5], [6, 14, -1.5]])]), 5)
    expect(m?.kind).toBe('return')
    expect(m?.to).toBe('R')
  })
  it('shift: several players reset', () => {
    const m = inferMotion(team([path([[0, 14, -1.5], [2, 14, -1.5], [3, 8, -1.5], [6, 8, -1.5]]), path([[0, -20, -1], [2, -20, -1], [3, -14, -1], [6, -14, -1]])]), 5)
    expect(m?.kind).toBe('shift')
  })
  it('none when nobody moves', () => {
    const m = inferMotion(team([still({ x: 14, y: -1.5 })]), 5)
    expect(m?.kind).toBe('none')
    expect(m!.confidence).toBeLessThan(0.75)
  })
  it('declines to guess without enough pre-snap tracking', () => {
    expect(inferMotion(team([still({ x: 14, y: -1.5 })]).map((p) => p.filter((s) => s.t >= 4.4)), 5)).toBeNull()
    expect(inferMotion([still({ x: 1, y: 1 })], 5)).toBeNull()
  })
})
