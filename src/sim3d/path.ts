import type { Vec } from '../playbook/model'
import { samplePath } from '../playbook/geometry'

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

/** Build a path from a start position through the action's points. */
export function buildPoly(start: Vec, points: Vec[], style: 'sharp' | 'curve' = 'sharp'): Poly {
  const ctrl = [start, ...points].filter((p, i, a) => i === 0 || dist(p, a[i - 1]) > 1e-6)
  // Curves are sampled with the 2D diagram's own spline (geometry.ts samplePath), so the sim runs
  // exactly the curve the coach drew and sees, not a different spline through the same points.
  const pts = style === 'curve' ? samplePath(ctrl, 'curve', 12).map((p) => ({ ...p })) : ctrl.map((p) => ({ ...p }))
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
