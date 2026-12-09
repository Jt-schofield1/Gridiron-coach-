/**
 * Defensive library: fronts x coverages x pressures.
 *
 * Every entry resolves to an ordinary model.ts Play (side 'D') whose players carry a serializable
 * `rule` (alignment, pass job, run fit). The 3D sim executes those rules (src/sim3d/defense.ts),
 * re-aligning by rule against whatever offense it faces, so a call cloned into the playbook and
 * edited in the 2D editor (positions, rules) still runs through the same engine.
 */
import type { Action, DefAlign, DefJob, DefRule, DefenseCall, Play, PlayPlayer, RunFit, StrengthSide, Vec, ZoneRule } from '../model'
import { FIELD } from '../model'
import { alignSpot, analyzeFormation, emol, gapX, recN, sideSign, type FormationInfo, type Hash } from './analyze'

type Slot = 'DE_W' | 'DT_W' | 'NT' | 'DT_S' | 'DE_S' | 'WILL' | 'MIKE' | 'SAM' | 'JACK' | 'NB' | 'CB_W' | 'CB_S' | 'FS' | 'SS'

const POS: Record<Slot, string> = {
  DE_W: 'DE', DT_W: 'DT', NT: 'NT', DT_S: 'DT', DE_S: 'DE', WILL: 'WLB', MIKE: 'MLB', SAM: 'SLB', JACK: 'OLB', NB: 'NB',
  CB_W: 'CB', CB_S: 'CB', FS: 'FS', SS: 'SS',
}

interface FrontSlot { align: DefAlign; fit: RunFit; role: string; rush?: boolean }
export interface FrontDef {
  id: string
  name: string
  blurb: string
  /** front seven / eight (DL + box players); the coverage fills the rest */
  slots: Partial<Record<Slot, FrontSlot>>
}

const T = (tech: string, side: StrengthSide, gap: RunFit['gap'], role: string, vsPull?: RunFit['vsPull']): FrontSlot => ({
  align: { kind: 'tech', tech, side, depth: 0.9 }, fit: { gap, side, vsPull }, role, rush: true,
})
const B = (over: 'C' | 'G' | 'T' | 'TE' | 'A' | 'B' | 'C-gap', side: StrengthSide | 'M', gap: RunFit['gap'], fitSide: StrengthSide, role: string, depth = 4.5): FrontSlot => ({
  align: { kind: 'box', over, side, depth }, fit: { gap, side: fitSide }, role,
})
const AP = (side: StrengthSide, role: string, depth = 4.5): FrontSlot => ({ align: { kind: 'apex', side, depth }, fit: { gap: 'force', side, vsPull: 'squeeze' }, role })

