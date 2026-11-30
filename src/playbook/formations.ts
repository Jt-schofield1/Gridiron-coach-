import type { Play, PlayPlayer, Vec } from './model'

const p = (id: string, pos: string, team: 'O' | 'D', x: number, y: number, actions: PlayPlayer['actions'] = []): PlayPlayer => ({
  id, pos, team, at: { x, y }, actions,
})

/** Five offensive linemen at standard 1-yard splits plus ~1.3 yd body width. */
const OL = (): PlayPlayer[] => [
  p('LT', 'LT', 'O', -4.4, -0.6), p('LG', 'LG', 'O', -2.2, -0.6), p('C', 'C', 'O', 0, -0.5),
  p('RG', 'RG', 'O', 2.2, -0.6), p('RT', 'RT', 'O', 4.4, -0.6),
]

export const OFFENSE_FORMATIONS: Record<string, () => PlayPlayer[]> = {
  'Gun Trips Rt': () => [...OL(), p('QB', 'QB', 'O', 0, -5), p('RB', 'RB', 'O', -1.5, -5),
    p('X', 'X', 'O', -20, -1), p('Z', 'Z', 'O', 20, -1), p('H', 'H', 'O', 14, -1.5), p('Y', 'Y', 'O', 7.5, -1.2)],
  'Gun Doubles': () => [...OL(), p('QB', 'QB', 'O', 0, -5), p('RB', 'RB', 'O', 1.5, -5),
    p('X', 'X', 'O', -20, -1), p('H', 'H', 'O', -12, -1.5), p('Y', 'Y', 'O', 12, -1.5), p('Z', 'Z', 'O', 20, -1)],
  'I Right': () => [...OL(), p('QB', 'QB', 'O', 0, -1.2), p('FB', 'FB', 'O', 0, -4.5), p('RB', 'RB', 'O', 0, -7),
    p('Y', 'Y', 'O', 6.6, -0.7), p('X', 'X', 'O', -18, -1), p('Z', 'Z', 'O', 16, -1.5)],
  'Pistol Ace': () => [...OL(), p('QB', 'QB', 'O', 0, -4), p('RB', 'RB', 'O', 0, -7),
    p('Y', 'Y', 'O', 6.6, -0.7), p('X', 'X', 'O', -18, -1), p('Z', 'Z', 'O', 18, -1), p('H', 'H', 'O', -10, -1.5)],
  'Wing T Rt': () => [...OL(), p('QB', 'QB', 'O', 0, -1.2), p('FB', 'FB', 'O', 0, -4.5), p('HB', 'HB', 'O', -4.4, -4.5),
    p('Y', 'Y', 'O', 6.6, -0.7), p('WB', 'WB', 'O', 7.8, -1.6), p('SE', 'SE', 'O', -16, -1)],
  'Double Wing': () => [...OL(), p('QB', 'QB', 'O', 0, -1.2), p('FB', 'FB', 'O', 0, -4),
    p('LTE', 'TE', 'O', -6.6, -0.7), p('RTE', 'TE', 'O', 6.6, -0.7), p('LW', 'WB', 'O', -7.6, -1.6), p('RW', 'WB', 'O', 7.6, -1.6)],
  'Empty Trey': () => [...OL(), p('QB', 'QB', 'O', 0, -5),
    p('X', 'X', 'O', -20, -1), p('H', 'H', 'O', -12, -1.5), p('Z', 'Z', 'O', 20, -1), p('S', 'S', 'O', 14, -1.5), p('Y', 'Y', 'O', 7.5, -1.2)],
}

