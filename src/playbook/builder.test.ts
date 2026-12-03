import { describe, expect, it } from 'vitest'
import type { Play } from './model'
import { newPlay, makeVariation, familyOf, groupFamilies, reparentAfterDelete } from './plays'
import { applyPreset, currentPreset, nextUnassigned, presetById, quickRole, stepDepth, ROUTES, DEF_PRESETS } from './quick'
import { normalize, parseCall, splitCalls } from './calls'
import { reformPlay } from './reform'
import { mirrorPlay } from './geometry'
import { cloneToPlaybook, offenseById } from './library'

const gunDoubles = () => newPlay('O', 'Gun Doubles', [], 1)
const p = (play: Play, id: string) => play.players.find((x) => x.id === id)!

describe('one-tap assignments', () => {
  it('knows who is who', () => {
    const play = gunDoubles()
    expect(quickRole(p(play, 'LT'))).toBe('line')
    expect(quickRole(p(play, 'QB'))).toBe('qb')
    expect(quickRole(p(play, 'RB'))).toBe('back')
    expect(quickRole(p(play, 'X'))).toBe('receiver')
  })
  it('a slant breaks toward the ball from either side', () => {
    const play = gunDoubles()
    const slant = ROUTES.find((r) => r.id === 'slant')!
    const a = applyPreset(applyPreset(play, 'X', slant), 'Z', slant)
    const xEnd = p(a, 'X').actions[0].path.at(-1)!, zEnd = p(a, 'Z').actions[0].path.at(-1)!
    expect(xEnd.x).toBeGreaterThan(p(a, 'X').at.x)
    expect(zEnd.x).toBeLessThan(p(a, 'Z').at.x)
    expect(p(a, 'X').actions[0].preset).toEqual({ id: 'slant', depth: 1.5 })
  })
  it('steps depth within limits and keeps motion', () => {
    let play = gunDoubles()
    play = { ...play, players: play.players.map((x) => (x.id === 'X' ? { ...x, actions: [{ kind: 'motion', path: [{ x: -15, y: -1 }], t0: -1 }] } : x)) }
    play = applyPreset(play, 'X', presetById('receiver', 'out')!)
    play = stepDepth(play, 'X', 2)
    expect(currentPreset(p(play, 'X'))?.depth).toBe(12)
    expect(p(play, 'X').actions[0].kind).toBe('motion')
    expect(p(play, 'X').actions[1].path[0].y).toBe(12)
    for (let i = 0; i < 10; i++) play = stepDepth(play, 'X', 2)
    expect(currentPreset(p(play, 'X'))?.depth).toBe(15)
  })
  it('a run preset makes the back the ball carrier, a route takes it away', () => {
    let play = applyPreset(gunDoubles(), 'RB', presetById('back', 'dive-r')!)
    expect(play.ballPath?.at(-1)).toMatchObject({ from: 'QB', to: 'RB', kind: 'handoff' })
    play = applyPreset(play, 'RB', presetById('back', 'swing-r')!)
    expect(play.ballPath?.some((b) => b.kind === 'handoff')).toBe(false)
  })
  it('man coverage finds the nearest receiver; zones land on the defender side', () => {
    const lib = cloneToPlaybook(offenseById('off:gun-doubles:Mesh:R')!, 'o')
    const d = newPlay('D', '4-3 Over', [], 1)
    const both: Play = { ...d, players: [...d.players, ...lib.players] }
    const man = applyPreset(both, 'CB1', DEF_PRESETS.find((x) => x.id === 'man')!)
    expect(p(man, 'CB1').actions[0]).toMatchObject({ kind: 'man', target: 'X' })
    const z = applyPreset(d, 'CB2', DEF_PRESETS.find((x) => x.id === 'deep3')!)
    expect(p(z, 'CB2').actions[0].path[0].x).toBeGreaterThan(10)
  })
  it('flipping swaps sided presets and block directions', () => {
    let play = applyPreset(gunDoubles(), 'LG', presetById('line', 'pull-r')!)
    play = mirrorPlay(play)
    expect(p(play, 'LG').actions[0]).toMatchObject({ preset: { id: 'pull-l' }, dir: 'L' })
  })
  it('walks to the next player without a job, skill players first', () => {
    let play = gunDoubles()
    const first = nextUnassigned(play, null, 'O')
    expect(first).toBe('X')
    play = applyPreset(play, 'X', presetById('receiver', 'go')!)
    expect(nextUnassigned(play, 'X', 'O')).toBe('H')
  })
})

