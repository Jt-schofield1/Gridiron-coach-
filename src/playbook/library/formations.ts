/**
 * Offensive formation library (with personnel). Coordinates in play yards; strength right unless
 * the name says Lt. Every formation has the same five linemen (ids LT LG C RG RT) and a QB.
 */
import type { PlayPlayer } from '../model'

export interface LibFormation {
  id: string
  name: string
  /** personnel grouping: backs + tight ends, e.g. '11' = 1 RB 1 TE */
  personnel: string
  /** QB alignment */
  qb: 'under' | 'gun' | 'pistol'
  players: () => PlayPlayer[]
}

const p = (id: string, pos: string, x: number, y: number): PlayPlayer => ({ id, pos, team: 'O', at: { x, y }, actions: [] })

export const OL = (): PlayPlayer[] => [
  p('LT', 'LT', -4.4, -0.6), p('LG', 'LG', -2.2, -0.6), p('C', 'C', 0, -0.5), p('RG', 'RG', 2.2, -0.6), p('RT', 'RT', 4.4, -0.6),
]
const UC = () => p('QB', 'QB', 0, -1.2)
const GUN = () => p('QB', 'QB', 0, -5)
const PIS = () => p('QB', 'QB', 0, -4)

/** Mirror a formation left/right (ids and positions keep their names; LT stays the left tackle). */
export function mirror(players: PlayPlayer[]): PlayPlayer[] {
  const out = players.map((q) => ({ ...q, at: { x: -q.at.x, y: q.at.y }, actions: [] }))
  // linemen keep their side names
  const swap: Record<string, string> = { LT: 'RT', RT: 'LT', LG: 'RG', RG: 'LG' }
  for (const q of out) if (swap[q.id]) { q.id = swap[q.id]; q.pos = q.id }
  return out
}

const BASE: LibFormation[] = [
  { id: 'gun-trips-rt', name: 'Gun Trips Rt', personnel: '11', qb: 'gun', players: () => [...OL(), GUN(), p('RB', 'RB', -2, -5), p('X', 'X', -20, -1), p('Z', 'Z', 20, -1), p('H', 'H', 14, -1.5), p('Y', 'Y', 7.5, -1.2)] },
  { id: 'gun-doubles', name: 'Gun Doubles', personnel: '10', qb: 'gun', players: () => [...OL(), GUN(), p('RB', 'RB', 2, -5), p('X', 'X', -20, -1), p('H', 'H', -12, -1.5), p('Y', 'Y', 12, -1.5), p('Z', 'Z', 20, -1)] },
  { id: 'gun-trey-rt', name: 'Gun Trey Rt', personnel: '11', qb: 'gun', players: () => [...OL(), GUN(), p('RB', 'RB', -2, -5), p('Y', 'Y', 6.6, -0.7), p('H', 'H', 12, -1.5), p('Z', 'Z', 19, -1), p('X', 'X', -19, -1)] },
  { id: 'gun-bunch-rt', name: 'Gun Bunch Rt', personnel: '11', qb: 'gun', players: () => [...OL(), GUN(), p('RB', 'RB', -2, -5), p('X', 'X', -19, -1), p('Z', 'Z', 9.5, -1), p('Y', 'Y', 8, -2.3), p('H', 'H', 11, -2.3)] },
  { id: 'gun-yoff-rt', name: 'Gun Y-Off Rt', personnel: '11', qb: 'gun', players: () => [...OL(), GUN(), p('RB', 'RB', -2, -5), p('Y', 'Y', 3.4, -2.8), p('X', 'X', -19, -1), p('H', 'H', -11, -1.5), p('Z', 'Z', 19, -1)] },
  { id: 'empty-trey', name: 'Empty Trey', personnel: '10', qb: 'gun', players: () => [...OL(), GUN(), p('X', 'X', -20, -1), p('H', 'H', -12, -1.5), p('Z', 'Z', 20, -1), p('S', 'S', 14, -1.5), p('Y', 'Y', 7.5, -1.2)] },
  { id: 'pistol-ace', name: 'Pistol Ace', personnel: '11', qb: 'pistol', players: () => [...OL(), PIS(), p('RB', 'RB', 0, -7), p('Y', 'Y', 6.6, -0.7), p('X', 'X', -18, -1), p('Z', 'Z', 18, -1), p('H', 'H', -10, -1.5)] },
  { id: 'pistol-wing-rt', name: 'Pistol Wing Rt', personnel: '12', qb: 'pistol', players: () => [...OL(), PIS(), p('RB', 'RB', 0, -7), p('Y', 'Y', 6.6, -0.7), p('H', 'TE', 7.8, -1.7), p('X', 'X', -18, -1), p('Z', 'Z', 17, -1)] },
  { id: 'i-right', name: 'I Right', personnel: '21', qb: 'under', players: () => [...OL(), UC(), p('FB', 'FB', 0, -4.5), p('RB', 'RB', 0, -7), p('Y', 'Y', 6.6, -0.7), p('X', 'X', -18, -1), p('Z', 'Z', 16, -1.5)] },
  { id: 'strong-i-rt', name: 'Strong I Rt', personnel: '21', qb: 'under', players: () => [...OL(), UC(), p('FB', 'FB', 2.2, -4.5), p('RB', 'RB', 0, -7), p('Y', 'Y', 6.6, -0.7), p('X', 'X', -18, -1), p('Z', 'Z', 16, -1.5)] },
  { id: 'pro-rt', name: 'Pro Rt (split backs)', personnel: '21', qb: 'under', players: () => [...OL(), UC(), p('RB', 'RB', -2.2, -5), p('FB', 'FB', 2.2, -5), p('Y', 'Y', 6.6, -0.7), p('X', 'X', -18, -1), p('Z', 'Z', 16, -1.5)] },
  { id: 'ace-twins-rt', name: 'Ace Twins Rt', personnel: '12', qb: 'under', players: () => [...OL(), UC(), p('RB', 'RB', 0, -6.5), p('Y', 'Y', 6.6, -0.7), p('U', 'TE', -6.6, -0.7), p('X', 'X', 12, -1.5), p('Z', 'Z', 18, -1)] },
  { id: 'wing-t-rt', name: 'Wing T Rt', personnel: '21', qb: 'under', players: () => [...OL(), UC(), p('FB', 'FB', 0, -4.5), p('HB', 'HB', -4.4, -4.5), p('Y', 'Y', 6.6, -0.7), p('WB', 'WB', 7.8, -1.6), p('SE', 'SE', -16, -1)] },
  { id: 'double-wing', name: 'Double Wing', personnel: '22', qb: 'under', players: () => [...OL(), UC(), p('FB', 'FB', 0, -4), p('LTE', 'TE', -6.6, -0.7), p('RTE', 'TE', 6.6, -0.7), p('LW', 'WB', -8, -1.8), p('RW', 'WB', 8, -1.8)] },
]

export const LIB_FORMATIONS: LibFormation[] = [
  ...BASE,
  { id: 'gun-trips-lt', name: 'Gun Trips Lt', personnel: '11', qb: 'gun', players: () => mirror(BASE[0].players()) },
  { id: 'i-left', name: 'I Left', personnel: '21', qb: 'under', players: () => mirror(BASE[8].players()) },
]

export const formationById = (id: string) => LIB_FORMATIONS.find((f) => f.id === id)