export const DEFENSE_FRONTS: Record<string, () => PlayPlayer[]> = {
  '4-3 Over': () => [p('DE1', 'DE', 'D', -5.5, 1), p('DT1', 'DT', 'D', -1.4, 1), p('DT2', 'DT', 'D', 3, 1), p('DE2', 'DE', 'D', 6, 1),
    p('WLB', 'WLB', 'D', -4, 4.5), p('MLB', 'MLB', 'D', 0.5, 4.5), p('SLB', 'SLB', 'D', 5, 4.5),
    p('CB1', 'CB', 'D', -20, 6), p('CB2', 'CB', 'D', 20, 6), p('FS', 'FS', 'D', -6, 12), p('SS', 'SS', 'D', 8, 10)],
  '3-4 Okie': () => [p('DE1', 'DE', 'D', -3.3, 1), p('NT', 'NT', 'D', 0, 1), p('DE2', 'DE', 'D', 3.3, 1),
    p('OLB1', 'OLB', 'D', -7, 1.5), p('ILB1', 'ILB', 'D', -2.2, 4.5), p('ILB2', 'ILB', 'D', 2.2, 4.5), p('OLB2', 'OLB', 'D', 7, 1.5),
    p('CB1', 'CB', 'D', -20, 6), p('CB2', 'CB', 'D', 20, 6), p('FS', 'FS', 'D', -6, 12), p('SS', 'SS', 'D', 6, 12)],
  '4-2-5': () => [p('DE1', 'DE', 'D', -5.5, 1), p('DT1', 'DT', 'D', -1.4, 1), p('DT2', 'DT', 'D', 2.2, 1), p('DE2', 'DE', 'D', 5.5, 1),
    p('MLB', 'MLB', 'D', -2, 4.5), p('WLB', 'WLB', 'D', 2, 4.5), p('NB', 'NB', 'D', 12, 5),
    p('CB1', 'CB', 'D', -20, 6), p('CB2', 'CB', 'D', 20, 6), p('FS', 'FS', 'D', -6, 12), p('SS', 'SS', 'D', 6, 12)],
  '3-3 Stack': () => [p('DE1', 'DE', 'D', -4, 1), p('NT', 'NT', 'D', 0, 1), p('DE2', 'DE', 'D', 4, 1),
    p('LB1', 'LB', 'D', -4, 4.5), p('MLB', 'MLB', 'D', 0, 4.5), p('LB2', 'LB', 'D', 4, 4.5),
    p('CB1', 'CB', 'D', -20, 6), p('CB2', 'CB', 'D', 20, 6), p('SS1', 'SS', 'D', -10, 8), p('SS2', 'SS', 'D', 10, 8), p('FS', 'FS', 'D', 0, 13)],
  '5-3': () => [p('DE1', 'DE', 'D', -5.5, 1), p('DT1', 'DT', 'D', -2.2, 1), p('NT', 'NT', 'D', 0, 1), p('DT2', 'DT', 'D', 2.2, 1), p('DE2', 'DE', 'D', 5.5, 1),
    p('LB1', 'LB', 'D', -4, 4.5), p('MLB', 'MLB', 'D', 0, 4.5), p('LB2', 'LB', 'D', 4, 4.5),
    p('CB1', 'CB', 'D', -16, 6), p('CB2', 'CB', 'D', 16, 6), p('FS', 'FS', 'D', 0, 12)],
}

export const SCHEMES = {
  offense: [
    { id: 'spread', name: 'Spread', blurb: 'Shotgun, 3 to 4 receivers, RPOs', formations: ['Gun Trips Rt', 'Gun Doubles', 'Empty Trey'] },
    { id: 'pro', name: 'Pro style', blurb: 'Under center, I and pistol, play-action', formations: ['I Right', 'Pistol Ace', 'Gun Doubles'] },
    { id: 'wingt', name: 'Wing T', blurb: 'Misdirection, buck sweep, trap', formations: ['Wing T Rt', 'I Right'] },
    { id: 'doublewing', name: 'Double Wing', blurb: 'Tight, power-heavy, great for youth', formations: ['Double Wing', 'Wing T Rt'] },
    { id: 'pistol', name: 'Pistol', blurb: 'Downhill run game with shotgun passing', formations: ['Pistol Ace', 'Gun Doubles'] },
  ],
  defense: [
    { id: '43', name: '4-3', blurb: 'Four down linemen, three linebackers', front: '4-3 Over' },
    { id: '34', name: '3-4', blurb: 'Three down, four linebackers', front: '3-4 Okie' },
    { id: '425', name: '4-2-5', blurb: 'Built to defend the spread', front: '4-2-5' },
    { id: '33', name: '3-3 Stack', blurb: 'Eight in the box, multiple blitzes', front: '3-3 Stack' },
    { id: '53', name: '5-3', blurb: 'Popular at the youth and middle school level', front: '5-3' },
  ],
} as const

const r = (...pts: [number, number][]): Vec[] => pts.map(([x, y]) => ({ x, y }))

