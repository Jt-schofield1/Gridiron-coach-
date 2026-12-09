/**
 * The recommended starter playbook: plays from the built-in library (src/playbook/library), picked
 * for the program's scheme and for the age of its players.
 *
 * Three install tiers, by how much a play asks of the kids running it:
 * - basic: one-rule blocking (zone steps, down / pull for power), one read or none, quick throws
 *   and Cover 3 / Cover 1 with one blitz. What a middle school staff can install in August.
 * - jv: reads (zone read, speed option), timing throws (mesh, smash), quarters / Cover 2, a fire zone.
 * - varsity: full-field progressions, combination runs (duo, wham), disguised coverages.
 *
 * A program gets every tier up to its top level. Pure functions: the screens call them with the
 * plays already in the book, and nothing here reads or writes the database.
 */
import { LEVEL_ORDER, type Level, type Team } from '../data/types'
import { LEVELS } from '../data/labels'
import { distinctCalls, libraryPlay } from './library/browse'
import { OFFENSE_CATALOG } from './library/offense'
import type { Play, Side } from './model'

export type Tier = 'basic' | 'jv' | 'varsity'
const TIER_ORDER: Tier[] = ['basic', 'jv', 'varsity']

/** The most advanced tier a level installs. Freshmen are a year from JV and install like it. */
export const LEVEL_TIER: Record<Level, Tier> = { middle: 'basic', freshman: 'jv', jv: 'jv', varsity: 'varsity' }

type Choice = [libraryId: string, tier: Tier]
const off = (formation: string, concept: string, tier: Tier, dir: 'L' | 'R' = 'R'): Choice => [`off:${formation}:${concept}:${dir}`, tier]
const def = (front: string, coverage: string, pressure: string, tier: Tier): Choice => [`def:${front}:${coverage}:${pressure}`, tier]

/** Offense by scheme id (src/playbook/formations.ts SCHEMES). Within a tier: runs first, then passes. */
const OFFENSE: Record<string, Choice[]> = {
  spread: [
    off('gun-trips-rt', 'Inside Zone', 'basic'), off('gun-trey-rt', 'QB Power', 'basic'), off('gun-doubles', 'Jet Sweep', 'basic'),
    off('gun-doubles', 'Quick', 'basic'), off('gun-bunch-rt', 'Stick', 'basic'), off('gun-doubles', 'Curl-Flat', 'basic'),
    off('gun-trips-rt', 'Bubble Screen', 'basic'), off('gun-doubles', 'Four Verts', 'basic'),
    off('gun-yoff-rt', 'Zone Read', 'jv'), off('gun-trey-rt', 'Speed Option', 'jv'), off('gun-doubles', 'Mesh', 'jv'),
    off('gun-doubles', 'Smash', 'jv'), off('gun-doubles', 'RB Screen', 'jv'),
    off('gun-trips-rt', 'Y-Cross', 'varsity'), off('gun-doubles', 'Dagger', 'varsity'), off('gun-trips-rt', 'Flood', 'varsity'), off('empty-trey', 'Shallow', 'varsity'),
  ],
  pro: [
    off('i-right', 'Inside Zone', 'basic'), off('i-right', 'Power', 'basic'), off('i-left', 'Power', 'basic', 'L'), off('i-right', 'Iso', 'basic'),
    off('i-right', 'Toss', 'basic'), off('i-right', 'Quick', 'basic'), off('i-right', 'PA Boot', 'basic'), off('pistol-ace', 'Curl-Flat', 'basic'),
    off('i-right', 'Counter GT', 'jv'), off('i-right', 'Trap', 'jv'), off('i-right', 'Outside Zone', 'jv'), off('pistol-ace', 'Flood', 'jv'), off('gun-doubles', 'Smash', 'jv'),
    off('ace-twins-rt', 'Duo', 'varsity'), off('ace-twins-rt', 'Wham', 'varsity'), off('gun-doubles', 'Dagger', 'varsity'), off('gun-trips-rt', 'Y-Cross', 'varsity'),
  ],
  wingt: [
    off('wing-t-rt', 'Buck Sweep', 'basic'), off('wing-t-rt', 'Trap', 'basic'), off('i-right', 'Power', 'basic'), off('i-right', 'Iso', 'basic'),
    off('i-right', 'Toss', 'basic'), off('i-right', 'PA Boot', 'basic'), off('i-right', 'Quick', 'basic'),
    off('i-right', 'Counter GT', 'jv'), off('strong-i-rt', 'Power', 'jv'), off('i-right', 'Outside Zone', 'jv'), off('pistol-ace', 'Curl-Flat', 'jv'),
    off('ace-twins-rt', 'Wham', 'varsity'), off('pistol-ace', 'Flood', 'varsity'),
  ],
  doublewing: [
    off('double-wing', 'Power', 'basic'), off('wing-t-rt', 'Buck Sweep', 'basic'), off('wing-t-rt', 'Trap', 'basic'), off('i-right', 'Iso', 'basic'),
    off('i-right', 'Toss', 'basic'), off('i-right', 'PA Boot', 'basic'), off('i-right', 'Quick', 'basic'),
    off('i-right', 'Counter GT', 'jv'), off('strong-i-rt', 'Power', 'jv'), off('strong-i-rt', 'Iso', 'jv'),
    off('ace-twins-rt', 'Wham', 'varsity'), off('pistol-ace', 'Curl-Flat', 'varsity'),
  ],
  pistol: [
    off('pistol-ace', 'Inside Zone', 'basic'), off('gun-trey-rt', 'QB Power', 'basic'), off('pistol-wing-rt', 'Jet Sweep', 'basic', 'L'),
    off('pistol-ace', 'Curl-Flat', 'basic'), off('pistol-ace', 'PA Boot', 'basic'), off('gun-doubles', 'Quick', 'basic'), off('gun-trips-rt', 'Bubble Screen', 'basic'),
    off('pistol-ace', 'Counter GT', 'jv'), off('pistol-wing-rt', 'Outside Zone', 'jv'), off('gun-yoff-rt', 'Zone Read', 'jv'), off('pistol-ace', 'Flood', 'jv'), off('gun-doubles', 'Smash', 'jv'),
    off('pistol-ace', 'Duo', 'varsity', 'L'), off('gun-doubles', 'Dagger', 'varsity'), off('gun-trips-rt', 'Y-Cross', 'varsity'),
  ],
}

