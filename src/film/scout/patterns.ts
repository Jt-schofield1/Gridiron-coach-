/**
 * Scouting pattern engine. Pure TypeScript: no React, no Dexie.
 *
 * Input: film plays with coach-confirmed tags (AI suggestions never count
 * until the coach confirms them). Output: situational splits, "tells"
 * (conditional tendencies ranked by a Wilson score lower bound so small
 * samples can't rank high), favourite plays per situation, formation-by-hash
 * tendencies and a plain-language "what to look for" list.
 */
import type { PlayTags } from '../model'
import {
  BACKFIELD_LABEL, CONCEPT_LABEL, CONCEPTS, FIELD_ZONE_LABEL, FIELD_ZONES, MOTION_LABEL, backSide, fieldZone,
  type Backfield, type Concept, type FieldZone, type MotionKind, type Personnel, type Side,
} from './vocab'

// ------------------------------------------------------------------ inputs

export interface ScoutPlay {
  id: string
  filmId?: string
  /** play number within its film (0-based) */
  index?: number
  tags: PlayTags
}

type Kind = 'run' | 'pass' | 'screen' | 'rpo'
const SCRIMMAGE = new Set<string>(['run', 'pass', 'screen', 'rpo'])

/** Only scrimmage plays the coach has tagged with down, distance and play type count. */
export function confirmedPlays<T extends ScoutPlay>(plays: T[]): T[] {
  return plays.filter((p) => !!p.tags.down && p.tags.distance !== undefined && !!p.tags.playType && SCRIMMAGE.has(p.tags.playType))
}

export type DistBucket = 'short' | 'medium' | 'long'
export const DIST_LABEL: Record<DistBucket, string> = { short: 'short', medium: 'medium', long: 'long' }

/** Yards to go. "& goal" (0) means the goal line: use field position when we have it. */
export function yardsToGo(t: Pick<PlayTags, 'distance' | 'yardLine'>): number {
  if (t.distance === 0) return t.yardLine !== undefined ? Math.max(1, 100 - t.yardLine) : 3
  return t.distance ?? 10
}
export const distBucket = (yards: number): DistBucket => (yards <= 3 ? 'short' : yards <= 6 ? 'medium' : 'long')

const ORD = ['', '1st', '2nd', '3rd', '4th']
export const ddKey = (t: PlayTags) => `${ORD[t.down ?? 0]} & ${distBucket(yardsToGo(t))}`
const DD_ORDER = [1, 2, 3, 4].flatMap((d) => (['short', 'medium', 'long'] as const).map((b) => `${ORD[d]} & ${b}`))

const kindOf = (t: PlayTags): Kind => t.playType as Kind
const isRun = (t: PlayTags) => t.playType === 'run'
const isPassish = (t: PlayTags) => t.playType === 'pass' || t.playType === 'screen'

/** Field side (wide side) from the hash: ball on the left hash -> field is to the right. */
export function fieldSide(hash: PlayTags['hash']): Side | null {
  return hash === 'L' ? 'R' : hash === 'R' ? 'L' : null
}
const other = (s: Side): Side => (s === 'L' ? 'R' : 'L')

/** Strength relative to the field: set to the wide side or into the boundary. */
export function strengthTo(t: PlayTags): 'field' | 'boundary' | null {
  const f = fieldSide(t.hash)
  if (!f || !t.strength) return null
  return t.strength === f ? 'field' : 'boundary'
}

// ------------------------------------------------------------------ statistics

/**
 * Lower bound of the Wilson score interval for k successes in n trials.
 * z = 1.96 (95% two-sided). 3 of 3 -> 0.44, 9 of 10 -> 0.60, 18 of 20 -> 0.70.
 */
export function wilsonLower(k: number, n: number, z = 1.96): number {
  if (n <= 0) return 0
  const p = k / n
  const z2 = z * z
  const centre = p + z2 / (2 * n)
  const margin = z * Math.sqrt((p * (1 - p)) / n + z2 / (4 * n * n))
  return Math.max(0, (centre - margin) / (1 + z2 / n))
}

/** Below this many plays a finding is an "early read". */
export const EARLY_READ_N = 5

// ------------------------------------------------------------------ splits

export interface Split {
  n: number
  run: number
  pass: number
  screen: number
  rpo: number
  /** run share of all scrimmage plays (rpo counts as neither) */
  runPct: number
  /** pass + screen share */
  passPct: number
  avgGain: number | null
  concepts: { concept: Concept; n: number }[]
  formations: { name: string; n: number }[]
  playIds: string[]
  early: boolean
}

