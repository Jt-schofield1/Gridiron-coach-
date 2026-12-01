/**
 * Formation analysis (pure): offensive line landmarks, gaps, techniques, formation strength,
 * eligible receivers numbered from the outside in, end man on the line of scrimmage.
 * Shared by the defensive aligner (./align.ts), the play library and the 3D sim's rules.
 *
 * Coordinates are the play model's (yards from the ball; +x = offense's right, +y downfield).
 */
import type { DefAlign, GapLetter, PlayPlayer, StrengthSide, Vec } from '../model'
import { FIELD } from '../model'

export const OL_POS = ['LT', 'LG', 'C', 'RG', 'RT']
const isOL = (p: { id: string; pos: string }) => OL_POS.includes(p.pos.toUpperCase()) || OL_POS.includes(p.id.toUpperCase()) || ['T', 'G'].includes(p.pos.toUpperCase())

export interface Rec {
  id: string
  pos: string
  at: Vec
}

export interface FormationInfo {
  /** offensive linemen, left to right */
  ol: Rec[]
  center: Vec
  /** tight ends attached to the line, by side sign (-1 left, +1 right) */
  te: { [side: number]: Rec | undefined }
  /** +1 = strength to the offense's right */
  strength: 1 | -1
  /** eligible receivers by side sign, #1 = outermost */
  rec: { [side: number]: Rec[] }
  /** backs in the backfield (not counted as receivers) */
  backs: Rec[]
  qb?: Rec
  /** ball position relative to the field centre (x of the field centre in play coordinates) */
  fieldCenterX: number
}

export type Hash = 'L' | 'M' | 'R'

/** Field centre in play coordinates for a ball spotted on a hash (ball on the left hash -> centre is to the right). */
export const hashCenterX = (hash: Hash = 'M') => (hash === 'L' ? FIELD.hash : hash === 'R' ? -FIELD.hash : 0)

export function analyzeFormation(players: Pick<PlayPlayer, 'id' | 'pos' | 'at'>[], hash: Hash = 'M'): FormationInfo {
  const r = (p: Pick<PlayPlayer, 'id' | 'pos' | 'at'>): Rec => ({ id: p.id, pos: p.pos, at: { ...p.at } })
  const ol = players.filter(isOL).map(r).sort((a, b) => a.at.x - b.at.x)
  const centerP = players.find((p) => p.id.toUpperCase() === 'C' || p.pos.toUpperCase() === 'C')
  const center = centerP ? { ...centerP.at } : ol.length ? { ...ol[Math.floor(ol.length / 2)].at } : { x: 0, y: -0.5 }
  const qbP = players.find((p) => p.pos.toUpperCase() === 'QB')
  const rest = players.filter((p) => !isOL(p) && p !== qbP)
  const tackleX = (s: number) => (ol.length ? (s > 0 ? ol[ol.length - 1].at.x : ol[0].at.x) : s * 4.4)
  const backs: Rec[] = []
  const te: FormationInfo['te'] = {}
  const rec: FormationInfo['rec'] = { [-1]: [], [1]: [] }
  for (const p of rest) {
    const inBackfield = p.at.y < -2.4 && Math.abs(p.at.x - center.x) < 4.6
    if (inBackfield) { backs.push(r(p)); continue }
    const s = p.at.x >= center.x ? 1 : -1
    // attached: on (or just off) the line, within a two-yard split of the tackle
    const attached = p.at.y > -1.6 && Math.abs(p.at.x - tackleX(s)) <= 2.4 && Math.sign(p.at.x - tackleX(s)) === s
    if (attached && !te[s]) te[s] = r(p)
    rec[s].push(r(p))
  }
  for (const s of [-1, 1]) rec[s].sort((a, b) => Math.abs(b.at.x - center.x) - Math.abs(a.at.x - center.x))
  // strength: more receivers; tie -> the tight end; tie -> the offset back; tie -> the field (wide) side, then right
  const fc = hashCenterX(hash)
  let strength: 1 | -1
  if (rec[1].length !== rec[-1].length) strength = rec[1].length > rec[-1].length ? 1 : -1
  else if (!!te[1] !== !!te[-1]) strength = te[1] ? 1 : -1
  else {
    const off = backs.reduce((a, b) => a + (b.at.x - center.x), 0)
    strength = Math.abs(off) > 0.8 ? (off > 0 ? 1 : -1) : fc < -0.5 ? -1 : 1
  }
  return { ol, center, te, strength, rec, backs, qb: qbP ? r(qbP) : undefined, fieldCenterX: fc }
}

/** Side sign for a strength-relative side. */
export const sideSign = (f: FormationInfo, side: StrengthSide | 'M') => (side === 'W' ? -f.strength : f.strength)

/** Offensive lineman on a side by role: C, G, T (falls back to standard splits). */
export function olAt(f: FormationInfo, role: 'C' | 'G' | 'T', s: number): Vec {
  const n = f.ol.length
  if (role === 'C' || n === 0) return n ? f.center : { x: 0, y: -0.5 }
  const ci = f.ol.findIndex((p) => Math.abs(p.at.x - f.center.x) < 0.3)
  const c = ci >= 0 ? ci : Math.floor(n / 2)
  const k = role === 'G' ? 1 : 2
  const i = c + s * k
  if (i >= 0 && i < n) return f.ol[i].at
  return { x: f.center.x + s * (role === 'G' ? 2.2 : 4.4), y: -0.6 }
}

