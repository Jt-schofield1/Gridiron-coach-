import { useMemo } from 'react'
import type { TrackingView } from './analysis'

/**
 * Bird's-eye replay of what the tracker saw, in step with the film: every player as a dot on a
 * flat field, with a fading trail and the route the AI read next to each receiver. Offense attacks
 * up the screen; the line of scrimmage is the bold line. Theme colors only.
 */
const X0 = -27, X1 = 27, Y0 = -12, Y1 = 26
const TRAIL = 1.6 // seconds of trail behind each dot

function at(pts: { t: number; p: { x: number; y: number } }[], t: number) {
  if (!pts.length || t < pts[0].t - 0.3 || t > pts[pts.length - 1].t + 0.3) return null
  for (let i = 1; i < pts.length; i++) {
    if (pts[i].t >= t) {
      const a = pts[i - 1], b = pts[i]
      const u = Math.max(0, Math.min(1, (t - a.t) / Math.max(1e-6, b.t - a.t)))
      return { x: a.p.x + u * (b.p.x - a.p.x), y: a.p.y + u * (b.p.y - a.p.y) }
    }
  }
  return t <= pts[0].t ? pts[0].p : pts[pts.length - 1].p
}

/** 3-point moving average: tracking jitter makes raw trails look like scribbles. */
function smooth(pts: { t: number; p: { x: number; y: number } }[]) {
  return pts.map((q, i) => {
    const a = pts[Math.max(0, i - 1)].p, b = pts[Math.min(pts.length - 1, i + 1)].p
    return { t: q.t, p: { x: (a.x + 2 * q.p.x + b.x) / 4, y: (a.y + 2 * q.p.y + b.y) / 4 } }
  })
}

const clampX = (x: number) => Math.max(X0, Math.min(X1, x))
const clampY = (y: number) => Math.max(Y0, Math.min(Y1, y))

export default function TrackingMap({ view, time, className = '' }: { view: TrackingView; time: number; className?: string }) {
  const lines = useMemo(() => [-10, -5, 5, 10, 15, 20, 25].filter((y) => y > Y0 && y < Y1), [])
  const post = time >= view.snap + 0.4
  const tracks = useMemo(() => view.tracks.map((t) => ({ ...t, pts: smooth(t.pts) })), [view])
  // SVG y grows down: flip so downfield is up.
  const Y = (y: number) => -clampY(y)
  return (
    <svg viewBox={`${X0} ${-Y1} ${X1 - X0} ${Y1 - Y0}`} className={`block w-full ${className}`} role="img" aria-label="Bird's-eye tracking of this play" data-testid="tracking-map">
      <rect x={X0} y={-Y1} width={X1 - X0} height={Y1 - Y0} fill="var(--surface)" />
      {/* hash marks and 5-yard lines from the line of scrimmage */}
      {lines.map((y) => (
        <g key={y}>
          <line x1={X0} x2={X1} y1={-y} y2={-y} stroke="var(--border)" strokeWidth={0.18} />
          <text x={X0 + 0.8} y={-y - 0.5} fontSize={1.6} fill="var(--muted)" fontFamily="var(--font-sans)">{y > 0 ? `+${y}` : y}</text>
        </g>
      ))}
      {Array.from({ length: Y1 - Y0 }, (_, k) => Y0 + k).map((y) => (
        <g key={`h${y}`} stroke="var(--border)" strokeWidth={0.12}>
          <line x1={-6.17 - 0.5} x2={-6.17 + 0.5} y1={-y} y2={-y} />
          <line x1={6.17 - 0.5} x2={6.17 + 0.5} y1={-y} y2={-y} />
        </g>
      ))}
      <line x1={X0} x2={X1} y1={0} y2={0} stroke="var(--primary-ui)" strokeWidth={0.35} />
      <text x={X1 - 0.8} y={1.9} fontSize={1.5} textAnchor="end" fill="var(--primary-text)" fontWeight={700} fontFamily="var(--font-sans)">LOS</text>

      {/* full post-snap path, faint, so the route shape reads even when paused */}
      {post && tracks.filter((t) => t.side === 'O').map((t) => {
        const pts = t.pts.filter((q) => q.t >= view.snap && q.t <= time)
        if (pts.length < 2) return null
        return <polyline key={`f${t.id}`} points={pts.map((q) => `${clampX(q.p.x)},${Y(q.p.y)}`).join(' ')} fill="none" stroke="var(--primary-text)" strokeOpacity={0.35} strokeWidth={0.3} strokeLinejoin="round" />
      })}
      {/* fading trails */}
      {tracks.map((t) => {
        const pts = t.pts.filter((q) => q.t <= time && q.t >= time - TRAIL)
        if (pts.length < 2 || t.side === 'REF') return null
        return <polyline key={`t${t.id}`} points={pts.map((q) => `${clampX(q.p.x)},${Y(q.p.y)}`).join(' ')} fill="none"
          stroke={t.side === 'O' ? 'var(--primary-ui)' : 'var(--secondary-text)'} strokeOpacity={t.side === 'O' ? 1 : 0.55} strokeWidth={t.side === 'O' ? 0.45 : 0.3} strokeLinecap="round" strokeLinejoin="round" />
      })}
      {/* players */}
      {tracks.map((t) => {
        const p = at(t.pts, time)
        if (!p) return null
        const x = clampX(p.x), y = Y(p.y)
        const label = t.player && post ? view.labels.get(t.player) : undefined
        if (t.side === 'REF') return <circle key={t.id} cx={x} cy={y} r={0.45} fill="var(--muted)" />
        return (
          <g key={t.id} data-side={t.side}>
            {t.side === 'O'
              ? <circle cx={x} cy={y} r={0.85} fill="var(--primary)" stroke="var(--text)" strokeWidth={0.15} />
              : <path d={`M${x - 0.75} ${y - 0.75} L${x + 0.75} ${y + 0.75} M${x + 0.75} ${y - 0.75} L${x - 0.75} ${y + 0.75}`} stroke="var(--secondary-text)" strokeWidth={0.32} strokeLinecap="round" />}
            {t.side === 'O' && t.player && !label && <text x={x} y={y + 0.5} fontSize={0.95} textAnchor="middle" fill="var(--on-primary)" fontWeight={700} fontFamily="var(--font-sans)">{t.player.replace(/\d+$/, '').slice(0, 2)}</text>}
            {label && (
              <g>
                <rect x={x + 1.1} y={y - 1.3} width={label.length * 0.85 + 1.2} height={2} fill="var(--text)" />
                <text x={x + 1.7} y={y + 0.15} fontSize={1.3} fill="var(--surface)" fontWeight={700} fontFamily="var(--font-sans)">{label}</text>
              </g>
            )}
          </g>
        )
      })}
    </svg>
  )
}