const round = (v: number, k = 100) => Math.round(v * k) / k

export function split(plays: ScoutPlay[]): Split {
  const c = { run: 0, pass: 0, screen: 0, rpo: 0 }
  let g = 0
  let gn = 0
  const concepts = new Map<Concept, number>()
  const forms = new Map<string, number>()
  for (const { tags: t } of plays) {
    c[kindOf(t)]++
    if (typeof t.gain === 'number') { g += t.gain; gn++ }
    if (t.concept) concepts.set(t.concept, (concepts.get(t.concept) ?? 0) + 1)
    if (t.formation) forms.set(t.formation, (forms.get(t.formation) ?? 0) + 1)
  }
  const n = plays.length
  const top = <K extends string>(m: Map<K, number>) => [...m].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0])).slice(0, 3)
  return {
    n, ...c,
    runPct: n ? round(c.run / n) : 0,
    passPct: n ? round((c.pass + c.screen) / n) : 0,
    avgGain: gn ? round(g / gn, 10) : null,
    concepts: top(concepts).map(([concept, k]) => ({ concept, n: k })),
    formations: top(forms).map(([name, k]) => ({ name, n: k })),
    playIds: plays.map((p) => p.id),
    early: n < EARLY_READ_N,
  }
}

export interface Breakdown { key: string; label: string; split: Split }

function breakdown(plays: ScoutPlay[], key: (t: PlayTags) => string | undefined | null, label: (k: string) => string, order?: string[]): Breakdown[] {
  const m = new Map<string, ScoutPlay[]>()
  for (const p of plays) {
    const k = key(p.tags)
    if (k === undefined || k === null) continue
    if (!m.has(k)) m.set(k, [])
    m.get(k)!.push(p)
  }
  const rows = [...m].map(([k, ps]) => ({ key: k, label: label(k), split: split(ps) }))
  if (order) return rows.sort((a, b) => order.indexOf(a.key) - order.indexOf(b.key))
  return rows.sort((a, b) => b.split.n - a.split.n || a.label.localeCompare(b.label))
}

// ------------------------------------------------------------------ features (conditions)

export type FeatureKey = 'personnel' | 'formation' | 'backfield' | 'backSet' | 'motion' | 'motionKind' | 'strengthTo' | 'dd' | 'down' | 'zone' | 'hash'

export interface Feature { key: FeatureKey; value: string }

/** Order features appear in a sentence ("12 personnel from Pistol with jet motion on 3rd & short in the red zone"). */
const KEY_ORDER: FeatureKey[] = ['personnel', 'formation', 'backfield', 'backSet', 'motionKind', 'motion', 'strengthTo', 'dd', 'down', 'zone', 'hash']
/** Pairs that say the same thing twice. */
const NESTED: [FeatureKey, FeatureKey][] = [['dd', 'down'], ['motion', 'motionKind'], ['backfield', 'backSet']]

const ZONE_PHRASE: Record<FieldZone, string> = {
  'backed-up': 'backed up', own: 'in their own territory', midfield: 'around midfield', plus: 'in plus territory', red: 'in the red zone', goal: 'on the goal line',
}
const HASH_WORD: Record<string, string> = { L: 'the left hash', M: 'the middle', R: 'the right hash' }

export function featuresOf(t: PlayTags): Feature[] {
  const f: Feature[] = []
  if (t.personnel) f.push({ key: 'personnel', value: t.personnel })
  if (t.formation) f.push({ key: 'formation', value: t.formation })
  if (t.backfield) f.push({ key: 'backfield', value: t.backfield })
  // Either-side version of an offset back, so "runs go to the back's side" can show up across both.
  if (t.backfield === 'offset-l' || t.backfield === 'offset-r') f.push({ key: 'backSet', value: 'offset' })
  if (t.backfield === 'gun-l' || t.backfield === 'gun-r') f.push({ key: 'backSet', value: 'gun-offset' })
  if (t.motion) {
    f.push({ key: 'motion', value: t.motion === 'none' ? 'no' : 'yes' })
    if (t.motion !== 'none') f.push({ key: 'motionKind', value: t.motion })
  }
  const st = strengthTo(t)
  if (st) f.push({ key: 'strengthTo', value: st })
  f.push({ key: 'dd', value: ddKey(t) })
  f.push({ key: 'down', value: String(t.down) })
  const z = fieldZone(t.yardLine)
  if (z) f.push({ key: 'zone', value: z })
  if (t.hash) f.push({ key: 'hash', value: t.hash })
  return f
}