export const FRONTS: FrontDef[] = [
  {
    id: '43-over', name: '4-3 Over', blurb: '3-technique to the strength, nose shaded weak',
    slots: {
      DE_W: T('5', 'W', 'C', 'Weak end', 'spill'), DT_W: T('1', 'W', 'A', 'Nose'), DT_S: T('3', 'S', 'B', '3-tech'), DE_S: T('5', 'S', 'C', 'Strong end', 'spill'),
      WILL: B('B', 'W', 'B', 'W', 'Will'), MIKE: B('A', 'S', 'A', 'S', 'Mike'), SAM: AP('S', 'Sam'),
    },
  },
  {
    id: '43-under', name: '4-3 Under', blurb: 'Sam on the line, 3-technique to the weak side',
    slots: {
      DE_W: T('5', 'W', 'C', 'Weak end', 'spill'), DT_W: T('3', 'W', 'B', '3-tech'), DT_S: T('1', 'S', 'A', 'Nose'), DE_S: T('5', 'S', 'C', 'Strong end', 'spill'),
      SAM: { ...T('9', 'S', 'D', 'Sam'), fit: { gap: 'force', side: 'S', vsPull: 'squeeze' } },
      MIKE: B('B', 'S', 'B', 'S', 'Mike'), WILL: B('A', 'W', 'A', 'W', 'Will'),
    },
  },
  {
    id: '34', name: '3-4 Okie', blurb: '5-0-5 with two-gap nose, outside backers on the edge',
    slots: {
      DE_W: T('5', 'W', 'C', 'Weak end'), NT: T('0', 'S', 'A', 'Nose (2-gap)'), DE_S: T('5', 'S', 'C', 'Strong end'),
      JACK: { ...T('9', 'W', 'D', 'Jack'), fit: { gap: 'force', side: 'W', vsPull: 'squeeze' } },
      SAM: { ...T('9', 'S', 'D', 'Sam'), fit: { gap: 'force', side: 'S', vsPull: 'squeeze' } },
      WILL: B('G', 'W', 'B', 'W', 'Will'), MIKE: B('G', 'S', 'B', 'S', 'Mike'),
    },
  },
  {
    id: '425', name: '4-2-5', blurb: 'Nickel at the apex, two backers in the box',
    slots: {
      DE_W: T('5', 'W', 'C', 'Weak end', 'spill'), DT_W: T('1', 'W', 'A', 'Nose'), DT_S: T('3', 'S', 'B', '3-tech'), DE_S: T('5', 'S', 'C', 'Strong end', 'spill'),
      MIKE: B('A', 'S', 'A', 'S', 'Mike'), WILL: B('B', 'W', 'B', 'W', 'Will'), NB: AP('S', 'Nickel'),
    },
  },
  {
    id: '33', name: '3-3 Stack', blurb: 'Backers stacked behind the line, spurs at both apexes',
    slots: {
      DE_W: T('5', 'W', 'C', 'Weak end'), NT: T('0', 'S', 'A', 'Nose'), DE_S: T('5', 'S', 'C', 'Strong end'),
      WILL: B('T', 'W', 'B', 'W', 'Will (stack)'), MIKE: B('C', 'M', 'A', 'W', 'Mike (stack)'), SAM: B('T', 'S', 'B', 'S', 'Sam (stack)'),
      SS: AP('S', 'Spur'), NB: AP('W', 'Bandit'),
    },
  },
  {
    id: '52', name: '5-2 Okie', blurb: 'Nose, two 4-techniques, ends outside, two backers',
    slots: {
      DE_W: { ...T('9', 'W', 'D', 'Weak end'), fit: { gap: 'force', side: 'W', vsPull: 'squeeze' } }, DT_W: T('4', 'W', 'C', 'Weak tackle'), NT: T('0', 'S', 'A', 'Nose (2-gap)'),
      DT_S: T('4', 'S', 'C', 'Strong tackle'), DE_S: { ...T('9', 'S', 'D', 'Strong end'), fit: { gap: 'force', side: 'S', vsPull: 'squeeze' } },
      WILL: B('G', 'W', 'B', 'W', 'Will', 4), MIKE: B('G', 'S', 'B', 'S', 'Mike', 4),
    },
  },
  {
    id: '46', name: '46 Bear', blurb: 'Both guards and the center covered, Jack and Sam stacked strong',
    slots: {
      DE_W: T('5', 'W', 'C', 'Weak end'), DT_W: T('3', 'W', 'B', '3-tech'), NT: T('0', 'S', 'A', 'Nose'), DT_S: T('3', 'S', 'B', '3-tech'),
      SAM: T('7', 'S', 'C', 'Sam'), SS: { ...T('9', 'S', 'D', 'Jack (SS)'), fit: { gap: 'force', side: 'S', vsPull: 'squeeze' } },
      MIKE: B('B', 'W', 'A', 'W', 'Mike', 4), WILL: AP('W', 'Will', 4),
    },
  },
  {
    id: 'bear', name: 'Bear (5-man)', blurb: 'Five on the line: 5-3-0-3-5, Mike in the middle',
    slots: {
      DE_W: T('5', 'W', 'C', 'Weak end'), DT_W: T('3', 'W', 'B', '3-tech'), NT: T('0', 'S', 'A', 'Nose'), DT_S: T('3', 'S', 'B', '3-tech'), SAM: T('5', 'S', 'C', 'Sam (5-tech)'),
      MIKE: B('C', 'M', 'A', 'W', 'Mike', 4.5), WILL: AP('W', 'Will', 4), SS: AP('S', 'Strong safety (box)', 5),
    },
  },
]

// ---------------------------------------------------------------- coverages

interface CovJob { align?: DefAlign; job: DefJob; fit?: RunFit; role?: string }
export interface CoverageDef {
  id: string
  name: string
  blurb: string
  shell: 1 | 2 | 0
  /** jobs for the secondary + whoever covers underneath; called with the slots the front leaves */
  build: (u: Under) => Partial<Record<Slot, CovJob>>
}

const deep = (spot: 'M' | StrengthSide, depth: number): DefAlign => ({ kind: 'deep', spot, depth })
const onRec = (side: StrengthSide, n: 1 | 2 | 3, lev: 'in' | 'out' | 'head', depth: number, off = 1): DefAlign => ({ kind: 'rec', side, n, lev, depth, off })
const Z = (zone: ZoneRule, side?: StrengthSide | 'M'): DefJob => ({ kind: 'zone', zone, side })
const M = (n: 1 | 2 | 3 | 'back', side: StrengthSide, tech: 'press' | 'off' | 'trail' = 'off'): DefJob => ({ kind: 'man', n, side, tech })