/** End man on the line to a side: the attached tight end, else the tackle. */
export function emol(f: FormationInfo, s: number): Vec {
  return f.te[s]?.at ?? olAt(f, 'T', s)
}

/** Lateral centre of a gap on side s (A between C and G, B G-T, C T-TE, D outside the TE). */
export function gapX(f: FormationInfo, gap: GapLetter, s: number): number {
  const C = olAt(f, 'C', s).x, G = olAt(f, 'G', s).x, T = olAt(f, 'T', s).x
  const te = f.te[s]?.at.x
  switch (gap) {
    case 'A': return (C + G) / 2
    case 'B': return (G + T) / 2
    case 'C': return te !== undefined ? (T + te) / 2 : T + s * 1.2
    case 'D': return te !== undefined ? te + s * 1.3 : T + s * 2.6
  }
}

/** The two lateral edges of a gap (inside edge first). */
export function gapEdges(f: FormationInfo, gap: GapLetter, s: number): [number, number] {
  const C = olAt(f, 'C', s).x, G = olAt(f, 'G', s).x, T = olAt(f, 'T', s).x
  const te = f.te[s]?.at.x
  switch (gap) {
    case 'A': return [C, G]
    case 'B': return [G, T]
    case 'C': return [T, te ?? T + s * 2.4]
    case 'D': return [te ?? T + s * 2.4, (te ?? T + s * 2.4) + s * 3]
  }
}

/** Lateral position of a defensive-line technique on side s. */
export function techX(f: FormationInfo, tech: string, s: number): number {
  const C = olAt(f, 'C', s).x, G = olAt(f, 'G', s).x, T = olAt(f, 'T', s).x
  const te = f.te[s]?.at.x
  switch (tech) {
    case '0': return C
    case '1': return C + s * 0.75
    case '2i': return G - s * 0.45
    case '2': return G
    case '3': return G + s * 0.75
    case '4i': return T - s * 0.45
    case '4': return T
    case '5': return T + s * 0.8
    case '6': return te ?? T + s * 1.8
    case '7': return te !== undefined ? te - s * 0.5 : T + s * 1.5
    case '9': return te !== undefined ? te + s * 1.0 : T + s * 2.6
    default: return T + s * 0.8
  }
}

/** Gap a technique is responsible for (single-gap rules). */
export function techGap(tech: string): GapLetter {
  if (tech === '0' || tech === '1' || tech === '2i') return 'A'
  if (tech === '2' || tech === '3' || tech === '4i') return 'B'
  if (tech === '4' || tech === '5' || tech === '6' || tech === '7') return 'C'
  return 'D'
}

/** Receiver #n to a side (or undefined). */
export const recN = (f: FormationInfo, s: number, n: number) => f.rec[s]?.[n - 1]

/** Resolve a defensive alignment rule to a spot (play coordinates). */
export function alignSpot(f: FormationInfo, a: DefAlign): Vec {
  const s = a.kind === 'deep' ? (a.spot === 'M' ? f.strength : sideSign(f, a.spot)) : sideSign(f, a.side)
  switch (a.kind) {
    case 'tech':
      return { x: techX(f, a.tech, s), y: a.depth ?? 1.0 }
    case 'box': {
      let x: number
      if (a.side === 'M') x = f.center.x
      else if (a.over === 'A' || a.over === 'B') x = gapX(f, a.over, s)
      else if (a.over === 'C-gap') x = gapX(f, 'C', s)
      else if (a.over === 'TE') x = emol(f, s).x + (f.te[s] ? 0 : s * 1.5)
      else x = olAt(f, a.over, s).x
      return { x, y: a.depth }
    }
    case 'rec': {
      const r = recN(f, s, a.n)
      if (!r) {
        // no such receiver: play the apex / overhang spot to that side instead
        const e = emol(f, s)
        const outer = recN(f, s, 1)
        const x = outer && a.n > 1 ? (e.x + outer.at.x) / 2 : e.x + s * (a.n === 1 ? 6 : 3.5)
        return { x, y: Math.min(a.depth, 5) }
      }
      const lev = a.lev === 'in' ? -s : a.lev === 'out' ? s : 0
      return { x: r.at.x + lev * (a.off ?? 1), y: a.depth }
    }
    case 'apex': {
      const e = emol(f, s)
      const two = recN(f, s, 2) ?? recN(f, s, 1)
      const x = two && Math.abs(two.at.x - e.x) > 2 ? (e.x + two.at.x) / 2 : e.x + s * 3.5
      return { x, y: a.depth }
    }
    case 'deep': {
      if (a.spot === 'M') return { x: f.fieldCenterX, y: a.depth }
      // two-high: a yard outside the hash to that side, measured from the field centre
      return { x: f.fieldCenterX + s * (FIELD.hash + 1.5), y: a.depth }
    }
  }
}