export function featurePhrase(f: Feature): string {
  switch (f.key) {
    case 'personnel': return `${f.value} personnel`
    case 'formation': return `from ${f.value}`
    case 'backSet': return f.value === 'offset' ? 'from offset I' : 'from the gun with the back offset'
    case 'backfield': return f.value === 'empty' ? 'from an empty backfield' : `from ${BACKFIELD_LABEL[f.value as Backfield].replace(/^I$/, 'the I')}`
    case 'motion': return f.value === 'yes' ? 'with motion' : 'with no motion'
    case 'motionKind': return `with ${MOTION_LABEL[f.value as MotionKind].toLowerCase()} motion`
    case 'strengthTo': return f.value === 'field' ? 'with strength to the field' : 'with strength into the boundary'
    case 'dd': return `on ${f.value}`
    case 'down': return `on ${ORD[Number(f.value)]} down`
    case 'zone': return ZONE_PHRASE[f.value as FieldZone]
    case 'hash': return f.value === 'M' ? 'from the middle of the field' : `from ${HASH_WORD[f.value]}`
  }
}

export function conditionPhrase(c: Feature[]): string {
  if (!c.length) return 'All plays'
  const s = [...c].sort((a, b) => KEY_ORDER.indexOf(a.key) - KEY_ORDER.indexOf(b.key)).map(featurePhrase).join(' ')
  return s[0].toUpperCase() + s.slice(1)
}

const featId = (f: Feature) => `${f.key}=${f.value}`

// ------------------------------------------------------------------ outcomes

type Dir = 'motion' | 'strength' | 'field' | 'back'

export interface Outcome {
  id: string
  family: 'type' | 'concept' | 'direction'
  eligible: (t: PlayTags) => boolean
  hit: (t: PlayTags) => boolean
  /** fixed baseline (null = the team's overall rate) */
  baseline: number | null
  /** "9 of 10 runs went to the motion side" */
  stat: (k: number, n: number) => string
  /** short version for "what to look for" */
  short: string
}

const dirSide = (d: Dir, t: PlayTags): Side | null => {
  if (d === 'motion') return t.motion && t.motion !== 'none' && t.motionTo ? t.motionTo : null
  if (d === 'strength') return t.strength ?? null
  if (d === 'field') return fieldSide(t.hash)
  return backSide(t.backfield)
}
const DIR_WORDS: Record<Dir, [string, string]> = {
  motion: ['to the motion side', 'away from the motion'],
  strength: ['to the strength', 'to the weak side'],
  field: ['to the field', 'into the boundary'],
  back: ["to the back's side", 'away from the back'],
}

const pctTxt = (k: number, n: number) => `${Math.round((k / n) * 100)}%`

function outcomes(): Outcome[] {
  const scrim = () => true
  const out: Outcome[] = [
    { id: 'run', family: 'type', eligible: scrim, hit: isRun, baseline: null, stat: (k, n) => `${pctTxt(k, n)} run (${k} of ${n})`, short: 'run' },
    { id: 'pass', family: 'type', eligible: scrim, hit: isPassish, baseline: null, stat: (k, n) => `${pctTxt(k, n)} pass (${k} of ${n})`, short: 'pass' },
  ]
  for (const c of CONCEPTS) {
    out.push({
      id: `concept:${c}`, family: 'concept', eligible: (t) => !!t.concept, hit: (t) => t.concept === c, baseline: null,
      stat: (k, n) => `${k} of ${n} were ${CONCEPT_LABEL[c].toLowerCase()}`, short: CONCEPT_LABEL[c].toLowerCase(),
    })
  }
  for (const d of ['motion', 'strength', 'field', 'back'] as Dir[]) {
    for (const toward of [true, false]) {
      const words = DIR_WORDS[d][toward ? 0 : 1]
      out.push({
        id: `dir:${d}:${toward ? 'to' : 'away'}`, family: 'direction',
        eligible: (t) => isRun(t) && (t.direction === 'L' || t.direction === 'R') && dirSide(d, t) !== null,
        hit: (t) => (t.direction === dirSide(d, t)) === toward,
        baseline: 0.5,
        stat: (k, n) => `${k} of ${n} runs went ${words}`, short: `runs ${words}`,
      })
    }
  }
  return out
}
const OUTCOMES = outcomes()

// ------------------------------------------------------------------ tells