/** The underneath defenders the front leaves: overhang strong/weak (apex / outside 9 players), inside backers. */
export interface Under { ovS: Slot; ovW: Slot; inside: Slot[]; all: Slot[] }
function underneath(front: FrontDef): Under {
  const all = Object.keys(front.slots) as Slot[]
  const cand = (side: StrengthSide) => all.filter((s) => {
    const a = front.slots[s]!.align
    if (!['SAM', 'WILL', 'JACK', 'NB', 'MIKE', 'SS'].includes(s)) return false
    return (a.kind === 'apex' && a.side === side) || (a.kind === 'tech' && (a.tech === '9' || a.tech === '7') && a.side === side) || (a.kind === 'box' && a.side === side && (a.over === 'T' || a.over === 'TE'))
  })
  const pick = (side: StrengthSide, fallback: Slot) => {
    const c = cand(side)
    return c.find((s) => front.slots[s]!.align.kind === 'apex') ?? c.find((s) => s === 'NB') ?? c[c.length - 1] ?? fallback
  }
  const ovS = pick('S', 'SS')
  const ovW = pick('W', all.includes('WILL') ? 'WILL' : 'SS')
  const inside = (['MIKE', 'SAM', 'WILL', 'JACK'] as Slot[]).filter((s) => all.includes(s) && s !== ovS && s !== ovW && !(front.slots[s]!.align.kind === 'tech' && front.slots[s]!.rush && s !== 'SAM' && s !== 'JACK'))
  return { ovS, ovW, inside, all }
}

/**
 * Give an underneath job to an overhang. When the overhang is a box safety the coverage already
 * placed (3-3 spur, Bear / 46 strong safety): a deep job stays with him and the underneath job goes
 * to the first free inside backer; any other job is handed to that backer instead.
 */
function put(j: Partial<Record<Slot, CovJob>>, u: Under, s: Slot, job: CovJob) {
  const placed = j[s]
  if (!placed || !['CB_W', 'CB_S', 'FS', 'SS'].includes(s)) { j[s] = job; return }
  const sub = u.inside.find((x) => !j[x])
  if (!sub) return
  const deepJob = placed.job.kind === 'zone' && ['half', 'quarterSafety', 'deepMid', 'deep3', 'quarter'].includes(placed.job.zone)
  if (deepJob) { j[sub] = job; return }
  j[s] = { ...job, align: undefined }
  j[sub] = { ...placed, align: undefined }
}

