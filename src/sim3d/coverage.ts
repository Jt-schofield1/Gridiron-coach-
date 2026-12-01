/**
 * Pass-coverage rules (pure): where a zone or man defender wants to be this frame, given the
 * receivers. Zones pattern-match the way they are coached:
 *
 *   deep3        stay on top of the deepest threat in your third (#1 vertical, or #2 vertical when
 *                #1 runs short: the Cover 3 corner sinks with #2)
 *   deepMid      deepest threat in the middle third; split two inside verticals
 *   half         deepest threat in your half, split #1 and #2 verticals
 *   quarter      corner: #1 vertical = man him; #1 short = sink and help on #2
 *   quarterSafety  read #2: vertical past 7 = man #2 over the top; out / under = bracket #1 inside
 *   curlFlat     wall #2, widen to the first threat to the flat, else sink to the curl
 *   hookCurl     match the receiver entering the hook (wall #3 / crossers), carry #3 vertical to 13
 *   hole/robber  match the crosser through the middle (robber a level deeper)
 *   flat         Cover 2 corner: re-route #1, squat on the flat; no flat threat = sink under #1
 *   tampa        run the deep middle, carry the inside vertical
 */
import type { Vec, ZoneRule } from '../playbook/model'

export interface Rcv {
  i: number
  p: Vec
  v: Vec
  /** side sign at the snap (-1 left, +1 right) and number from the outside (#1, #2, #3) */
  side: number
  n: number
  start: Vec
}

export interface CovCtx {
  t: number
  /** field centre x (play coordinates) */
  fc: number
  centerX: number
  /** end man on the line x, per side sign */
  emol: (s: number) => number
  recs: Rcv[]
}

export interface Goal { to: Vec; speed: number; match: number }

const isVertical = (r: Rcv, depth = 7) => r.p.y > depth && r.v.y > 1.5
const lead = (r: Rcv, dt = 0.3): Vec => ({ x: r.p.x + r.v.x * dt, y: r.p.y + r.v.y * dt })

function deepest(recs: Rcv[], inRegion: (r: Rcv) => boolean, minY = 6): Rcv | undefined {
  let best: Rcv | undefined
  for (const r of recs) {
    if (!inRegion(r) || r.p.y < minY || r.v.y < -0.5) continue
    if (!best || r.p.y > best.p.y) best = r
  }
  return best
}