export interface Tell {
  id: string
  condition: Feature[]
  outcome: string
  family: Outcome['family']
  /** plays matching the condition that the outcome applies to */
  n: number
  /** how many of them had the outcome */
  k: number
  rate: number
  /** the rate we'd expect with no tendency */
  baseline: number
  lift: number
  /** Wilson lower bound of the rate */
  lower: number
  /** ranking score: lower bound minus baseline */
  score: number
  /** one-sided binomial p-value against the baseline (before the noise bar) */
  p: number
  early: boolean
  /** "From Trips Rt with jet motion: 9 of 10 runs went to the motion side" */
  text: string
  /** "Watch the motion: jet = 9 of 10 runs to the motion side" */
  look: string
  /** play ids where the condition and outcome both held */
  playIds: string[]
  /** all play ids in the condition's sample (for the outcome's denominator) */
  samplePlayIds: string[]
}

export interface TellOptions {
  /** smallest sample that can be reported at all (as an early read) */
  minN?: number
  /** smallest count of the outcome */
  minK?: number
  /** rate needed for run/pass and side tells */
  minRate?: number
  /** rate needed for a concept tell */
  minConceptRate?: number
  /** smallest sample for two-feature conditions */
  minPairN?: number
  /** z for the Wilson lower bound used to rank */
  z?: number
  /** shuffles used to set the noise bar (0 turns the bar off) */
  permutations?: number
  /** how sure the noise bar is: a tell must beat this share of the best scores found in shuffled data */
  noiseQuantile?: number
  seed?: number
}

const CUE: Record<FeatureKey | 'none', string> = {
  personnel: 'Check the personnel', formation: 'Key the formation', backfield: "Watch the back's alignment", backSet: "Watch the back's alignment", motion: 'Watch the motion',
  motionKind: 'Watch the motion', strengthTo: 'Note where the strength goes', dd: 'Down and distance', down: 'Down and distance',
  zone: 'Field position', hash: 'Ball on the hash', none: 'Every snap',
}
const DIR_CUE: Record<Dir, string> = { motion: 'Watch the motion', strength: 'Set the front to the strength', field: 'Ball on the hash', back: "Watch the back's alignment" }

function shortCondition(c: Feature[]): string {
  if (!c.length) return 'every run'
  return [...c].sort((a, b) => KEY_ORDER.indexOf(a.key) - KEY_ORDER.indexOf(b.key)).map((f) => {
    switch (f.key) {
      case 'personnel': return `${f.value} personnel`
      case 'formation': return f.value
      case 'backSet': return f.value === 'offset' ? 'offset I, either side' : 'gun, back offset'
      case 'backfield': return BACKFIELD_LABEL[f.value as Backfield].toLowerCase().replace(/^i$/, 'I').replace(/offset i/, 'offset I')
      case 'motion': return f.value === 'yes' ? 'any motion' : 'no motion'
      case 'motionKind': return `${MOTION_LABEL[f.value as MotionKind].toLowerCase()} motion`
      case 'strengthTo': return f.value === 'field' ? 'strength to the field' : 'strength into the boundary'
      case 'dd': return f.value
      case 'down': return `${ORD[Number(f.value)]} down`
      case 'zone': return FIELD_ZONE_LABEL[f.value as FieldZone].toLowerCase()
      case 'hash': return f.value === 'M' ? 'middle of the field' : HASH_WORD[f.value].replace('the ', '')
    }
  }).join(', ')
}

/** One-sided binomial tail P(X >= k) for X ~ Bin(n, p). */
export function binomTail(k: number, n: number, p: number): number {
  if (k <= 0) return 1
  if (p <= 0) return 0
  if (p >= 1) return 1
  // Sum in log space for stability.
  let lc = 0 // log C(n, 0)
  let s = 0
  for (let i = 0; i <= n; i++) {
    if (i > 0) lc += Math.log(n - i + 1) - Math.log(i)
    if (i >= k) s += Math.exp(lc + i * Math.log(p) + (n - i) * Math.log(1 - p))
  }
  return Math.min(1, s)
}

/** Which kinds of tendency a condition may be tested for. Fewer, more meaningful questions mean less noise. */
/** Side-of-the-ball questions only make sense given the look that defines the side. */
const DIR_KEYS: Record<Dir, Set<FeatureKey>> = {
  motion: new Set(['motion', 'motionKind', 'formation']),
  back: new Set(['backfield', 'backSet', 'formation', 'personnel']),
  strength: new Set(['formation', 'personnel', 'strengthTo']),
  field: new Set(['hash', 'formation', 'strengthTo']),
}
function familyAllowed(cond: Feature[], oc: Outcome): boolean {
  if (oc.family === 'type') return cond.length > 0
  if (oc.family === 'concept') return cond.length === 1
  const keys = DIR_KEYS[oc.id.split(':')[1] as Dir]
  return cond.every((f) => keys.has(f.key))
}