export const COVERAGES: CoverageDef[] = [
  {
    id: 'c0', name: 'Cover 0', blurb: 'Pure man, no deep help, everybody else comes', shell: 0,
    build: (u) => {
      const j: Partial<Record<Slot, CovJob>> = {
        CB_S: { align: onRec('S', 1, 'in', 1, 0.5), job: M(1, 'S', 'press'), fit: { gap: 'cutback', side: 'S' }, role: 'Man #1' },
        CB_W: { align: onRec('W', 1, 'in', 1, 0.5), job: M(1, 'W', 'press'), fit: { gap: 'cutback', side: 'W' }, role: 'Man #1' },
        FS: { align: onRec('W', 2, 'in', 5), job: M(2, 'W'), fit: { gap: 'alley', side: 'W' }, role: 'Man #2 W' },
        SS: { align: onRec('S', 2, 'in', 5), job: M(2, 'S'), fit: { gap: 'alley', side: 'S' }, role: 'Man #2 S' },
      }
      const rest = [u.ovS, u.ovW, ...u.inside].filter((x, i, arr) => x !== 'SS' && arr.indexOf(x) === i && u.all.includes(x))
      // first free box player takes the back, the next one #3; everybody else blitzes his gap
      rest.forEach((x, i) => {
        if (i === 0) j[x] = { job: M('back', 'S'), role: 'Man back' }
        else if (i === 1) j[x] = { job: M(3, 'S'), role: 'Man #3' }
        else j[x] = { job: { kind: 'blitz', gap: x === 'MIKE' ? 'A' : x === 'WILL' || x === 'JACK' ? 'C' : 'B', side: x === 'WILL' || x === 'JACK' ? 'W' : 'S' }, role: 'Blitz' }
      })
      return j
    },
  },
  {
    id: 'c1r', name: 'Cover 1 Robber', blurb: 'Man under, free safety deep middle, strong safety robs the hole', shell: 1,
    build: (u) => {
      const j: Partial<Record<Slot, CovJob>> = {
        CB_S: { align: onRec('S', 1, 'in', 1, 0.5), job: M(1, 'S', 'press'), fit: { gap: 'cutback', side: 'S' }, role: 'Man #1' },
        CB_W: { align: onRec('W', 1, 'in', 1, 0.5), job: M(1, 'W', 'press'), fit: { gap: 'cutback', side: 'W' }, role: 'Man #1' },
        FS: { align: deep('M', 13), job: Z('deepMid'), fit: { gap: 'deep', side: 'S' }, role: 'Post' },
        SS: { align: { kind: 'box', over: 'C', side: 'M', depth: 9 }, job: Z('robber'), fit: { gap: 'alley', side: 'S' }, role: 'Robber' },
      }
      put(j, u, u.ovS, { job: M(2, 'S'), role: 'Man #2 S' })
      put(j, u, u.ovW, { job: M(2, 'W'), role: 'Man #2 W' })
      const [a, b] = u.inside.filter((x) => !j[x])
      if (a) j[a] = { job: M('back', 'S'), role: 'Man back' }
      else { const rob = (Object.keys(j) as Slot[]).find((k) => k !== 'SS' && k !== 'FS' && j[k]!.job.kind === 'zone'); if (rob) j[rob] = { job: M('back', 'S'), role: 'Man back' } }
      if (b) j[b] = { job: M(3, 'S'), role: 'Man #3' }
      return j
    },
  },
  {
    id: 'c2', name: 'Cover 2', blurb: 'Two deep halves, corners squat in the flat and force', shell: 2,
    build: (u) => {
      const j: Partial<Record<Slot, CovJob>> = {
        CB_S: { align: onRec('S', 1, 'out', 5, 1), job: Z('flat', 'S'), fit: { gap: 'force', side: 'S', vsPull: 'squeeze' }, role: 'Flat / force' },
        CB_W: { align: onRec('W', 1, 'out', 5, 1), job: Z('flat', 'W'), fit: { gap: 'force', side: 'W', vsPull: 'squeeze' }, role: 'Flat / force' },
        FS: { align: deep('W', 12), job: Z('half', 'W'), fit: { gap: 'alley', side: 'W' }, role: 'Deep 1/2' },
        SS: { align: deep('S', 12), job: Z('half', 'S'), fit: { gap: 'alley', side: 'S' }, role: 'Deep 1/2' },
      }
      put(j, u, u.ovS, { job: Z('hookCurl', 'S'), role: 'Curl' })
      put(j, u, u.ovW, { job: Z('hookCurl', 'W'), role: 'Curl' })
      for (const s of u.inside) if (!j[s]) j[s] = { job: Z('hole', 'M'), role: 'Middle hook' }
      return j
    },
  },
  {
    id: 't2', name: 'Tampa 2', blurb: 'Cover 2 with the Mike running the deep middle', shell: 2,
    build: (u) => {
      const base = COVERAGES[2].build(u)
            const m = u.inside.includes('MIKE') ? 'MIKE' : u.inside[0]
      if (m) base[m] = { job: Z('tampa', 'M'), role: 'Tampa (deep middle)' }
      return base
    },
  },
  {
    id: 'c3s', name: 'Cover 3 Sky', blurb: 'Corners and free safety in thirds, strong safety rolls to the curl / flat', shell: 1,
    build: (u) => {
      const j: Partial<Record<Slot, CovJob>> = {
        CB_S: { align: onRec('S', 1, 'out', 7, 1), job: Z('deep3', 'S'), fit: { gap: 'cutback', side: 'S' }, role: 'Deep 1/3' },
        CB_W: { align: onRec('W', 1, 'out', 7, 1), job: Z('deep3', 'W'), fit: { gap: 'cutback', side: 'W' }, role: 'Deep 1/3' },
        FS: { align: deep('M', 13), job: Z('deepMid'), fit: { gap: 'deep', side: 'S' }, role: 'Deep middle' },
        SS: { align: { kind: 'apex', side: 'S', depth: 6 }, job: Z('curlFlat', 'S'), fit: { gap: 'force', side: 'S', vsPull: 'squeeze' }, role: 'Curl / flat (sky)' },
      }
      put(j, u, u.ovS, { job: Z('hookCurl', 'S'), role: 'Hook / curl' })
      put(j, u, u.ovW, { job: Z('curlFlat', 'W'), role: 'Curl / flat' })
      for (const s of u.inside) if (!j[s]) j[s] = { job: Z(u.ovS !== 'SS' ? 'hole' : 'hookCurl', 'M'), role: 'Hook' }
      return j
    },
  },
  {
    id: 'c3b', name: 'Cover 3 Buzz', blurb: 'Thirds, strong safety buzzes to the hook, overhang takes the flat', shell: 1,
    build: (u) => {
      const j = COVERAGES[4].build(u)
            j.SS = { align: { kind: 'box', over: 'T', side: 'S', depth: 8 }, job: Z('hookCurl', 'S'), fit: { gap: 'alley', side: 'S' }, role: 'Buzz (hook)' }
      put(j, u, u.ovS, { job: Z('curlFlat', 'S'), role: 'Curl / flat', fit: { gap: 'force', side: 'S', vsPull: 'squeeze' } })
      for (const s of u.inside) if (!j[s]) j[s] = { job: Z('hookCurl', 'W'), role: 'Hook' }
      return j
    },
  },
  {
    id: 'c4', name: 'Quarters', blurb: 'Four deep, safeties read #2, corners on #1 vertical', shell: 2,
    build: (u) => {
      const j: Partial<Record<Slot, CovJob>> = {
        CB_S: { align: onRec('S', 1, 'in', 7, 0.5), job: Z('quarter', 'S'), fit: { gap: 'cutback', side: 'S' }, role: 'Deep 1/4' },
        CB_W: { align: onRec('W', 1, 'in', 7, 0.5), job: Z('quarter', 'W'), fit: { gap: 'cutback', side: 'W' }, role: 'Deep 1/4' },
        FS: { align: deep('W', 10), job: Z('quarterSafety', 'W'), fit: { gap: 'alley', side: 'W' }, role: 'Read #2' },
        SS: { align: deep('S', 10), job: Z('quarterSafety', 'S'), fit: { gap: 'alley', side: 'S' }, role: 'Read #2' },
      }
      put(j, u, u.ovS, { job: Z('curlFlat', 'S'), role: 'Curl / flat', fit: { gap: 'force', side: 'S', vsPull: 'squeeze' } })
      put(j, u, u.ovW, { job: Z('curlFlat', 'W'), role: 'Curl / flat', fit: { gap: 'force', side: 'W', vsPull: 'squeeze' } })
      for (const s of u.inside) if (!j[s]) j[s] = { job: Z('hole', 'M'), role: 'Hook' }
      return j
    },
  },
  {
    id: 'c2m', name: '2-Man', blurb: 'Man under with trail technique, two deep halves over the top', shell: 2,
    build: (u) => {
      const j: Partial<Record<Slot, CovJob>> = {
        CB_S: { align: onRec('S', 1, 'in', 1, 0.6), job: M(1, 'S', 'trail'), fit: { gap: 'cutback', side: 'S' }, role: 'Trail #1' },
        CB_W: { align: onRec('W', 1, 'in', 1, 0.6), job: M(1, 'W', 'trail'), fit: { gap: 'cutback', side: 'W' }, role: 'Trail #1' },
        FS: { align: deep('W', 13), job: Z('half', 'W'), fit: { gap: 'alley', side: 'W' }, role: 'Deep 1/2' },
        SS: { align: deep('S', 13), job: Z('half', 'S'), fit: { gap: 'alley', side: 'S' }, role: 'Deep 1/2' },
      }
      put(j, u, u.ovS, { job: M(2, 'S', 'trail'), role: 'Trail #2' })
      put(j, u, u.ovW, { job: M(2, 'W', 'trail'), role: 'Trail #2' })
      const [a, b] = u.inside.filter((x) => !j[x])
      if (a) j[a] = { job: M('back', 'S'), role: 'Man back' }
      else { const rob = (Object.keys(j) as Slot[]).find((k) => k !== 'SS' && k !== 'FS' && j[k]!.job.kind === 'zone'); if (rob) j[rob] = { job: M('back', 'S'), role: 'Man back' } }
      if (b) j[b] = { job: M(3, 'S'), role: 'Man #3' }
      return j
    },
  },
  {
    id: 'c6', name: 'Cover 6', blurb: 'Quarters to the strength, Cover 2 to the weak side', shell: 2,
    build: (u) => {
      const q = COVERAGES[6].build(u)
      const c2 = COVERAGES[2].build(u)
            return { ...q, CB_W: c2.CB_W, FS: c2.FS, [u.ovW]: c2[u.ovW] }
    },
  },
]