/** Starter plays seeded at onboarding so the playbook is never empty. */
export function starterPlays(offenseId: string, defenseId: string): Omit<Play, 'id' | 'createdAt' | 'updatedAt'>[] {
  const scheme = SCHEMES.offense.find((s) => s.id === offenseId) ?? SCHEMES.offense[0]
  const f = scheme.formations[0]
  const players = OFFENSE_FORMATIONS[f]()
  const at = (id: string) => players.find((pl) => pl.id === id)?.at
  const plays: Omit<Play, 'id' | 'createdAt' | 'updatedAt'>[] = []

  // Inside zone / dive: OL zone step, back hits A gap.
  const iz = structuredClone(players)
  for (const pl of iz) {
    const a = pl.at
    if (['LT', 'LG', 'C', 'RG', 'RT'].includes(pl.id)) pl.actions = [{ kind: 'block', path: r([a.x + 1, a.y + 2]) }]
    if (['RB', 'FB', 'HB'].includes(pl.id) && pl.id === (at('RB') ? 'RB' : 'FB')) pl.actions = [{ kind: 'run', path: r([1, -1], [1.5, 4], [2, 12]), style: 'curve', t0: 0.3 }]
    if (pl.id === 'QB') pl.actions = [{ kind: 'handoff', path: r([a.x - 0.5, a.y - 0.5]), target: at('RB') ? 'RB' : 'FB' }]
    if (['X', 'Z', 'H', 'Y', 'SE', 'WB', 'S', 'LW', 'RW', 'LTE', 'RTE'].includes(pl.id)) pl.actions = [{ kind: 'block', path: r([a.x, a.y + 5]) }]
  }
  plays.push({ name: `${f} Inside Zone`, side: 'O', formation: f, concept: 'Inside Zone', type: 'run', tags: ['base', 'run'], callNumber: 10, players: iz,
    ballPath: [{ from: 'C', to: 'QB', t: 0, kind: 'snap' }, { from: 'QB', to: at('RB') ? 'RB' : 'FB', t: 0.9, kind: 'handoff' }] })

  // Quick game: slants / hitch.
  const quick = structuredClone(players)
  for (const pl of quick) {
    const a = pl.at
    if (['LT', 'LG', 'C', 'RG', 'RT'].includes(pl.id)) pl.actions = [{ kind: 'block', path: r([a.x, a.y - 1.5]) }]
    if (pl.id === 'QB') pl.actions = [{ kind: 'pass', path: r([a.x, a.y - 2]) }]
    if (['X', 'Z'].includes(pl.id)) { const d = Math.sign(a.x); pl.actions = [{ kind: 'route', path: r([a.x, 1.5], [a.x - d * 6, 7]) }] }
    if (['H', 'Y', 'S', 'WB', 'SE'].includes(pl.id)) pl.actions = [{ kind: 'route', path: r([a.x, 5], [a.x - Math.sign(a.x) * 1, 4]) }]
    if (['RB', 'FB', 'HB'].includes(pl.id)) pl.actions = [{ kind: 'route', path: r([a.x - 4, a.y + 1], [a.x - 7, a.y + 3]), style: 'curve' }]
  }
  const qbTarget = quick.find((q) => q.id === 'X') ? 'X' : (quick.find((q) => q.actions[0]?.kind === 'route')?.id ?? 'QB')
  plays.push({ name: `${f} Slant`, side: 'O', formation: f, concept: 'Slant / Hitch', type: 'pass', tags: ['base', 'quick'], callNumber: 20, players: quick,
    ballPath: [{ from: 'C', to: 'QB', t: 0, kind: 'snap' }, { from: 'QB', to: qbTarget, t: 1.6, kind: 'pass' }] })

  // Base defense: Cover 3.
  const d = SCHEMES.defense.find((s) => s.id === defenseId) ?? SCHEMES.defense[0]
  const dp = DEFENSE_FRONTS[d.front]()
  for (const pl of dp) {
    const a = pl.at
    if (['DE', 'DT', 'NT'].includes(pl.pos)) pl.actions = [{ kind: 'blitz', path: r([a.x, -2]) }]
    else if (pl.pos === 'CB') pl.actions = [{ kind: 'zone', path: r([a.x * 0.8, 16]), label: 'deep 1/3' }]
    else if (pl.pos === 'FS') pl.actions = [{ kind: 'zone', path: r([0, 18]), label: 'deep middle' }]
    else pl.actions = [{ kind: 'zone', path: r([a.x * 1.4, 7]), label: Math.abs(a.x) > 4 ? 'curl/flat' : 'hook' }]
  }
  plays.push({ name: `${d.name} Cover 3`, side: 'D', formation: d.front, concept: 'Cover 3', type: 'coverage', tags: ['base'], callNumber: 1, players: dp })
  return plays
}
