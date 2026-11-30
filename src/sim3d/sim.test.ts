import { describe, expect, it } from 'vitest'
import { starterPlays } from '../playbook/formations'
import type { Play, PlayPlayer } from '../playbook/model'
import { buildPoly, cornerSpeedCap, sampleAt, tangentAt } from './path'
import { BALL_STRIDE, FLAG, STRIDE, findTackler, samplePlayer, simulate } from './sim'

const stamp = (p: Omit<Play, 'id' | 'createdAt' | 'updatedAt'>, id: string): Play => ({ ...p, id, createdAt: 0, updatedAt: 0 })
const plays = () => starterPlays('spread', '43').map((p, i) => stamp(p, 'p' + i))

describe('path sampling', () => {
  it('sharp polylines have exact arc length and linear samples', () => {
    const poly = buildPoly({ x: 0, y: 0 }, [{ x: 0, y: 5 }, { x: 3, y: 9 }], 'sharp')
    expect(poly.length).toBeCloseTo(10, 6)
    expect(sampleAt(poly, 2.5)).toEqual({ x: 0, y: 2.5 })
    const p = sampleAt(poly, 7.5)
    expect(p.x).toBeCloseTo(1.5, 6)
    expect(p.y).toBeCloseTo(7, 6)
    expect(sampleAt(poly, -3)).toEqual({ x: 0, y: 0 })
    expect(sampleAt(poly, 99)).toEqual({ x: 3, y: 9 })
    expect(poly.corners).toHaveLength(1)
    expect(poly.corners[0].angle).toBeCloseTo(Math.atan2(3, 4), 6)
  })

  it('tangent points along the segment', () => {
    const poly = buildPoly({ x: 0, y: 0 }, [{ x: 4, y: 0 }], 'sharp')
    const tg = tangentAt(poly, 2)
    expect(tg.x).toBeCloseTo(1)
    expect(tg.y).toBeCloseTo(0)
  })

  it('curves pass through every control point and are smooth', () => {
    const ctrl = [{ x: 1, y: -1 }, { x: 1.5, y: 4 }, { x: 2, y: 12 }]
    const poly = buildPoly({ x: -1.5, y: -5 }, ctrl, 'curve')
    for (const c of ctrl) expect(poly.pts.some((p) => Math.hypot(p.x - c.x, p.y - c.y) < 1e-9)).toBe(true)
    // longer than the straight chord, shorter than the control polygon * 1.2
    const chord = Math.hypot(2 + 1.5, 12 + 5)
    expect(poly.length).toBeGreaterThan(chord)
    expect(poly.length).toBeLessThan(chord * 1.2)
    expect(poly.corners).toHaveLength(0)
  })

  it('runners brake into sharp cuts', () => {
    const poly = buildPoly({ x: 0, y: 0 }, [{ x: 0, y: 10 }, { x: 10, y: 10 }], 'sharp')
    expect(cornerSpeedCap(poly, 0, 7.5, 12)).toBe(7.5)
    const atCut = cornerSpeedCap(poly, 10, 7.5, 12)
    expect(atCut).toBeLessThan(5)
    expect(atCut).toBeGreaterThan(2)
  })
})