// ---------------------------------------------------------------- pressures

export interface PressureDef {
  id: string
  name: string
  blurb: string
  /** coverage forced by the pressure (fire zones play 3-under 3-deep), or undefined to keep the call */
  forces?: string
  apply: (slots: Map<Slot, DefRule>) => void
}

const rushOf = (r: DefRule) => (r.job.kind === 'rush' ? r.job : null)

export const PRESSURES: PressureDef[] = [
  { id: 'none', name: 'Base (4-man rush)', blurb: 'Front rushes, everybody else covers', apply: () => {} },
  {
    id: 'mike', name: 'Mike blitz', blurb: 'Mike fires through the strong A gap',
    apply: (m) => { const r = m.get('MIKE'); if (r) { r.job = { kind: 'blitz', gap: 'A', side: 'S' }; r.role = 'Mike blitz (A)'; r.fit = { gap: 'A', side: 'S' } } },
  },
  {
    id: 'will', name: 'Will blitz', blurb: 'Will fires through the weak B gap',
    apply: (m) => { const r = m.get('WILL'); if (r) { r.job = { kind: 'blitz', gap: 'B', side: 'W' }; r.role = 'Will blitz (B)'; r.fit = { gap: 'B', side: 'W' } } },
  },
  {
    id: 'fire', name: 'Fire zone', blurb: 'Mike and Will blitz, weak end drops: 3 under, 3 deep', forces: 'c3s',
    apply: (m) => {
      const mike = m.get('MIKE'), will = m.get('WILL'), de = m.get('DE_W')
      if (mike) { mike.job = { kind: 'blitz', gap: 'A', side: 'W' }; mike.role = 'Blitz (weak A)'; mike.fit = { gap: 'A', side: 'W' } }
      if (will) { will.job = { kind: 'blitz', gap: 'B', side: 'W', delay: 0.1 }; will.role = 'Blitz (weak B)'; will.fit = { gap: 'B', side: 'W' } }
      if (de) { de.job = { kind: 'zone', zone: 'hookCurl', side: 'W' }; de.role = 'Drop (hook / curl)' }
    },
  },
  {
    id: 'corner', name: 'Corner blitz', blurb: 'Boundary corner comes off the edge, free safety rotates to the vacated third', forces: 'c3s',
    apply: (m) => {
      const cb = m.get('CB_W'), fs = m.get('FS'), ss = m.get('SS')
      if (cb) { cb.align = onRec('W', 1, 'in', 4, 1.5); cb.job = { kind: 'blitz', gap: 'D', side: 'W' }; cb.role = 'Corner blitz'; cb.fit = { gap: 'force', side: 'W', vsPull: 'spill' } }
      if (fs) { fs.align = deep('W', 12); fs.job = Z('deep3', 'W'); fs.role = 'Deep 1/3 (rotate)' }
      if (ss) { ss.align = deep('M', 12); ss.job = Z('deepMid'); ss.role = 'Deep middle (rotate)'; ss.fit = { gap: 'deep', side: 'S' } }
    },
  },
  {
    id: 'te-twist', name: 'T-E twist', blurb: 'Strong tackle penetrates outside, end loops under the tackle',
    apply: (m) => {
      const t = m.get('DT_S') ?? m.get('NT'), e = m.get('DE_S')
      const tr = t && rushOf(t), er = e && rushOf(e)
      if (t && tr) { t.job = { ...tr, gap: 'C', side: 'S' }; t.role = 'Twist: penetrator' }
      if (e && er) { e.job = { ...er, contain: false, stunt: { gap: 'B', side: 'S', delay: 0.45 } }; e.role = 'Twist: looper' }
    },
  },
  {
    id: 'slant-s', name: 'Slant strong', blurb: 'Every down lineman slants one gap to the strength',
    apply: (m) => {
      for (const [k, r] of m) {
        const rr = rushOf(r)
        if (!rr || !['DE_W', 'DT_W', 'NT', 'DT_S', 'DE_S'].includes(k)) continue
        const gaps = ['D', 'C', 'B', 'A', 'A', 'B', 'C', 'D'] as const // weak D .. strong D
        const sides: StrengthSide[] = ['W', 'W', 'W', 'W', 'S', 'S', 'S', 'S']
        const i = rr.side === 'W' ? 3 - 'ABCD'.indexOf(rr.gap) : 4 + 'ABCD'.indexOf(rr.gap)
        const j = Math.min(7, i + 1)
        r.job = { ...rr, gap: gaps[j], side: sides[j] }
        r.fit = { ...r.fit, gap: gaps[j], side: sides[j] }
        r.role = `${r.role} (slant)`
      }
    },
  },
  {
    id: 'slant-w', name: 'Slant weak', blurb: 'Every down lineman slants one gap away from the strength',
    apply: (m) => {
      for (const [k, r] of m) {
        const rr = rushOf(r)
        if (!rr || !['DE_W', 'DT_W', 'NT', 'DT_S', 'DE_S'].includes(k)) continue
        const gaps = ['D', 'C', 'B', 'A', 'A', 'B', 'C', 'D'] as const
        const sides: StrengthSide[] = ['W', 'W', 'W', 'W', 'S', 'S', 'S', 'S']
        const i = rr.side === 'W' ? 3 - 'ABCD'.indexOf(rr.gap) : 4 + 'ABCD'.indexOf(rr.gap)
        const j = Math.max(0, i - 1)
        r.job = { ...rr, gap: gaps[j], side: sides[j] }
        r.fit = { ...r.fit, gap: gaps[j], side: sides[j] }
        r.role = `${r.role} (slant)`
      }
    },
  },
]