interface Candidate { gi: number; oi: number; n: number; k: number; p: number }

/**
 * Mine conditional tendencies. Conditions are the empty set (team-wide; only
 * for side-of-the-ball tells), single features and pairs.
 *
 * Two guards against noise:
 *  1. A noise bar from shuffled data: the play-call tags (type, concept,
 *     direction, result) are shuffled across plays many times, keeping the
 *     look (formation, personnel, situation...) fixed, and a tell must be more
 *     surprising (binomial p-value) than the best "tell" the shuffles produce
 *     in 90% of cases. This accounts for the hundreds of questions asked of
 *     the same plays.
 *  2. Ranking by the Wilson lower bound minus the baseline, so 3 of 3 ranks
 *     below 9 of 10, and anything under 5 plays is flagged as an early read.
 */
export function findTells(input: ScoutPlay[], o: TellOptions = {}): Tell[] {
  const minN = o.minN ?? 3
  const minK = o.minK ?? 3
  const minRate = o.minRate ?? 0.65
  const minConceptRate = o.minConceptRate ?? 0.5
  const minPairN = o.minPairN ?? 4
  const z = o.z ?? 1.96
  const B = o.permutations ?? 60
  const q = o.noiseQuantile ?? 0.9
  const plays = confirmedPlays(input)
  if (!plays.length) return []

  // Conditions (fixed under shuffling).
  const groupIx = new Map<string, number>()
  const groups: { id: string; cond: Feature[]; idx: number[] }[] = []
  const add = (cond: Feature[], i: number) => {
    const id = cond.map(featId).sort().join('&')
    let g = groupIx.get(id)
    if (g === undefined) { g = groups.length; groupIx.set(id, g); groups.push({ id, cond, idx: [] }) }
    groups[g].idx.push(i)
  }
  plays.forEach((p, i) => {
    const fs = featuresOf(p.tags)
    add([], i)
    for (let a = 0; a < fs.length; a++) {
      add([fs[a]], i)
      for (let b = a + 1; b < fs.length; b++) {
        if (NESTED.some(([x, y]) => (fs[a].key === x && fs[b].key === y) || (fs[a].key === y && fs[b].key === x))) continue
        add([fs[a], fs[b]], i)
      }
    }
  })
  const live = groups.map((g) => g.idx.length >= (g.cond.length >= 2 ? minPairN : minN))

  // The play call (what the defense must predict) vs the look (what it sees).
  const call = (t: PlayTags) => ({ playType: t.playType, concept: t.concept, direction: t.direction, gain: t.gain, result: t.result })
  const calls = plays.map((p) => call(p.tags))

  const evaluate = (order: number[]) => {
    const merged = plays.map((p, i) => ({ ...p.tags, ...calls[order[i]] }))
    const elig = OUTCOMES.map((oc) => merged.map((t) => oc.eligible(t)))
    const hit = OUTCOMES.map((oc, j) => merged.map((t, i) => elig[j][i] && oc.hit(t)))
    const base = OUTCOMES.map((oc, j) => {
      if (oc.baseline !== null) return oc.baseline
      let e = 0
      let h = 0
      for (let i = 0; i < merged.length; i++) { if (elig[j][i]) e++; if (hit[j][i]) h++ }
      return e ? h / e : 0
    })
    const out: Candidate[] = []
    groups.forEach((g, gi) => {
      if (!live[gi]) return
      const need = g.cond.length >= 2 ? minPairN : minN
      OUTCOMES.forEach((oc, oi) => {
        if (!familyAllowed(g.cond, oc)) return
        let n = 0
        let k = 0
        for (const i of g.idx) { if (elig[oi][i]) { n++; if (hit[oi][i]) k++ } }
        if (n < need || k < minK) return
        if (k / n < (oc.family === 'concept' ? minConceptRate : minRate)) return
        if (wilsonLower(k, n, z) <= base[oi]) return
        out.push({ gi, oi, n, k, p: binomTail(k, n, base[oi]) })
      })
    })
    return { out, base, hit, elig }
  }

  const identity = plays.map((_, i) => i)
  const real = evaluate(identity)

  // Noise bar per family, from shuffled play calls.
  const bar: Record<Outcome['family'], number> = { type: 1, concept: 1, direction: 1 }
  if (B > 0) {
    const R = seededRandom(o.seed ?? 1)
    const mins: Record<Outcome['family'], number[]> = { type: [], concept: [], direction: [] }
    for (let b = 0; b < B; b++) {
      const order = [...identity]
      for (let i = order.length - 1; i > 0; i--) { const j = Math.floor(R() * (i + 1)); [order[i], order[j]] = [order[j], order[i]] }
      const best: Record<Outcome['family'], number> = { type: 1, concept: 1, direction: 1 }
      for (const c of evaluate(order).out) { const f = OUTCOMES[c.oi].family; if (c.p < best[f]) best[f] = c.p }
      for (const f of Object.keys(best) as Outcome['family'][]) mins[f].push(best[f])
    }
    for (const f of Object.keys(mins) as Outcome['family'][]) {
      const s = mins[f].sort((a, c) => a - c)
      // A tell must be rarer than the (1 - q) quantile of the best shuffled p-values.
      bar[f] = s[Math.min(s.length - 1, Math.floor((1 - q) * s.length))]
    }
  }

  const all: Tell[] = []
  for (const c of real.out) {
    const oc = OUTCOMES[c.oi]
    if (B > 0 && !(c.p < bar[oc.family])) continue
    const g = groups[c.gi]
    const b = real.base[c.oi]
    const lower = wilsonLower(c.k, c.n, z)
    const cond = [...g.cond].sort((x, y) => KEY_ORDER.indexOf(x.key) - KEY_ORDER.indexOf(y.key))
    const dir = oc.id.startsWith('dir:') ? (oc.id.split(':')[1] as Dir) : null
    const cue = dir && (!cond.length || !cond.some((f) => f.key === 'backfield' || f.key === 'backSet' || f.key === 'motion' || f.key === 'motionKind')) ? DIR_CUE[dir] : CUE[cond[0]?.key ?? 'none']
    const sample = g.idx.filter((i) => real.elig[c.oi][i])
    all.push({
      id: `${g.id || 'all'}>${oc.id}`,
      condition: cond, outcome: oc.id, family: oc.family,
      n: c.n, k: c.k, rate: round(c.k / c.n), baseline: round(b), lift: round(b > 0 ? c.k / c.n / b : c.k / c.n), lower: round(lower, 1000), score: round(lower - b, 1000),
      p: c.p,
      early: c.n < EARLY_READ_N,
      text: `${cond.length ? conditionPhrase(cond) : 'Team-wide'}: ${oc.stat(c.k, c.n)}`,
      look: cond.length ? `${cue}: ${shortCondition(cond)} = ${c.k} of ${c.n} ${oc.short}` : `${cue}: ${c.k} of ${c.n} ${oc.short}`,
      playIds: sample.filter((i) => real.hit[c.oi][i]).map((i) => plays[i].id),
      samplePlayIds: sample.map((i) => plays[i].id),
    })
  }
  return prune(all)
}