/** The library front each onboarding defense uses (the 5-3 plays from the 5-2 Okie look). */
export const SCHEME_FRONT: Record<string, string> = { '43': '43-over', '34': '34', '425': '425', '33': '33', '53': '52' }

function defensePicks(front: string): Choice[] {
  return [
    def(front, 'c3s', 'none', 'basic'), def(front, 'c1r', 'none', 'basic'), def(front, 'c3s', 'mike', 'basic'), def(front, 'c3s', 'slant-s', 'basic'),
    def(front, 'c2', 'none', 'jv'), def(front, 'c4', 'none', 'jv'), def(front, 'c3s', 'fire', 'jv'), def('bear', 'c1r', 'none', 'jv'),
    def(front, 't2', 'none', 'varsity'), def(front, 'c6', 'none', 'varsity'), def(front, 'c2m', 'none', 'varsity'), def(front, 'c3s', 'corner', 'varsity'),
  ]
}

/** What each tier means, for the screen that offers the plays. */
export const TIER_BLURB: Record<Tier, string> = {
  basic: 'One blocking rule per play, quick throws, Cover 3 and Cover 1 with one blitz.',
  jv: 'Adds reads, timing throws, quarters, Cover 2 and a fire zone.',
  varsity: 'Adds full-field progressions, combination runs and disguised coverages.',
}

export interface Recommended {
  libraryId: string
  name: string
  side: Side
  tier: Tier
  /** the youngest level of this program that runs it (for the level tag on multi-level programs) */
  level: Level
}

const tierIdx = (t: Tier) => TIER_ORDER.indexOf(t)

/** The recommended plays for a program, in install order (offense, then defense; basic tier first). */
export function recommendedFor(team: Pick<Team, 'levels' | 'offense' | 'defense'>): Recommended[] {
  const levels = LEVEL_ORDER.filter((l) => team.levels.includes(l))
  if (!levels.length) levels.push('varsity')
  const top = Math.max(...levels.map((l) => tierIdx(LEVEL_TIER[l])))
  const youngestFor = (t: Tier) => levels.find((l) => tierIdx(LEVEL_TIER[l]) >= tierIdx(t)) ?? levels[levels.length - 1]
  const picks = [...(OFFENSE[team.offense] ?? OFFENSE.spread), ...defensePicks(SCHEME_FRONT[team.defense] ?? '43-over')]
  const out: Recommended[] = []
  for (const t of TIER_ORDER.slice(0, top + 1)) {
    for (const [libraryId, tier] of picks) {
      if (tier !== t) continue
      const p = libraryPlay(libraryId)
      if (!p) continue // a library change that drops a concept must not break onboarding
      out.push({ libraryId, name: p.name, side: p.side, tier, level: youngestFor(tier) })
    }
  }
  // offense first (keeps the install order inside each side)
  return [...out.filter((r) => r.side === 'O'), ...out.filter((r) => r.side !== 'O')]
}

/** The most advanced install tier this program's levels reach (a middle school program: basic). */
export function programTier(levels: Level[]): Tier {
  const ls = levels.length ? levels : (['varsity'] as Level[])
  return TIER_ORDER[Math.max(...ls.map((l) => tierIdx(LEVEL_TIER[l])))]
}