// ---------------------------------------------------------------- builder

/** Default call for each onboarding defensive scheme id (src/playbook/formations.ts SCHEMES.defense). */
export const SCHEME_DEFAULT_CALL: Record<string, DefenseCall> = {
  '43': { front: '43-over', coverage: 'c3s', pressure: 'none' },
  '34': { front: '34', coverage: 'c3s', pressure: 'none' },
  '425': { front: '425', coverage: 'c4', pressure: 'none' },
  '33': { front: '33', coverage: 'c3s', pressure: 'none' },
  '53': { front: '52', coverage: 'c3s', pressure: 'none' },
}

const SLOTS_ORDER: Slot[] = ['DE_W', 'DT_W', 'NT', 'DT_S', 'DE_S', 'JACK', 'WILL', 'MIKE', 'SAM', 'NB', 'CB_W', 'CB_S', 'FS', 'SS']

/** Rules (one per defender) for a call; the box/secondary split depends on the front. */
export function callRules(call: DefenseCall): { id: Slot; pos: string; rule: DefRule }[] {
  const front = FRONTS.find((f) => f.id === call.front) ?? FRONTS[0]
  const pressure = PRESSURES.find((p) => p.id === call.pressure) ?? PRESSURES[0]
  const covId = pressure.forces && !['c0', 'c1r'].includes(call.coverage) ? pressure.forces : call.coverage
  const cov = COVERAGES.find((c) => c.id === covId) ?? COVERAGES[4]
  const box = Object.keys(front.slots) as Slot[]
  const m = new Map<Slot, DefRule>()
  for (const s of box) {
    const fs = front.slots[s]!
    const job: DefJob = fs.rush
      ? { kind: 'rush', gap: fs.fit.gap === 'force' || fs.fit.gap === 'D' ? 'D' : (fs.fit.gap as 'A' | 'B' | 'C'), side: fs.fit.side, contain: fs.fit.gap === 'C' || fs.fit.gap === 'D' || fs.fit.gap === 'force' }
      : { kind: 'zone', zone: 'hookCurl', side: 'M' }
    m.set(s, { align: fs.align, job, fit: fs.fit, role: fs.role })
  }
  const jobs = cov.build(underneath(front))
  // the secondary: two corners and two safeties always exist (a box SS keeps its front spot unless the coverage moves him)
  for (const s of ['CB_W', 'CB_S', 'FS', 'SS'] as Slot[]) if (!m.has(s)) m.set(s, { align: deep('M', 12), job: Z('deepMid'), fit: { gap: 'deep', side: 'S' }, role: s })
  for (const [s, cj] of Object.entries(jobs) as [Slot, CovJob][]) {
    const r = m.get(s)
    if (!r || !cj) continue
    const onLine = r.align.kind === 'tech'
    if (cj.align) r.align = cj.align
    r.job = cj.job
    if (cj.fit) r.fit = cj.fit
    if (cj.role) r.role = onLine && cj.job.kind !== 'rush' ? `${r.role}: ${cj.role}` : cj.role
  }
  // man under: somebody must have the back. With a two-backer front the weak edge drops on him.
  const rulesNow = [...m.values()]
  if (rulesNow.some((r) => r.job.kind === 'man') && !rulesNow.some((r) => r.job.kind === 'man' && r.job.n === 'back')) {
    const e = m.get('DE_W') ?? m.get('JACK')
    if (e) { e.job = M('back', 'S'); e.role = `${e.role}: man back` }
  }
  pressure.apply(m)
  // keep at most 11: drop surplus box players (never happens with the fronts above)
  const out = SLOTS_ORDER.filter((s) => m.has(s)).map((s) => ({ id: s, pos: POS[s], rule: m.get(s)! }))
  return out.slice(0, 11)
}