function seededRandom(seed: number) {
  let a = seed >>> 0
  return () => {
    a = (a + 0x6d2b79f5) >>> 0
    let t = a
    t = Math.imul(t ^ (t >>> 15), t | 1)
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61)
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

/**
 * Drop tells a simpler one already explains: a pair whose sub-condition gives
 * the same outcome at least as convincingly, or the same sample said twice
 * (e.g. "12 personnel" and "Pistol Ace" when they are the same plays).
 */
/** For a side-of-the-ball tell, a condition naming the thing that defines the side reads best. */
const DEFINING: Record<Dir, FeatureKey[]> = { motion: ['motionKind', 'motion'], back: ['backSet', 'backfield'], strength: ['strengthTo', 'formation'], field: ['hash'] }
function relevance(t: Tell): number {
  if (t.family !== 'direction') return 0
  const keys = DEFINING[t.outcome.split(':')[1] as Dir]
  return t.condition.some((f) => keys.includes(f.key)) ? 0 : 1
}

function prune(all: Tell[]): Tell[] {
  const byOutcome = new Map<string, Tell[]>()
  for (const t of all) {
    if (!byOutcome.has(t.outcome)) byOutcome.set(t.outcome, [])
    byOutcome.get(t.outcome)!.push(t)
  }
  const keep: Tell[] = []
  for (const ts of byOutcome.values()) {
    const ids = new Map(ts.map((t) => [t.condition.map(featId).sort().join('&'), t]))
    const seenSamples = new Map<string, Tell>()
    // Simpler conditions first, then stronger.
    const ordered = [...ts].sort((a, b) => a.condition.length - b.condition.length || relevance(a) - relevance(b) || b.score - a.score || KEY_ORDER.indexOf(a.condition[0]?.key) - KEY_ORDER.indexOf(b.condition[0]?.key))
    for (const t of ordered) {
      // A pair must beat each of its single parts (and the team-wide read).
      const parents = t.condition.length === 2 ? [[t.condition[0]], [t.condition[1]], []] : t.condition.length === 1 ? [[]] : []
      const dominated = parents.some((pc) => {
        const p = ids.get(pc.map(featId).sort().join('&'))
        return p && p.lower >= t.lower - 0.02
      })
      if (dominated) continue
      const sampleKey = [...t.samplePlayIds].sort().join(',')
      if (seenSamples.has(sampleKey)) continue
      seenSamples.set(sampleKey, t)
      keep.push(t)
    }
  }
  // Solid reads first, early reads after; within each, by score.
  return keep.sort((a, b) => Number(a.early) - Number(b.early) || b.score - a.score || b.n - a.n || a.text.localeCompare(b.text))
}

// ------------------------------------------------------------------ favourites, hash, report

export interface Favorite { name: string; n: number; pct: number; playIds: string[] }
export interface Situation { key: string; label: string; n: number; early: boolean; favorites: Favorite[] }

/** A "play" for favourites: formation + concept, whatever is tagged. */
export function playName(t: PlayTags): string | null {
  const c = t.concept ? CONCEPT_LABEL[t.concept] : null
  if (t.formation && c) return `${t.formation} ${c}`
  return t.formation ? `${t.formation} ${t.playType === 'run' ? 'run' : t.playType === 'rpo' ? 'RPO' : t.playType === 'screen' ? 'screen' : 'pass'}` : c
}

function favorites(plays: ScoutPlay[], top = 3): Favorite[] {
  const m = new Map<string, string[]>()
  for (const p of plays) {
    const name = playName(p.tags)
    if (!name) continue
    if (!m.has(name)) m.set(name, [])
    m.get(name)!.push(p.id)
  }
  return [...m].sort((a, b) => b[1].length - a[1].length || a[0].localeCompare(b[0])).slice(0, top)
    .map(([name, ids]) => ({ name, n: ids.length, pct: round(ids.length / plays.length), playIds: ids }))
}

export interface HashColumn {
  hash: 'L' | 'M' | 'R'
  n: number
  split: Split
  formations: { name: string; n: number; toField: number; toBoundary: number }[]
  /** runs with a direction, to the field vs the boundary (null in the middle) */
  runs: { field: number; boundary: number } | null
}

export interface FormationTendency {
  formation: string
  n: number
  split: Split
  /** with hash and strength known: how often the strength went to the field */
  strength: { field: number; boundary: number }
  topConcepts: { concept: Concept; n: number }[]
  personnel: Personnel | null
}

export interface ScoutingReport {
  total: number
  /** tagged plays by field, so the UI can say what's missing */
  coverage: Record<'personnel' | 'formation' | 'motion' | 'backfield' | 'strength' | 'concept' | 'direction' | 'hash' | 'yardLine', number>
  overall: Split
  byDownDistance: Breakdown[]
  byZone: Breakdown[]
  byHash: Breakdown[]
  byPersonnel: Breakdown[]
  byFormation: Breakdown[]
  byMotion: Breakdown[]
  byBackfield: Breakdown[]
  situations: Situation[]
  hashColumns: HashColumn[]
  formations: FormationTendency[]
  tells: Tell[]
  lookFor: Tell[]
}

export function scout(input: ScoutPlay[], o: TellOptions & { lookFor?: number } = {}): ScoutingReport {
  const plays = confirmedPlays(input)
  const has = (f: (t: PlayTags) => unknown) => plays.filter((p) => f(p.tags) !== undefined && f(p.tags) !== null && f(p.tags) !== '').length
  const coverage = {
    personnel: has((t) => t.personnel), formation: has((t) => t.formation), motion: has((t) => t.motion), backfield: has((t) => t.backfield),
    strength: has((t) => t.strength), concept: has((t) => t.concept), direction: has((t) => t.direction), hash: has((t) => t.hash), yardLine: has((t) => t.yardLine),
  }

  const byDownDistance = breakdown(plays, ddKey, (k) => k, DD_ORDER)
  const byZone = breakdown(plays, (t) => fieldZone(t.yardLine), (k) => FIELD_ZONE_LABEL[k as FieldZone], FIELD_ZONES)
  const byHash = breakdown(plays, (t) => t.hash, (k) => ({ L: 'Left hash', M: 'Middle', R: 'Right hash' })[k]!, ['L', 'M', 'R'])
  const byPersonnel = breakdown(plays, (t) => t.personnel, (k) => `${k} personnel`)
  const byFormation = breakdown(plays, (t) => t.formation, (k) => k)
  const byMotion = [
    ...breakdown(plays, (t) => (t.motion ? (t.motion === 'none' ? 'none' : 'any') : undefined), (k) => (k === 'none' ? 'No motion' : 'Any motion'), ['none', 'any']),
    ...breakdown(plays, (t) => (t.motion && t.motion !== 'none' ? t.motion : undefined), (k) => `${MOTION_LABEL[k as MotionKind]} motion`),
  ]
  const byBackfield = breakdown(plays, (t) => t.backfield, (k) => BACKFIELD_LABEL[k as Backfield])

  const situations: Situation[] = []
  for (const d of byDownDistance) {
    const ps = plays.filter((p) => ddKey(p.tags) === d.key)
    situations.push({ key: d.key, label: d.key, n: ps.length, early: ps.length < EARLY_READ_N, favorites: favorites(ps) })
  }
  for (const z of ['red', 'goal'] as FieldZone[]) {
    const ps = plays.filter((p) => fieldZone(p.tags.yardLine) === z)
    if (ps.length) situations.push({ key: `zone:${z}`, label: FIELD_ZONE_LABEL[z], n: ps.length, early: ps.length < EARLY_READ_N, favorites: favorites(ps) })
  }

  const hashColumns: HashColumn[] = (['L', 'M', 'R'] as const).map((hash) => {
    const ps = plays.filter((p) => p.tags.hash === hash)
    const fs = new Map<string, ScoutPlay[]>()
    for (const p of ps) if (p.tags.formation) { if (!fs.has(p.tags.formation)) fs.set(p.tags.formation, []); fs.get(p.tags.formation)!.push(p) }
    const f = fieldSide(hash)
    const runs = ps.filter((p) => isRun(p.tags) && (p.tags.direction === 'L' || p.tags.direction === 'R'))
    return {
      hash, n: ps.length, split: split(ps),
      formations: [...fs].sort((a, b) => b[1].length - a[1].length || a[0].localeCompare(b[0])).slice(0, 3).map(([name, xs]) => ({
        name, n: xs.length,
        toField: xs.filter((p) => strengthTo(p.tags) === 'field').length,
        toBoundary: xs.filter((p) => strengthTo(p.tags) === 'boundary').length,
      })),
      runs: f ? { field: runs.filter((p) => p.tags.direction === f).length, boundary: runs.filter((p) => p.tags.direction === other(f)).length } : null,
    }
  })

  const formations: FormationTendency[] = byFormation.map((b) => {
    const ps = plays.filter((p) => p.tags.formation === b.key)
    const pers = new Map<Personnel, number>()
    for (const p of ps) if (p.tags.personnel) pers.set(p.tags.personnel, (pers.get(p.tags.personnel) ?? 0) + 1)
    return {
      formation: b.key, n: b.split.n, split: b.split,
      strength: { field: ps.filter((p) => strengthTo(p.tags) === 'field').length, boundary: ps.filter((p) => strengthTo(p.tags) === 'boundary').length },
      topConcepts: b.split.concepts,
      personnel: [...pers].sort((a, c) => c[1] - a[1])[0]?.[0] ?? null,
    }
  })

  const tells = findTells(plays, o)
  return {
    total: plays.length, coverage, overall: split(plays),
    byDownDistance, byZone, byHash, byPersonnel, byFormation, byMotion, byBackfield,
    situations, hashColumns, formations, tells, lookFor: lookFor(tells, o.lookFor ?? 8),
  }
}

/**
 * The ranked "what to look for" list: the strongest tells, but no more than
 * two from the same cue and never the same plays twice, so the list covers
 * different things to coach.
 */
export function lookFor(tells: Tell[], max = 8): Tell[] {
  const out: Tell[] = []
  const perCue = new Map<string, number>()
  const used: Set<string>[] = []
  for (const t of tells) {
    if (out.length >= max) break
    const cue = t.look.split(':')[0]
    if ((perCue.get(cue) ?? 0) >= 2) continue
    // Skip near-duplicates: mostly the same plays behind the same finding.
    const s = new Set(t.playIds)
    if (used.some((u, i) => out[i].outcome === t.outcome && overlap(u, s) >= 0.5)) continue
    out.push(t)
    used.push(s)
    perCue.set(cue, (perCue.get(cue) ?? 0) + 1)
  }
  return out
}

const overlap = (a: Set<string>, b: Set<string>) => {
  let k = 0
  for (const x of b) if (a.has(x)) k++
  return k / Math.max(1, Math.min(a.size, b.size))
}
