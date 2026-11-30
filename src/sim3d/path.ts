import type { Vec } from '../playbook/model'

/** A polyline with cumulative arc-length, used for every path in the sim. */
export interface Poly {
  pts: Vec[]
  /** cumulative arc length at each point (cum[0] = 0) */
  cum: number[]
  length: number
  /** sharp corners (index into pts) with their turn angle in radians */
  corners: { i: number; angle: number }[]
}

const dist = (a: Vec, b: Vec) => Math.hypot(b.x - a.x, b.y - a.y)

export function wrapAngle(a: number): number {
  while (a > Math.PI) a -= 2 * Math.PI
  while (a < -Math.PI) a += 2 * Math.PI
  return a
}

/** Centripetal Catmull-Rom through all control points (passes through each one). */
export function catmullRom(ctrl: Vec[], samplesPerSeg = 12): Vec[] {
  if (ctrl.length < 3) return ctrl.map((p) => ({ ...p }))
  const out: Vec[] = [{ ...ctrl[0] }]
  const n = ctrl.length
  const kt = (a: Vec, b: Vec) => Math.max(1e-4, Math.sqrt(dist(a, b)))
  for (let i = 0; i < n - 1; i++) {
    const p1 = ctrl[i]
    const p2 = ctrl[i + 1]
    // phantom end points mirror the neighbouring segment
    const p0 = i > 0 ? ctrl[i - 1] : { x: 2 * p1.x - p2.x, y: 2 * p1.y - p2.y }
    const p3 = i + 2 < n ? ctrl[i + 2] : { x: 2 * p2.x - p1.x, y: 2 * p2.y - p1.y }
    const t0 = 0
    const t1 = t0 + kt(p0, p1)
    const t2 = t1 + kt(p1, p2)
    const t3 = t2 + kt(p2, p3)
    for (let k = 1; k <= samplesPerSeg; k++) {
      if (k === samplesPerSeg) { out.push({ ...p2 }); break }
      const t = t1 + ((t2 - t1) * k) / samplesPerSeg
      const lerp = (a: Vec, b: Vec, ta: number, tb: number): Vec => {
        const w = (t - ta) / (tb - ta)
        return { x: a.x + (b.x - a.x) * w, y: a.y + (b.y - a.y) * w }
      }
      const A1 = lerp(p0, p1, t0, t1), A2 = lerp(p1, p2, t1, t2), A3 = lerp(p2, p3, t2, t3)
      const B1 = lerp(A1, A2, t0, t2), B2 = lerp(A2, A3, t1, t3)
      out.push(lerp(B1, B2, t1, t2))
    }
  }
  return out
}

/** Build a path from a start position through the action's points. */
export function buildPoly(start: Vec, points: Vec[], style: 'sharp' | 'curve' = 'sharp'): Poly {
  const ctrl = [start, ...points].filter((p, i, a) => i === 0 || dist(p, a[i - 1]) > 1e-6)
  const pts = style === 'curve' ? catmullRom(ctrl) : ctrl.map((p) => ({ ...p }))
  const cum = [0]
  for (let i = 1; i < pts.length; i++) cum.push(cum[i - 1] + dist(pts[i - 1], pts[i]))
  const corners: Poly['corners'] = []
  if (style !== 'curve') {
    for (let i = 1; i < pts.length - 1; i++) {
      const a = Math.atan2(pts[i].x - pts[i - 1].x, pts[i].y - pts[i - 1].y)
      const b = Math.atan2(pts[i + 1].x - pts[i].x, pts[i + 1].y - pts[i].y)
      corners.push({ i, angle: Math.abs(wrapAngle(b - a)) })
    }
  }
  return { pts, cum, length: cum[cum.length - 1], corners }
}

/** Point at arc length s (clamped to [0, length]). Binary search. */
export function sampleAt(poly: Poly, s: number): Vec {
  const { pts, cum } = poly
  if (pts.length === 1 || s <= 0) return { ...pts[0] }
  if (s >= poly.length) return { ...pts[pts.length - 1] }
  let lo = 0, hi = cum.length - 1
  while (hi - lo > 1) {
    const mid = (lo + hi) >> 1
    if (cum[mid] <= s) lo = mid
    else hi = mid
  }
  const seg = cum[hi] - cum[lo]
  const w = seg < 1e-9 ? 0 : (s - cum[lo]) / seg
  return { x: pts[lo].x + (pts[hi].x - pts[lo].x) * w, y: pts[lo].y + (pts[hi].y - pts[lo].y) * w }
}

/** Unit tangent at arc length s. */
export function tangentAt(poly: Poly, s: number): Vec {
  if (poly.length < 1e-6) return { x: 0, y: 1 }
  const e = Math.min(0.05, poly.length / 2)
  const s0 = Math.max(0, Math.min(s, poly.length - e))
  const a = sampleAt(poly, s0)
  const b = sampleAt(poly, s0 + e)
  const l = Math.hypot(b.x - a.x, b.y - a.y)
  return l < 1e-9 ? { x: 0, y: 1 } : { x: (b.x - a.x) / l, y: (b.y - a.y) / l }
}

/**
 * Speed cap so a runner brakes into sharp cuts: v^2 = vc^2 + 2*decel*d to the next corner.
 * A 90-degree-plus break slows the runner much more than a gentle bend, like a real route.
 */
export function cornerSpeedCap(poly: Poly, s: number, top: number, decel: number): number {
  let cap = top
  for (const c of poly.corners) {
    const d = poly.cum[c.i] - s
    if (d < -1e-6) continue
    if (d > 10) break
    const severity = Math.min(1, c.angle / (Math.PI * 0.75))
    const vc = top * (1 - 0.6 * severity)
    cap = Math.min(cap, Math.sqrt(vc * vc + 2 * decel * d))
  }
  return cap
}
