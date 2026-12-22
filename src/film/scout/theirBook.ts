/**
 * "Their playbook": group every rebuilt play of an opponent (one film or a whole season of film)
 * into play families, the way a coach draws up a scouting playbook:
 *
 *   family   = formation (either hand) + concept     e.g. "Gun Trips  ·  Smash", seen 5 times
 *   base     = the cleanest-read rep, drawn to the side it was run most
 *   variants = reps whose route combination differs (they become spin-offs of the base)
 *
 * Coach tags win over the AI everywhere (formation, play type). Pure logic, no React / Dexie.
 */
import type { Play } from '../../playbook/model'
import { mirrorPlay } from '../../playbook/geometry'
import type { FilmPlay } from '../model'

export type BookPlay = Pick<FilmPlay, 'id' | 'filmId' | 'index' | 'tags' | 'suggestion'>

export interface Rep {
  id: string
  filmId: string
  index: number
  /** which hand the formation was in: R = as named, L = flipped */
  hand: 'R' | 'L'
  confidence: number
  signature: string
}

export interface Variant {
  signature: string
  /** human summary of how it differs, e.g. "Z: Go instead of Hitch" */
  diff: string
  play: Play
  reps: Rep[]
}

export interface Family {
  key: string
  formation: string
  concept: string
  kind: 'run' | 'pass' | 'screen'
  base: Play
  baseRep: Rep
  reps: Rep[]
  variants: Variant[]
  /** 0..1: mean read confidence of the reps (concept confidence x how much of the play was read cleanly) */
  confidence: number
  /** short coach note: why the AI called it that */
  why: string
}

export interface TheirBook {
  families: Family[]
  /** plays on film, plays that could be rebuilt, and why the rest couldn't */
  total: number
  rebuilt: number
  skipped: { id: string; index: number; filmId: string; reason: string }[]
}

/** Formation name without its hand: "Gun Trips Rt" -> "Gun Trips", "I Left" -> "I", "X (flipped)" -> "X". */
export function baseFormation(name: string): { base: string; hand: 'R' | 'L' } {
  let n = name.replace(/ \(flipped\)$/, '').trim()
  const flipped = name.endsWith('(flipped)')
  let hand: 'R' | 'L' = 'R'
  const m = n.match(/^(.*?)\s+(Rt|Lt|Right|Left)$/)
  if (m) {
    n = m[1]
    hand = m[2] === 'Lt' || m[2] === 'Left' ? 'L' : 'R'
  }
  if (flipped) hand = hand === 'R' ? 'L' : 'R'
  return { base: n, hand }
}

/** Route combination, outside-in per side, in the base hand (so mirrored reps compare equal). */
export function routeSignature(s: NonNullable<FilmPlay['suggestion']>, hand: 'R' | 'L'): string {
  const play = s.play
  const routes = s.routes ?? []
  if (!play || !routes.length) return ''
  const at = new Map(play.players.map((p) => [p.id, p.at]))
  const flip = hand === 'L' ? -1 : 1
  const rows = routes
    .filter((r) => r.confidence >= 0.35)
    .map((r) => ({ x: (at.get(r.player)?.x ?? 0) * flip, fam: r.family }))
    .sort((a, b) => a.x - b.x)
  return rows.map((r) => `${r.x < 0 ? 'L' : 'R'}:${r.fam}`).join(' ')
}

function diffText(base: string, other: string): string {
  const a = base.split(' ').filter(Boolean), b = other.split(' ').filter(Boolean)
  const out: string[] = []
  const n = Math.max(a.length, b.length)
  for (let i = 0; i < n; i++) {
    if (a[i] === b[i]) continue
    const [, fa] = (a[i] ?? '').split(':'), [side, fb] = (b[i] ?? '').split(':')
    if (fb && fa) out.push(`${side === 'L' ? 'left' : 'right'} side ${fb} instead of ${fa}`)
    else if (fb) out.push(`extra ${fb} ${side === 'L' ? 'left' : 'right'}`)
    else if (fa) out.push(`no ${fa}`)
  }
  return out.slice(0, 2).join(', ') || 'small route changes'
}

const repQuality = (s: NonNullable<FilmPlay['suggestion']>) => (s.concept?.confidence ?? 0.3) * (0.5 + 0.5 * (s.coverage ?? 0.5))