/** Spot for a rule against an analysed formation, kept onside and in bounds. */
export function ruleSpot(f: FormationInfo, r: DefRule): Vec {
  const p = alignSpot(f, r.align)
  const lim = FIELD.width / 2 - 1
  return { x: Math.max(-lim, Math.min(lim, p.x)), y: Math.max(0.8, p.y) }
}

/** Separate defenders that would line up on top of each other (deterministic, keeps line players on the line). */
function spread(players: PlayPlayer[]) {
  for (let it = 0; it < 6; it++) {
    for (let i = 0; i < players.length; i++) for (let j = i + 1; j < players.length; j++) {
      const a = players[i].at, b = players[j].at
      const dx = b.x - a.x, dy = b.y - a.y
      const d = Math.hypot(dx, dy)
      if (d >= 1.1) continue
      const push = (1.1 - d) / 2 + 0.01
      const ux = d > 1e-6 ? dx / d : 1
      const uy = d > 1e-6 ? dy / d : 0
      // move along x only for line players, freely for others
      a.x -= ux * push; b.x += ux * push
      if (a.y > 1.5) a.y -= uy * push
      if (b.y > 1.5) b.y += uy * push
    }
  }
}

/** Display actions (what the 2D editor draws) for a rule at a spot. */
export function ruleActions(f: FormationInfo, r: DefRule, at: Vec): Action[] {
  const j = r.job
  const s = (side?: StrengthSide | 'M') => (side === 'M' || !side ? f.strength : sideSign(f, side))
  const fc = f.fieldCenterX
  const v = (x: number, y: number): Vec => ({ x: Math.round(x * 10) / 10, y: Math.round(y * 10) / 10 })
  switch (j.kind) {
    case 'rush': {
      const x = gapX(f, j.gap, sideSign(f, j.side))
      const pts = [v(x, -1.2)]
      if (j.stunt) pts.push(v(gapX(f, j.stunt.gap, sideSign(f, j.stunt.side)), -3))
      else pts.push(v(j.contain ? x + sideSign(f, j.side) * 1.5 : x, -5.5))
      return [{ kind: 'blitz', path: pts, label: j.contain ? 'contain' : undefined }]
    }
    case 'blitz': {
      const x = gapX(f, j.gap, sideSign(f, j.side))
      return [{ kind: 'blitz', path: [v(x, -0.5), v(f.center.x + (x - f.center.x) * 0.3, -6)], t0: j.delay }]
    }
    case 'man': {
      const side = sideSign(f, j.side)
      const tgt = j.n === 'back' ? f.backs[0] : recN(f, side, j.n)
      return tgt ? [{ kind: 'man', path: [v(tgt.at.x, Math.max(at.y, tgt.at.y + 2))], target: tgt.id, label: `man ${j.n}` }] : [{ kind: 'zone', path: [v(at.x, 8)], label: 'hole' }]
    }
    case 'spy':
      return [{ kind: 'zone', path: [v(f.center.x, 5)], label: 'spy' }]
    case 'zone': {
      const sd = s(j.side)
      const L = FIELD.width / 2
      const spot: Record<ZoneRule, () => Vec> = {
        deep3: () => v(fc + sd * (L - 0) * 0.62, 16),
        deepMid: () => v(fc, 17),
        half: () => v(fc + sd * 11.5, 17),
        quarter: () => v(fc + sd * 16, 15),
        quarterSafety: () => v(fc + sd * 6, 14),
        curlFlat: () => v((emol(f, sd).x + (recN(f, sd, 1)?.at.x ?? emol(f, sd).x + sd * 10)) / 2, 9),
        hookCurl: () => v(emol(f, sd).x - sd * 0.5 + (j.side === 'M' ? 0 : sd * 2), 9),
        hole: () => v(f.center.x, 9),
        flat: () => v(emol(f, sd).x + sd * 9, 4),
        tampa: () => v(f.center.x, 17),
        robber: () => v(f.center.x, 11),
      }
      const labels: Record<ZoneRule, string> = {
        deep3: 'deep 1/3', deepMid: 'deep middle', half: 'deep 1/2', quarter: 'deep 1/4', quarterSafety: 'quarter (read #2)', curlFlat: 'curl / flat',
        hookCurl: 'hook / curl', hole: 'hole', flat: 'flat', tampa: 'tampa middle', robber: 'robber',
      }
      return [{ kind: 'zone', path: [spot[j.zone]()], label: labels[j.zone] }]
    }
  }
}

