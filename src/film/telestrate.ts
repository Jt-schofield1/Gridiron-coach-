/** Telestrator geometry. Points are in a W x H drawing space (normalised video coords scaled). */
export type P = { x: number; y: number }

/** Drop points closer than `min` to the previous kept point (pen jitter, 120 Hz Pencil input). */
export function thin(pts: P[], min: number): P[] {
  if (pts.length < 3) return pts.slice()
  const out = [pts[0]]
  for (let i = 1; i < pts.length - 1; i++) {
    const a = out[out.length - 1]
    if (Math.hypot(pts[i].x - a.x, pts[i].y - a.y) >= min) out.push(pts[i])
  }
  out.push(pts[pts.length - 1])
  return out
}

/** Smooth SVG path through points (quadratic midpoints). */
export function smoothPath(pts: P[]): string {
  if (!pts.length) return ''
  if (pts.length < 3) return `M${f(pts[0].x)} ${f(pts[0].y)}` + pts.slice(1).map((p) => `L${f(p.x)} ${f(p.y)}`).join('')
  let d = `M${f(pts[0].x)} ${f(pts[0].y)}`
  for (let i = 1; i < pts.length - 1; i++) {
    const m = { x: (pts[i].x + pts[i + 1].x) / 2, y: (pts[i].y + pts[i + 1].y) / 2 }
    d += `Q${f(pts[i].x)} ${f(pts[i].y)} ${f(m.x)} ${f(m.y)}`
  }
  const l = pts[pts.length - 1]
  return d + `L${f(l.x)} ${f(l.y)}`
}

/** Arrow head (two barbs) at the end of a->b. */
export function arrowHead(a: P, b: P, size: number): [P, P] {
  const ang = Math.atan2(b.y - a.y, b.x - a.x)
  const s = 0.5
  return [
    { x: b.x - size * Math.cos(ang - s), y: b.y - size * Math.sin(ang - s) },
    { x: b.x - size * Math.cos(ang + s), y: b.y - size * Math.sin(ang + s) },
  ]
}

/** Ellipse spanned by a drag from a to b (bounding box corners). */
export function ellipseOf(a: P, b: P): { cx: number; cy: number; rx: number; ry: number } {
  return { cx: (a.x + b.x) / 2, cy: (a.y + b.y) / 2, rx: Math.abs(b.x - a.x) / 2, ry: Math.abs(b.y - a.y) / 2 }
}

/** Direction for an arrow drawn freehand: from the first point to a point averaged near the end. */
export function arrowTail(pts: P[]): P {
  const n = pts.length
  if (n < 2) return pts[0]
  return pts[Math.max(0, n - 4)]
}

const f = (v: number) => Math.round(v * 10) / 10