export function zoneGoal(zone: ZoneRule, s: number, me: Vec, c: CovCtx): Goal {
  const { fc, recs, t } = c
  const mine = (n: number) => recs.find((r) => r.side === s && r.n === n)
  const bail = Math.min(1, t / 1.2)
  switch (zone) {
    case 'deep3': {
      const thr = deepest(recs, (r) => (r.p.x - fc) * s > 5)
      if (thr) return { to: { x: thr.p.x - s * 0.8, y: Math.max(thr.p.y + 3, me.y, 10) }, speed: 1, match: thr.i }
      return { to: { x: fc + s * 14, y: 10 + 5 * bail }, speed: 0.75, match: -1 }
    }
    case 'deepMid': {
      const ins = recs.filter((r) => Math.abs(r.p.x - fc) < 10 && isVertical(r, 8))
      if (ins.length >= 2) {
        const x = ins.reduce((a, r) => a + r.p.x, 0) / ins.length
        return { to: { x, y: Math.max(...ins.map((r) => r.p.y)) + 4 }, speed: 1, match: -1 }
      }
      const thr = deepest(recs, (r) => Math.abs(r.p.x - fc) < 10, 8)
      if (thr) return { to: { x: thr.p.x, y: Math.max(thr.p.y + 4, 13) }, speed: 1, match: thr.i }
      return { to: { x: fc, y: 13 + 3 * bail }, speed: 0.7, match: -1 }
    }
    case 'half': {
      const vs = recs.filter((r) => (r.p.x - fc) * s > -2 && isVertical(r, 7))
      if (vs.length >= 2) {
        vs.sort((a, b) => b.p.y - a.p.y)
        const x = (vs[0].p.x * 0.6 + vs[1].p.x * 0.4)
        return { to: { x, y: Math.max(vs[0].p.y + 3, 13) }, speed: 1, match: -1 }
      }
      if (vs.length === 1) return { to: { x: vs[0].p.x - s * 1.5, y: Math.max(vs[0].p.y + 3.5, 13) }, speed: 1, match: vs[0].i }
      return { to: { x: fc + s * 11.5, y: 12 + 4 * bail }, speed: 0.75, match: -1 }
    }
    case 'quarter': {
      const r1 = mine(1)
      if (r1 && r1.p.y > 6 && r1.v.y > 1) return { to: { x: lead(r1).x - s * 0.6, y: Math.max(lead(r1).y + 1.5, me.y) }, speed: 1, match: r1.i }
      const r2 = mine(2)
      if (r2 && isVertical(r2, 8)) return { to: { x: r2.p.x + s * 1, y: r2.p.y + 3 }, speed: 1, match: r2.i }
      return { to: { x: fc + s * 16, y: 9 + 4 * bail }, speed: 0.7, match: -1 }
    }
    case 'quarterSafety': {
      const r2 = mine(2) ?? recs.find((r) => r.side === s && r.n === 3)
      const r1 = mine(1)
      if (t < 0.5) return { to: { x: me.x, y: me.y + 0.6 }, speed: 0.4, match: -1 } // read step
      if (r2 && r2.p.y > 7 && r2.v.y > 1) return { to: { x: lead(r2).x, y: lead(r2).y + 2.5 }, speed: 1, match: r2.i }
      if (r1) return { to: { x: r1.p.x - s * 3.5, y: Math.max(r1.p.y + 2, 11) }, speed: 0.9, match: -1 }
      return { to: { x: fc + s * 6, y: 12 }, speed: 0.7, match: -1 }
    }
    case 'curlFlat': {
      const e = c.emol(s)
      const flat = recs
        .filter((r) => (r.p.x - e) * s > 2.5 && r.p.y < 6 && r.v.x * s > 0.5 && r.n !== 1)
        .sort((a, b) => (a.p.x - b.p.x) * s)[0]
      if (flat && t > 0.4) return { to: { x: lead(flat, 0.4).x, y: lead(flat, 0.4).y + 1 }, speed: 1, match: flat.i }
      const r1 = mine(1)
      const r2 = mine(2)
      if (r2 && r2.p.y < 10 && r2.v.y > 1 && (r2.p.x - e) * s > 0) return { to: { x: r2.p.x - s * 0.8, y: r2.p.y + 1.2 }, speed: 0.9, match: r2.i } // wall #2
      const curl = { x: (e + (r1?.p.x ?? e + s * 10)) / 2, y: 10 }
      return { to: curl, speed: 0.75, match: -1 }
    }
    case 'hookCurl': {
      const hx = s === 0 ? c.centerX : c.centerX + s * 4.5
      const near = recs
        .filter((r) => Math.abs(r.p.x - hx) < 7 && r.p.y > 3 && r.p.y < 14)
        .sort((a, b) => Math.hypot(a.p.x - hx, a.p.y - 9) - Math.hypot(b.p.x - hx, b.p.y - 9))[0]
      if (near && t > 0.5) return { to: { x: lead(near).x, y: Math.min(13, lead(near).y - (near.v.y > 1.5 ? -1 : 0.6)) }, speed: 0.95, match: near.i }
      return { to: { x: hx, y: 8 + 1.5 * bail }, speed: 0.7, match: -1 }
    }
    case 'hole':
    case 'robber': {
      const lo = zone === 'robber' ? 7 : 4, hi = zone === 'robber' ? 17 : 13
      const y0 = zone === 'robber' ? 11 : 9
      const cross = recs
        .filter((r) => Math.abs(r.p.x - c.centerX) < 8 && r.p.y > lo && r.p.y < hi)
        .sort((a, b) => Math.hypot(a.p.x - c.centerX, a.p.y - y0) - Math.hypot(b.p.x - c.centerX, b.p.y - y0))[0]
      if (cross && t > 0.5) return { to: { x: lead(cross).x, y: lead(cross).y - 0.5 }, speed: 0.95, match: cross.i }
      return { to: { x: c.centerX, y: y0 }, speed: 0.7, match: -1 }
    }
    case 'flat': {
      const e = c.emol(s)
      const r1 = mine(1)
      if (r1 && t < 0.8) return { to: { x: r1.p.x - s * 0.6, y: r1.p.y + 1.2 }, speed: 0.8, match: r1.i } // re-route
      const flat = recs.filter((r) => (r.p.x - e) * s > 3 && r.p.y < 6 && r.n !== 1).sort((a, b) => b.p.y - a.p.y)[0]
      if (flat) return { to: { x: lead(flat, 0.4).x + s * 0.5, y: lead(flat, 0.4).y + 0.8 }, speed: 1, match: flat.i }
      if (r1 && isVertical(r1, 5)) return { to: { x: r1.p.x - s * 0.5, y: Math.min(r1.p.y - 1, 12) }, speed: 0.9, match: r1.i } // squat-sink
      return { to: { x: e + s * 9, y: 5 }, speed: 0.7, match: -1 }
    }
    case 'tampa': {
      const seam = deepest(recs, (r) => Math.abs(r.p.x - c.centerX) < 8, 9)
      if (seam) return { to: { x: seam.p.x, y: Math.max(seam.p.y + 1.5, 13) }, speed: 1, match: seam.i }
      return { to: { x: c.centerX, y: 8 + 9 * bail }, speed: 1, match: -1 }
    }
  }
}