describe('simulation stepper', () => {
  it('is deterministic: same input gives a bit-identical replay', () => {
    const [iz, , cov] = plays()
    const a = simulate(iz, cov)
    const b = simulate(structuredClone(iz), structuredClone(cov))
    expect(a.frameCount).toBe(b.frameCount)
    expect(Buffer.from(a.frames.buffer).equals(Buffer.from(b.frames.buffer))).toBe(true)
    expect(Buffer.from(a.ball.buffer).equals(Buffer.from(b.ball.buffer))).toBe(true)
    expect(a.events).toEqual(b.events)
  })

  it('produces 22 players and consistent buffers', () => {
    const [iz, , cov] = plays()
    const s = simulate(iz, cov)
    expect(s.players).toHaveLength(22)
    expect(s.frames.length).toBe(s.frameCount * 22 * STRIDE)
    expect(s.ball.length).toBe(s.frameCount * BALL_STRIDE)
    expect(s.tStart).toBeLessThan(0)
    for (const v of s.frames) expect(Number.isFinite(v)).toBe(true)
  })

  it('players start in their alignment and route runners follow their path', () => {
    const [, slant, cov] = plays()
    const s = simulate(slant, cov)
    const x = s.players.findIndex((p) => p.key === 'O:X')
    const start = samplePlayer(s, x, s.tStart)
    expect(start.x).toBeCloseTo(-20)
    expect(start.y).toBeCloseTo(-1)
    expect(start.flags & FLAG.stance).toBeTruthy()
    // stem: at t=0.5 the X is still running straight up the stem (x unchanged)
    const stem = samplePlayer(s, x, 0.5)
    expect(stem.x).toBeCloseTo(-20, 3)
    expect(stem.y).toBeGreaterThan(-1)
  })

  it('runs the ball path: snap, handoff, then a tackle', () => {
    const [iz, , cov] = plays()
    const s = simulate(iz, cov)
    const kinds = s.events.map((e) => e.kind)
    expect(kinds.indexOf('snap')).toBeLessThan(kinds.indexOf('handoff'))
    expect(s.tackle).toBeDefined()
    expect(s.players[s.tackle!.carrier].id).toBe('RB')
    expect(s.players[s.tackle!.tackler].team).toBe('D')
    expect(s.result.kind).toBe('tackle')
  })

  it('throws a pass with a ball arc and the receiver catches it', () => {
    const [, slant, cov] = plays()
    const s = simulate(slant, cov)
    const pass = s.events.find((e) => e.kind === 'pass')!
    const caught = s.events.find((e) => e.kind === 'catch')!
    expect(pass).toBeDefined()
    expect(caught).toBeDefined()
    // ball is above hand height at the middle of the flight
    const mid = Math.round(((pass.t + caught.t) / 2 - s.tStart) / s.dt)
    expect(s.ball[mid * BALL_STRIDE + 2]).toBeGreaterThan(1.4)
    expect(s.ball[mid * BALL_STRIDE + 3]).toBe(-1)
  })

  it('pre-snap motion happens before the snap', () => {
    const [, slant, cov] = plays()
    const h = slant.players.find((p) => p.id === 'H')!
    h.actions = [{ kind: 'motion', path: [{ x: 4, y: -1.5 }] }, ...h.actions]
    const s = simulate(slant, cov)
    const hi = s.players.findIndex((p) => p.key === 'O:H')
    const motion = s.events.find((e) => e.kind === 'motion')!
    expect(motion.t).toBeLessThan(0)
    const atSnap = samplePlayer(s, hi, 0)
    expect(atSnap.x).toBeLessThan(10)
  })
})

describe('tackle trigger', () => {
  it('finds the nearest free defender inside the tackle radius', () => {
    const carrier = { p: { x: 0, y: 0 } }
    expect(findTackler(carrier, [{ p: { x: 3, y: 0 }, engaged: false }])).toBe(-1)
    expect(findTackler(carrier, [{ p: { x: 3, y: 0 }, engaged: false }, { p: { x: 0.5, y: 0.2 }, engaged: false }])).toBe(1)
    // a blocked defender can't make the tackle
    expect(findTackler(carrier, [{ p: { x: 0.3, y: 0 }, engaged: true }])).toBe(-1)
    expect(findTackler(carrier, [{ p: { x: 0.6, y: 0 }, engaged: false }, { p: { x: 0.2, y: 0 }, engaged: false }])).toBe(1)
  })

  it('an unblocked pursuer tackles a runner', () => {
    const O = (id: string, pos: string, x: number, y: number, actions: PlayPlayer['actions'] = []): PlayPlayer => ({ id, pos, team: 'O', at: { x, y }, actions })
    const off = stamp({
      name: 'iso', side: 'O', formation: 't', tags: [], type: 'run',
      // the center releases wide so he can't block the lone defender
      players: [O('C', 'C', 0, -0.5, [{ kind: 'route', path: [{ x: -15, y: -0.5 }] }]),O('QB', 'QB', 0, -1.2, [{ kind: 'handoff', path: [{ x: 0, y: -2 }] }]), O('RB', 'RB', 0, -5, [{ kind: 'run', path: [{ x: 0, y: 30 }] }])],
      ballPath: [{ from: 'C', to: 'QB', t: 0, kind: 'snap' }, { from: 'QB', to: 'RB', t: 0.4, kind: 'handoff' }],
    }, 'o')
    const def = stamp({ name: 'one', side: 'D', formation: 't', tags: [], players: [{ id: 'MLB', pos: 'MLB', team: 'D', at: { x: 0, y: 8 }, actions: [] }] }, 'd')
    const s = simulate(off, def)
    expect(s.tackle).toBeDefined()
    expect(s.players[s.tackle!.carrier].id).toBe('RB')
    expect(s.players[s.tackle!.tackler].id).toBe('MLB')
    expect(s.tackle!.at.y).toBeGreaterThan(0)
    expect(s.tackle!.at.y).toBeLessThan(10)
    // after the tackle both players are flagged down
    const after = samplePlayer(s, s.tackle!.carrier, s.tackle!.t + 0.5)
    expect(after.flags & FLAG.down).toBeTruthy()
  })
})