export function callName(call: DefenseCall): string {
  const f = FRONTS.find((x) => x.id === call.front)?.name ?? call.front
  const c = COVERAGES.find((x) => x.id === call.coverage)?.name ?? call.coverage
  const p = PRESSURES.find((x) => x.id === call.pressure)
  return `${f} ${c}${p && p.id !== 'none' ? ` ${p.name}` : ''}`
}

/**
 * Build the defensive Play for a call, aligned against an offensive formation
 * (default: a balanced pro formation so the play draws sensibly in the 2D editor).
 */
export function buildDefense(call: DefenseCall, offense?: Pick<Play, 'players'> | null, hash: Hash = 'M'): Omit<Play, 'id' | 'createdAt' | 'updatedAt'> {
  const f = analyzeFormation(offense?.players ?? DEFAULT_LOOK, hash)
  const players = alignDefenders(f, callRules(call).map(({ id, pos, rule }) => ({ id, pos, team: 'D' as const, at: { x: 0, y: 0 }, actions: [], rule })))
  return {
    name: callName(call), side: 'D', formation: FRONTS.find((x) => x.id === call.front)?.name ?? call.front,
    concept: COVERAGES.find((x) => x.id === call.coverage)?.name, type: call.pressure !== 'none' ? 'pressure' : 'coverage',
    tags: call.pressure !== 'none' ? ['blitz'] : [], players, call: { ...call, autoAlign: true }, libraryId: `def:${call.front}:${call.coverage}:${call.pressure}`,
  }
}

/** (Re-)align rule-carrying defenders against a formation; also refreshes their display actions. */
export function alignDefenders(f: FormationInfo, players: PlayPlayer[]): PlayPlayer[] {
  const out = players.map((p) => (p.rule ? { ...p, at: ruleSpot(f, p.rule) } : { ...p }))
  spread(out)
  for (const p of out) if (p.rule) p.actions = ruleActions(f, p.rule, p.at)
  return out
}

/** Every combination, for browsing (the catalog filters out illegal pairs). */
export function allCalls(): DefenseCall[] {
  const out: DefenseCall[] = []
  for (const f of FRONTS) for (const c of COVERAGES) for (const p of PRESSURES) out.push({ front: f.id, coverage: c.id, pressure: p.id })
  return out
}

/** Balanced pro look (11 personnel, TE right) used when no offense is given. */
const DEFAULT_LOOK: Pick<PlayPlayer, 'id' | 'pos' | 'at'>[] = [
  { id: 'LT', pos: 'LT', at: { x: -4.4, y: -0.6 } }, { id: 'LG', pos: 'LG', at: { x: -2.2, y: -0.6 } }, { id: 'C', pos: 'C', at: { x: 0, y: -0.5 } },
  { id: 'RG', pos: 'RG', at: { x: 2.2, y: -0.6 } }, { id: 'RT', pos: 'RT', at: { x: 4.4, y: -0.6 } }, { id: 'Y', pos: 'Y', at: { x: 6.6, y: -0.7 } },
  { id: 'QB', pos: 'QB', at: { x: 0, y: -4 } }, { id: 'RB', pos: 'RB', at: { x: 0, y: -7 } },
  { id: 'X', pos: 'X', at: { x: -18, y: -1 } }, { id: 'Z', pos: 'Z', at: { x: 18, y: -1 } }, { id: 'H', pos: 'H', at: { x: -10, y: -1.5 } },
]
