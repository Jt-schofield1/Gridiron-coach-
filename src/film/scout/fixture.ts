/**
 * Synthetic opponent season for tests and demos: three games, 78 tagged plays,
 * with deliberate tendencies planted among realistic filler.
 *
 * Planted (what the engine should find):
 *  A. Gun Trips Rt with jet motion: 13 of 15 run, 12 of those 13 runs go to the motion side.
 *  B. 12 personnel on 3rd & short: 6 of 6 run (power, under center).
 *  C. Offset I: 12 of 13 runs go to the side the fullback is offset to.
 *  D. Red zone: 6 of 8 are power.
 *  E. Gun Trips Rt sets its strength to the field: 10 field, 1 boundary (4 from the middle).
 *  F. 2nd & long: 9 of 10 pass.
 * Everything else is filler drawn from a seeded RNG with no planted lean.
 */
import type { PlayTags } from '../model'
import type { ScoutPlay } from './patterns'
import { CONCEPT_TYPE, type Backfield, type Concept, type Personnel, type Side } from './vocab'

/** Small deterministic PRNG (mulberry32). */
export function rng(seed: number) {
  let a = seed >>> 0
  return () => {
    a = (a + 0x6d2b79f5) >>> 0
    let t = a
    t = Math.imul(t ^ (t >>> 15), t | 1)
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61)
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

export const FIXTURE_FILMS = [
  { id: 'fx-film-1', opponent: 'Central Catholic', date: '2026-09-05' },
  { id: 'fx-film-2', opponent: 'Central Catholic', date: '2026-09-19' },
  { id: 'fx-film-3', opponent: 'Central Catholic', date: '2026-10-03' },
]

export function opponentSeason(seed = 7): ScoutPlay[] {
  const R = rng(seed)
  const pick = <T,>(xs: readonly T[]): T => xs[Math.floor(R() * xs.length)]
  const between = (a: number, b: number) => a + Math.floor(R() * (b - a + 1))
  const opp = (s: Side): Side => (s === 'L' ? 'R' : 'L')
  const tags: PlayTags[] = []
  const play = (t: PlayTags) => {
    const type = t.concept ? CONCEPT_TYPE[t.concept] : t.playType
    const gain = t.gain ?? (type === 'run' ? between(-2, 9) : R() < 0.4 ? 0 : between(3, 18))
    tags.push({ yardLine: between(22, 70), ...t, playType: type, gain, result: t.result ?? (gain === 0 && type !== 'run' ? 'incomplete' : undefined) })
  }

  // A + E. Trips Rt with jet motion. Hash mostly left (strength to the field).
  const hashesA: PlayTags['hash'][] = ['L', 'L', 'L', 'L', 'L', 'L', 'L', 'L', 'L', 'L', 'M', 'M', 'M', 'M', 'R']
  hashesA.forEach((hash, i) => {
    const motionTo: Side = i % 3 === 0 ? 'R' : 'L'
    const isRun = i !== 3 && i !== 11
    play({
      down: pick([1, 1, 2] as const), distance: pick([10, 10, 7, 6]), hash, formation: 'Gun Trips Rt', personnel: '11', backfield: 'gun-l', strength: 'R',
      motion: 'jet', motionTo, concept: isRun ? pick(['outside-zone', 'outside-zone', 'inside-zone'] as Concept[]) : 'play-action',
      direction: isRun ? (i === 4 ? opp(motionTo) : motionTo) : pick(['L', 'R'] as Side[]),
    })
  })

  // B. 12 personnel on 3rd & short: all power.
  for (let i = 0; i < 6; i++) {
    play({ down: 3, distance: pick([1, 2, 2, 3]), hash: pick(['L', 'M', 'R'] as const), formation: 'Ace Wing', personnel: '12', backfield: 'under', strength: pick(['L', 'R'] as Side[]), motion: 'none', concept: 'power', direction: pick(['L', 'R'] as Side[]) })
  }
  // ...and 12 personnel on early downs is balanced, so the down & distance is what matters.
  for (let i = 0; i < 6; i++) {
    play({ down: 1, distance: 10, hash: pick(['L', 'M', 'R'] as const), formation: 'Ace Wing', personnel: '12', backfield: 'under', strength: pick(['L', 'R'] as Side[]), motion: 'none', concept: i % 2 ? 'play-action' : 'inside-zone', direction: pick(['L', 'R'] as Side[]) })
  }

  // C. Offset I: runs go to the fullback's side.
  for (let i = 0; i < 13; i++) {
    const set: Backfield = i % 2 ? 'offset-l' : 'offset-r'
    const to: Side = set === 'offset-l' ? 'L' : 'R'
    play({ down: pick([1, 2, 2, 3] as const), distance: pick([10, 6, 4, 8]), hash: pick(['L', 'M', 'R'] as const), formation: 'I Right', personnel: '21', backfield: set, strength: 'R', motion: 'none', concept: (['counter', 'power', 'trap'] as Concept[])[i % 3], direction: i === 6 ? opp(to) : to })
  }

  // D. Red zone: power.
  for (let i = 0; i < 8; i++) {
    play({ down: pick([1, 2, 3] as const), distance: pick([10, 6, 4]), yardLine: between(80, 93), hash: pick(['L', 'M', 'R'] as const), formation: 'Gun Doubles', personnel: '11', backfield: pick(['gun-l', 'gun-r'] as Backfield[]), strength: pick(['L', 'R'] as Side[]), motion: 'none', concept: i < 6 ? 'power' : 'quick', direction: pick(['L', 'R'] as Side[]) })
  }

  // F. 2nd & long: throw it.
  for (let i = 0; i < 10; i++) {
    play({ down: 2, distance: between(8, 12), hash: pick(['L', 'M', 'R'] as const), formation: 'Gun Doubles', personnel: '11', backfield: pick(['gun-l', 'gun-r'] as Backfield[]), strength: pick(['L', 'R'] as Side[]), motion: pick(['none', 'none', 'return'] as const), motionTo: 'R', concept: i < 9 ? pick(['dropback', 'quick'] as Concept[]) : 'draw', direction: pick(['L', 'R', 'M'] as const) })
  }

  // Filler: a balanced spread offense with no planted lean.
  const forms: [string, Personnel, Backfield[]][] = [['Gun Doubles', '11', ['gun-l', 'gun-r']], ['Empty Trey', '10', ['empty']], ['Pistol Ace', '11', ['pistol']]]
  const concepts: Concept[] = ['inside-zone', 'outside-zone', 'quick', 'dropback', 'rpo', 'screen', 'draw', 'qb-run']
  for (let i = 0; i < 18; i++) {
    const [formation, personnel, sets] = pick(forms)
    const concept = pick(concepts)
    play({
      down: pick([1, 1, 2, 2, 3, 4] as const), distance: pick([10, 10, 8, 5, 4, 2, 12]), hash: pick(['L', 'M', 'R'] as const), formation, personnel, backfield: pick(sets),
      strength: pick(['L', 'R'] as Side[]), motion: pick(['none', 'none', 'none', 'orbit', 'shift'] as const), motionTo: pick(['L', 'R'] as Side[]), concept,
      direction: pick(['L', 'R', 'M'] as const),
    })
  }

  // Shuffle into game order, then deal into three films.
  for (let i = tags.length - 1; i > 0; i--) {
    const j = Math.floor(R() * (i + 1))
    ;[tags[i], tags[j]] = [tags[j], tags[i]]
  }
  const per = Math.ceil(tags.length / FIXTURE_FILMS.length)
  return tags.map((t, i) => {
    if (t.motion === 'none' || !t.motion) delete t.motionTo
    return { id: `fx-${String(i + 1).padStart(3, '0')}`, filmId: FIXTURE_FILMS[Math.floor(i / per)].id, index: i % per, tags: t }
  })
}

/** A season with every attribute drawn independently: there is nothing real to find. */
export function noiseSeason(seed: number, n = 70): ScoutPlay[] {
  const R = rng(seed)
  const pick = <T,>(xs: readonly T[]): T => xs[Math.floor(R() * xs.length)]
  const concepts: Concept[] = ['inside-zone', 'outside-zone', 'power', 'counter', 'quick', 'dropback', 'play-action', 'screen', 'rpo', 'draw']
  return Array.from({ length: n }, (_, i) => {
    const concept = pick(concepts)
    const motion = pick(['none', 'none', 'jet', 'orbit', 'shift'] as const)
    return {
      id: `nz-${i}`,
      tags: {
        down: pick([1, 2, 3, 4] as const), distance: pick([10, 8, 6, 4, 2, 1]), yardLine: 1 + Math.floor(R() * 98), hash: pick(['L', 'M', 'R'] as const),
        formation: pick(['Gun Doubles', 'Gun Trips Rt', 'I Right', 'Pistol Ace', 'Empty Trey']), personnel: pick(['10', '11', '12', '21'] as Personnel[]),
        backfield: pick(['gun-l', 'gun-r', 'pistol', 'offset-l', 'offset-r', 'empty'] as Backfield[]), strength: pick(['L', 'R'] as Side[]),
        motion, motionTo: motion === 'none' ? undefined : pick(['L', 'R'] as Side[]), concept, playType: CONCEPT_TYPE[concept], direction: pick(['L', 'R', 'M'] as const), gain: Math.floor(R() * 12) - 2,
      },
    }
  })
}