export function theirBook(plays: BookPlay[]): TheirBook {
  const groups = new Map<string, { formation: string; concept: string; kind: Family['kind']; items: { p: BookPlay; rep: Rep }[] }>()
  const skipped: TheirBook['skipped'] = []
  for (const p of plays) {
    const s = p.suggestion
    const type = p.tags.playType
    if (type && !['run', 'pass', 'screen', 'rpo'].includes(type)) {
      skipped.push({ id: p.id, index: p.index, filmId: p.filmId, reason: 'not a scrimmage play' })
      continue
    }
    if (!s?.play) {
      skipped.push({ id: p.id, index: p.index, filmId: p.filmId, reason: s?.warnings?.[0] ?? 'the field couldn’t be mapped on this play' })
      continue
    }
    const formationName = p.tags.formation ?? s.formation?.name ?? s.play.formation ?? 'Unknown'
    const { base, hand } = baseFormation(formationName)
    const concept = s.concept?.name ?? (type === 'run' ? 'Run' : 'Pass')
    const kind = s.concept?.kind ?? (type === 'run' ? 'run' : 'pass')
    const key = `${base}|${concept}`
    const rep: Rep = { id: p.id, filmId: p.filmId, index: p.index, hand, confidence: Math.round(repQuality(s) * 100) / 100, signature: kind === 'pass' ? routeSignature(s, hand) : '' }
    const g = groups.get(key) ?? { formation: base, concept, kind, items: [] }
    g.items.push({ p, rep })
    groups.set(key, g)
  }

  const families: Family[] = []
  for (const [key, g] of groups) {
    const hands = g.items.reduce((m, x) => m + (x.rep.hand === 'R' ? 1 : -1), 0)
    const showHand: 'R' | 'L' = hands >= 0 ? 'R' : 'L'
    const inHand = (x: { p: BookPlay; rep: Rep }) => (x.rep.hand === showHand ? x.p.suggestion!.play! : mirrorPlay(x.p.suggestion!.play!))
    // most common route combination is the base; the best-read rep of it is drawn
    const bySig = new Map<string, { p: BookPlay; rep: Rep }[]>()
    for (const x of g.items) bySig.set(x.rep.signature, [...(bySig.get(x.rep.signature) ?? []), x])
    const sigs = [...bySig].sort((a, b) => b[1].length - a[1].length || Math.max(...b[1].map((x) => x.rep.confidence)) - Math.max(...a[1].map((x) => x.rep.confidence)))
    const [baseSig, baseItems] = sigs[0]
    const best = [...baseItems].sort((a, b) => b.rep.confidence - a.rep.confidence)[0]
    const variants: Variant[] = sigs.slice(1).filter(([sig]) => sig !== '').map(([sig, items]) => {
      const top = [...items].sort((a, b) => b.rep.confidence - a.rep.confidence)[0]
      return { signature: sig, diff: diffText(baseSig, sig), play: inHand(top), reps: items.map((x) => x.rep).sort((a, b) => a.index - b.index) }
    })
    const reps = g.items.map((x) => x.rep).sort((a, b) => a.filmId.localeCompare(b.filmId) || a.index - b.index)
    families.push({
      key,
      formation: g.formation,
      concept: g.concept,
      kind: g.kind,
      base: inHand(best),
      baseRep: best.rep,
      reps,
      variants,
      confidence: Math.round((reps.reduce((m, r) => m + r.confidence, 0) / reps.length) * 100) / 100,
      why: best.p.suggestion?.concept?.why ?? '',
    })
  }
  families.sort((a, b) => b.reps.length - a.reps.length || b.confidence - a.confidence || a.key.localeCompare(b.key))
  return { families, total: plays.length, rebuilt: plays.length - skipped.length, skipped }
}

/**
 * A family as playbook plays: the base, then each variant as a spin-off of it (Play.parentId).
 * `ids` supplies new ids; the first is the base.
 */
export function familyToPlays(f: Family, who: string, ids: () => string, now = Date.now()): Play[] {
  // the formation as drawn (the hand it was run most), e.g. "I Right", not the hand-less family key "I"
  const formation = f.base.formation.replace(/ \(flipped\)$/, '') || f.formation
  const name = (extra = '') => `${who ? `${who} ` : ''}${formation} ${f.concept}${extra}`.trim()
  const seen = (reps: Rep[]) => `play${reps.length > 1 ? 's' : ''} ${reps.map((r) => r.index + 1).join(', ')}`
  const tags = [...new Set(['from-film', 'scout', ...(who ? [who] : [])])]
  const base: Play = {
    ...structuredClone(f.base),
    id: ids(),
    name: name(),
    formation,
    concept: f.concept,
    tags,
    notes: `Scout look rebuilt from film: seen ${f.reps.length}× (${seen(f.reps)}). ${f.why ? `Read: ${f.why}. ` : ''}Routes are the nearest one-tap routes to what the players ran; check them against the film before teaching it.`,
    vs: undefined,
    parentId: undefined,
    createdAt: now,
    updatedAt: now,
  }
  const out = [base]
  f.variants.forEach((v, i) => {
    out.push({
      ...structuredClone(v.play),
      id: ids(),
      name: name(` (${v.diff})`),
      formation: base.formation,
      concept: f.concept,
      tags,
      notes: `Variation of ${base.name}: ${v.diff}. Seen ${v.reps.length}× (${seen(v.reps)}).`,
      vs: undefined,
      parentId: base.id,
      createdAt: now + i + 1,
      updatedAt: now + i + 1,
    })
  })
  return out
}