/** Man coverage: press / off / trail positioning on the receiver. */
export function manGoal(r: Rcv, me: Vec, tech: 'press' | 'off' | 'trail' | undefined, t: number): Goal {
  const L = lead(r, 0.25)
  const inSign = -Math.sign(r.start.x || 1) // toward the middle
  switch (tech) {
    case 'press':
      if (t < 0.45) return { to: { x: r.p.x + inSign * 0.4, y: r.p.y + 1.0 }, speed: 0.8, match: r.i }
      return { to: { x: L.x + inSign * 0.4, y: L.y + 0.6 }, speed: 1, match: r.i }
    case 'trail':
      // trail: on the inside hip, a step behind -- but never give ground back toward the line
      // (he opens and runs with a vertical release instead of waiting for the receiver to pass him)
      return { to: { x: L.x + inSign * 0.5, y: r.v.y > 0.8 ? Math.max(L.y - 0.7, Math.min(r.p.y - 0.3, me.y + 1.5)) : Math.max(L.y - 0.7, me.y - 0.2) }, speed: 1, match: r.i }
    default:
      return { to: { x: L.x + inSign * 0.5, y: Math.max(L.y + 1.8 - Math.min(1.2, t * 0.5), me.y - 0.5 * t) }, speed: 1, match: r.i }
  }
}

/**
 * Banjo / switch for stacked and bunched receivers: two man defenders whose receivers lined up
 * within 3 yards of each other swap so the outside defender takes the receiver who breaks outside.
 */
export function banjo(pairs: { def: number; defStartX: number; rec: Rcv }[]): Map<number, number> {
  const out = new Map<number, number>()
  for (let a = 0; a < pairs.length; a++) for (let b = a + 1; b < pairs.length; b++) {
    const A = pairs[a], B = pairs[b]
    if (A.rec.side !== B.rec.side) continue
    if (Math.abs(A.rec.start.x - B.rec.start.x) > 3 || Math.abs(A.rec.start.y - B.rec.start.y) > 2.5) continue
    const s = A.rec.side
    const outerDef = (A.defStartX - B.defStartX) * s > 0 ? A : B
    const innerDef = outerDef === A ? B : A
    const outerRec = (A.rec.p.x - B.rec.p.x) * s > 0 ? A.rec : B.rec
    const innerRec = outerRec === A.rec ? B.rec : A.rec
    out.set(outerDef.def, outerRec.i)
    out.set(innerDef.def, innerRec.i)
  }
  return out
}