describe('call sheet import', () => {
  it('normalizes coach shorthand', () => {
    expect(normalize('Shotgun Trips Right 4 Verts')).toBe('gun trips rt fourverts')
    expect(normalize('I-Form Rt IZ')).toBe('i rt insidezone')
  })
  it('builds a library-true play from a call with its number', () => {
    const r = parseCall('12. Gun Trips Rt Mesh')!
    expect(r.kind).toBe('play')
    expect(r.callNumber).toBe(12)
    if (r.kind !== 'play') return
    expect(r.play.formation).toBe('Gun Trips Rt')
    expect(r.play.concept).toBe('Mesh')
    expect(r.play.name).toBe('Gun Trips Rt Mesh')
    expect(r.play.players.length).toBe(11)
  })
  it('handles left-handed formations and run direction', () => {
    const lt = parseCall('Trips Left Four Verts')!
    expect(lt.kind === 'play' && lt.play.formation).toBe('Gun Trips Lt')
    const pw = parseCall('I Right Power Left')!
    expect(pw.kind).toBe('play')
    if (pw.kind !== 'play') return
    const carrier = pw.play.ballPath!.at(-1)!.to
    const end = pw.play.players.find((x) => x.id === carrier)!.actions.at(-1)!.path.at(-1)!
    expect(end.x).toBeLessThan(0)
    const plt = parseCall('Pro Lt Toss')!
    expect(plt.kind === 'play' && plt.play.formation).toBe('Pro Lt (split backs)')
  })
  it('keeps a known formation when the concept is the coach’s own', () => {
    const r = parseCall('Doubles Banana')!
    expect(r.kind).toBe('formation')
    expect(r.kind === 'formation' && r.play.players.length).toBe(11)
  })
  it('reads defensive calls and fills what is missing', () => {
    const r = parseCall('4-3 Cover 2')!
    expect(r.kind === 'play' && r.play.call).toMatchObject({ front: '43-over', coverage: 'c2', pressure: 'none' })
    const f = parseCall('Fire zone')!
    expect(f.kind === 'play' && f.play.call).toMatchObject({ pressure: 'fire', coverage: 'c3s' })
    expect(parseCall('Banana boat')?.kind).toBe('unknown')
  })
  it('splits pasted lists', () => {
    expect(splitCalls('a\n\n b \r\nc')).toEqual(['a', 'b', 'c'])
    expect(splitCalls('a; b; c')).toEqual(['a', 'b', 'c'])
  })
})

describe('spin-offs', () => {
  it('links variations to the base and groups them', () => {
    const base = { ...gunDoubles(), name: 'Mesh', createdAt: 1 }
    const v1 = makeVariation(base, [base], 2)
    const v2 = makeVariation(v1, [base, v1], 3)
    expect(v1.parentId).toBe(base.id)
    expect(v2.parentId).toBe(base.id)
    expect([v1.name, v2.name]).toEqual(['Mesh 2', 'Mesh 3'])
    const other = { ...gunDoubles(), name: 'Other', id: 'z', createdAt: 0 }
    expect(groupFamilies([v2, other, base, v1]).map((x) => x.name)).toEqual(['Other', 'Mesh', 'Mesh 2', 'Mesh 3'])
    expect(familyOf([v2, other, base, v1], v2).map((x) => x.name)).toEqual(['Mesh', 'Mesh 2', 'Mesh 3'])
    const promoted = reparentAfterDelete([base, v1, v2], base.id)
    expect(promoted[0].parentId).toBeUndefined()
    expect(promoted[1].parentId).toBe(v1.id)
  })
  it('re-runs a library play in another formation by its rules', () => {
    const lib = cloneToPlaybook(offenseById('off:gun-doubles:Mesh:R')!, 'm')
    const r = reformPlay(lib, 'Gun Bunch Rt')!
    expect(r.how).toBe('library')
    expect(r.play.formation).toBe('Gun Bunch Rt')
    expect(r.play.name).toBe('Gun Bunch Rt Mesh')
    expect(r.play.id).toBe('m')
  })
  it('carries hand-drawn assignments to the new spots, mirroring players who cross the ball', () => {
    let play = gunDoubles()
    play = { ...play, players: play.players.map((x) => (x.id === 'H' ? { ...x, actions: [{ kind: 'route', path: [{ x: -12, y: 5 }, { x: -18, y: 9 }] }] } : x)) }
    play = applyPreset(play, 'X', presetById('receiver', 'slant')!)
    const r = reformPlay(play, 'Gun Trips Rt')!
    expect(r.how).toBe('moved')
    const h = p(r.play, 'H') // H moves from -12 to +14: his outside release now goes to the right
    expect(h.actions[0].path.at(-1)!.x).toBeGreaterThan(h.at.x)
    const x = p(r.play, 'X')
    expect(x.actions[0].preset?.id).toBe('slant')
    expect(x.actions[0].path.at(-1)!.x).toBeGreaterThan(x.at.x)
  })
})

import { prepareImport, readPlayFile, toPlayFile } from './playfile'
describe('play files', () => {
  it('round-trips plays with fresh ids, free numbers and family links', () => {
    const base = { ...gunDoubles(), callNumber: 1, id: 'a' }
    const kid = { ...makeVariation(base, [base], 5), id: 'b', callNumber: 2 }
    const read = readPlayFile(toPlayFile([base, kid]))
    const got = prepareImport(read, [{ callNumber: 1 }])
    expect(got.map((p) => p.callNumber)).toEqual([2, 3])
    expect(got[0].id).not.toBe('a')
    expect(got[1].parentId).toBe(got[0].id)
    expect(prepareImport([kid], [])[0].parentId).toBeUndefined()
  })
  it('rejects things that are not play files', () => {
    expect(() => readPlayFile('nope')).toThrow(/readable/)
    expect(() => readPlayFile('{"a":1}')).toThrow(/play file/)
    expect(() => readPlayFile('[{"name":"x"}]')).toThrow(/No plays/)
  })
})