/** Offense concept -> the youngest tier any scheme installs it at (from the starter lists above). */
const CONCEPT_TIER: Map<string, Tier> = (() => {
  const m = new Map<string, Tier>()
  for (const [id, tier] of Object.values(OFFENSE).flat()) {
    const concept = id.split(':')[2]
    const cur = m.get(concept)
    if (!cur || tierIdx(tier) < tierIdx(cur)) m.set(concept, tier)
  }
  return m
})()
/** Defensive pieces by what they ask of young players; a call is as advanced as its hardest piece. */
const COVERAGE_TIER: Record<string, Tier> = { c3s: 'basic', c1r: 'basic', c3b: 'jv', c2: 'jv', c4: 'jv', t2: 'varsity', c6: 'varsity', c2m: 'varsity', c0: 'varsity' }
const PRESSURE_TIER: Record<string, Tier> = { none: 'basic', mike: 'basic', will: 'basic', 'slant-s': 'basic', 'slant-w': 'basic', fire: 'jv', 'te-twist': 'jv', corner: 'varsity' }
const FRONT_TIER: Record<string, Tier> = { bear: 'jv', '46': 'jv' }

/**
 * How much a library play asks of the players running it (the starter book's tiers), so the library
 * can show a middle school coach what fits the age group. Anything unknown counts as varsity.
 */
export function libraryTier(libraryId: string): Tier {
  const [kind, a, b, c] = libraryId.split(':')
  if (kind === 'off') return CONCEPT_TIER.get(b) ?? 'varsity'
  if (kind === 'def') return TIER_ORDER[Math.max(...[FRONT_TIER[a] ?? 'basic', COVERAGE_TIER[b] ?? 'varsity', PRESSURE_TIER[c] ?? 'varsity'].map(tierIdx))]
  return 'varsity'
}

/** True when a library play is within what this program's levels install. */
export const fitsProgram = (libraryId: string, levels: Level[]) => tierIdx(libraryTier(libraryId)) <= tierIdx(programTier(levels))

const norm = (s: string) => s.trim().toLowerCase().replace(/\s+/g, ' ')

/**
 * True when the playbook already has this play: a copy from the library (edited or not), a play with
 * the same name, or (offense) a hand-drawn play of the same concept from the same formation, like
 * the earlier starter "Gun Trips Rt Inside Zone". A coach's own version is never doubled up.
 */
export function alreadyHas(plays: Pick<Play, 'name' | 'side' | 'formation' | 'concept' | 'libraryId'>[], r: Recommended): boolean {
  const lib = libraryPlay(r.libraryId)
  return plays.some((p) => {
    if (p.libraryId === r.libraryId) return true
    if (norm(p.name) === norm(r.name)) return true
    return r.side === 'O' && p.side === 'O' && !!lib && !!p.concept && norm(p.formation) === norm(lib.formation) && norm(p.concept) === norm(lib.concept ?? '')
  })
}

/** Recommended plays not in the playbook yet, limited to the sides this coach may edit. */
export function missingRecommended(team: Pick<Team, 'levels' | 'offense' | 'defense'>, plays: Parameters<typeof alreadyHas>[0], sides: Side[] = ['O', 'D', 'ST']): Recommended[] {
  return recommendedFor(team).filter((r) => sides.includes(r.side) && !alreadyHas(plays, r))
}

/** Lowercase level label used as a tag ("middle school", "jv"), so a feeder staff can filter to its plays. */
export const levelTag = (l: Level) => (LEVELS.find((x) => x.id === l)?.label ?? l).toLowerCase()

/**
 * UUIDv7-style ids: time-ordered, so plays added together keep their install order wherever the
 * book is read in key order. Same shape and uniqueness as crypto.randomUUID().
 */
export function orderedIds(n: number, now = Date.now()): string[] {
  return Array.from({ length: n }, (_, i) => {
    const ms = (now + i).toString(16).padStart(12, '0').slice(-12)
    const r = crypto.randomUUID().replace(/-/g, '')
    const hex = `${ms}7${r.slice(13, 16)}${((parseInt(r[16], 16) & 0x3) | 0x8).toString(16)}${r.slice(17, 32)}`
    return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20, 32)}`
  })
}

/**
 * New playbook plays for `picks`: call numbers continue after the ones in use (never reusing one),
 * and on a program with more than one level each play carries the tag of the youngest level that runs it.
 */
export function buildRecommended(picks: Recommended[], existing: Pick<Play, 'callNumber'>[], levels: Level[], now = Date.now()): Play[] {
  const used = new Set(existing.map((p) => p.callNumber).filter((n): n is number => typeof n === 'number'))
  let n = 1
  const next = () => { while (used.has(n)) n++; used.add(n); return n }
  const ids = orderedIds(picks.length, now)
  const multi = levels.length > 1
  const out: Play[] = []
  picks.forEach((r, i) => {
    const p = libraryPlay(r.libraryId)
    if (!p) return
    const tags = multi ? [...p.tags, levelTag(r.level)] : [...p.tags]
    out.push({ ...structuredClone(p), tags, id: ids[i], callNumber: next(), createdAt: now + i, updatedAt: now + i })
  })
  return out
}

/** Every recommended id is a real library entry (offense catalog or a listed defensive call). */
export function recommendedIdsAreListed(): string[] {
  const listed = new Set([...OFFENSE_CATALOG.map((e) => e.id), ...distinctCalls().map((c) => c.id)])
  const all = [...Object.values(OFFENSE).flat(), ...Object.values(SCHEME_FRONT).flatMap(defensePicks)]
  return all.map(([id]) => id).filter((id) => !listed.has(id))
}
