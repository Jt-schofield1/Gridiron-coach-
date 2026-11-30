import { describe, expect, it } from 'vitest'
import { addAction, addPlayer, ballRole, buildAction, removePlayer, setBallTo, strokeToPath } from './edit'
import * as H from './history'
import type { Play } from './model'
import { duplicatePlay, filterPlays, newPlay, nextCallNumber, EMPTY_FILTER } from './plays'

const base = (): Play => newPlay('O', 'Gun Doubles', [], 1)

describe('drawing', () => {
  it('turns a freehand stroke into snapped cut points without the start', () => {
    const raw = [{ x: -20, y: -1 }, ...Array.from({ length: 24 }, (_, i) => ({ x: -20 + (i % 2) * 0.05, y: -1 + i * 0.5 })), { x: -16.2, y: 14.6 }]
    const path = strokeToPath(raw, false)
    expect(path.length).toBeGreaterThanOrEqual(1)
    expect(path.length).toBeLessThanOrEqual(3)
    expect(path[path.length - 1]).toEqual({ x: -16, y: 14.5 })
    for (const p of path) { expect(p.x % 0.5).toBeCloseTo(0); expect(p.y % 0.5).toBeCloseTo(0) }
  })

  it('builds zone and man actions', () => {
    const play = newPlay('D', '4-3 Over', [], 1)
    play.players.push({ id: 'Z', pos: 'Z', team: 'O', at: { x: 20, y: -1 }, actions: [] })
    const zone = buildAction(play, 'FS', 'zone', [{ x: 0, y: 6 }, { x: 0, y: 18 }], false)!
    expect(zone.path).toEqual([{ x: 0, y: 18 }])
    expect(zone.label).toBe('deep middle')
    const man = buildAction(play, 'CB2', 'man', [{ x: 19, y: 0 }], false)!
    expect(man.target).toBe('Z')
    expect(buildAction(play, 'CB2', 'man', [{ x: 0, y: 20 }], false)).toBeNull()
    expect(buildAction(play, 'CB2', 'route', [{ x: 0, y: 20 }, { x: 3, y: 22 }], true)!.style).toBe('curve')
  })

  it('keeps motion first and replaces the post-snap assignment', () => {
    const p = base().players.find((x) => x.id === 'Z')!
    let z = addAction(p, { kind: 'route', path: [{ x: 20, y: 10 }] })
    z = addAction(z, { kind: 'motion', path: [{ x: 10, y: -1 }] })
    z = addAction(z, { kind: 'route', path: [{ x: 10, y: 5 }] })
    expect(z.actions.map((a) => a.kind)).toEqual(['motion', 'route'])
    expect(z.actions[1].path).toEqual([{ x: 10, y: 5 }])
  })
})

describe('players and ball', () => {
  it('adds unique players and removes references', () => {
    const { play, id } = addPlayer(base(), 'O', 'X')
    expect(id).toBe('X2')
    const p2 = setBallTo(play, 'X2', 'pass')
    expect(ballRole(p2, 'X2')).toBe('pass')
    expect(p2.ballPath![0]).toMatchObject({ from: 'C', to: 'QB', kind: 'snap' })
    expect(removePlayer(p2, 'X2').ballPath!.some((b) => b.to === 'X2')).toBe(false)
  })
  it('handoffs are timed before passes', () => {
    const p = base()
    expect(setBallTo(p, 'RB', 'handoff').ballPath![1].t).toBeLessThan(setBallTo(p, 'Z', 'pass').ballPath![1].t)
  })
})

describe('plays', () => {
  it('creates from a formation with the next free call number', () => {
    const p = newPlay('O', 'I Right', [{ callNumber: 1 }, { callNumber: 2 }, { callNumber: 4 }])
    expect(p.callNumber).toBe(3)
    expect(p.players.length).toBe(11)
    expect(nextCallNumber([])).toBe(1)
  })
  it('duplicates deeply with a new id', () => {
    const p = base()
    const d = duplicatePlay(p, [p])
    expect(d.id).not.toBe(p.id)
    d.players[0].at.x = 99
    expect(p.players[0].at.x).not.toBe(99)
    expect(d.callNumber).toBe(2)
  })
  it('filters by side, formation, tag and words', () => {
    const a = { ...base(), name: 'Doubles Mesh', tags: ['3rd down'], concept: 'Mesh', callNumber: 5 }
    const b = { ...newPlay('D', '4-2-5', [], 1), name: 'Cover 2', tags: ['base'], callNumber: 1 }
    const all = [a, b]
    expect(filterPlays(all, EMPTY_FILTER).map((p) => p.callNumber)).toEqual([1, 5])
    expect(filterPlays(all, { ...EMPTY_FILTER, side: 'D' })).toEqual([b])
    expect(filterPlays(all, { ...EMPTY_FILTER, tag: '3rd down' })).toEqual([a])
    expect(filterPlays(all, { ...EMPTY_FILTER, q: 'mesh doubles' })).toEqual([a])
    expect(filterPlays(all, { ...EMPTY_FILTER, formation: '4-2-5' })).toEqual([b])
  })
})

describe('history', () => {
  it('undoes and redoes commits', () => {
    let h = H.initHistory(1)
    h = H.commit(h, 2)
    h = H.commit(h, 3)
    h = H.undo(h)
    expect(h.present).toBe(2)
    h = H.redo(h)
    expect(h.present).toBe(3)
    h = H.undo(H.undo(h))
    h = H.commit(h, 9)
    expect(H.canRedo(h)).toBe(false)
  })
  it('collapses a drag into one step, and a no-op drag into none', () => {
    let h = H.initHistory('a')
    h = H.begin(h)
    h = H.replace(h, 'b')
    h = H.replace(h, 'c')
    h = H.end(h)
    expect(h.past).toEqual(['a'])
    h = H.end(H.begin(h))
    expect(h.past).toEqual(['a'])
    expect(H.undo(h).present).toBe('a')
  })
  it('undo during a drag commits the drag first', () => {
    const h = H.replace(H.begin(H.initHistory('a')), 'b')
    expect(H.canUndo(h)).toBe(true)
    expect(H.undo(h).present).toBe('a')
  })
})
