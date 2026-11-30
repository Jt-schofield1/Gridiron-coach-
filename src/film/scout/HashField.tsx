import type { HashColumn } from './patterns'

/** NFHS hash: 8.9 yd either side of the middle of the field. */
const HASH = 8.889
const HALF = 26.667
const BALL_Y = 15

const pct = (k: number, n: number) => (n ? Math.round((k / n) * 100) : 0)

/**
 * One hash, drawn from above with the offense going up the page: the ball on
 * the hash, arrows to each side sized by where their runs went, and the field
 * (wide) and boundary (short) sides labelled.
 */
export function HashField({ col, compact = false }: { col: HashColumn; compact?: boolean }) {
  const bx = col.hash === 'L' ? -HASH : col.hash === 'R' ? HASH : 0
  const { left, right } = col.runs
  const total = left + right
  const fieldIsRight = col.hash === 'L'
  const w = (k: number) => (total ? 0.6 + 2.6 * (k / total) : 0.8)
  const label = col.hash === 'L' ? 'Ball on the left hash' : col.hash === 'R' ? 'Ball on the right hash' : 'Ball in the middle'
  const sideWord = (isLeft: boolean) => (col.hash === 'M' ? (isLeft ? 'Left' : 'Right') : (isLeft !== fieldIsRight ? 'Field' : 'Boundary'))
  return (
    <svg viewBox={`${-HALF} 0 ${HALF * 2} 22`} className="block w-full" role="img" data-testid={`hash-field-${col.hash}`}
      aria-label={`${label}: ${col.n} plays${total ? `, runs ${pct(left, total)}% to the left, ${pct(right, total)}% to the right` : ''}`}>
      <rect x={-HALF} y={0} width={HALF * 2} height={22} className="fill-surface-2" />
      {[5, 10, 15, 20].map((y) => <line key={y} x1={-HALF} x2={HALF} y1={y} y2={y} className="stroke-line" strokeWidth={0.25} />)}
      {[-HASH, HASH].flatMap((x) => [1.5, 11, 18.5].map((y) => <line key={`${x}${y}`} x1={x - 0.8} x2={x + 0.8} y1={y} y2={y} className="stroke-muted" strokeWidth={0.25} />))}
      <line x1={-HALF} x2={HALF} y1={BALL_Y} y2={BALL_Y} className="stroke-primary" strokeWidth={0.35} strokeDasharray="1 0.8" />
      {/* run arrows */}
      {total > 0 && (
        <>
          <Arrow x1={bx - 1.5} x2={-HALF + 3} y={BALL_Y - 5} width={w(left)} />
          <Arrow x1={bx + 1.5} x2={HALF - 3} y={BALL_Y - 5} width={w(right)} />
          <text x={(bx - 1.5 + -HALF + 3) / 2} y={5.6} textAnchor="middle" className="fill-ink font-jersey" fontSize={compact ? 3.4 : 3.8}>{pct(left, total)}%</text>
          <text x={(bx + 1.5 + HALF - 3) / 2} y={5.6} textAnchor="middle" className="fill-ink font-jersey" fontSize={compact ? 3.4 : 3.8}>{pct(right, total)}%</text>
        </>
      )}
      <ellipse cx={bx} cy={BALL_Y} rx={1.3} ry={0.85} className="fill-ink" />
      <text x={-HALF + 1} y={20.8} className="fill-muted" fontSize={2.8} fontWeight={700}>{sideWord(true)}</text>
      <text x={HALF - 1} y={20.8} textAnchor="end" className="fill-muted" fontSize={2.8} fontWeight={700}>{sideWord(false)}</text>
      {total === 0 && <text x={0} y={7} textAnchor="middle" className="fill-muted" fontSize={2.8}>No runs with a direction yet</text>}
    </svg>
  )
}

function Arrow({ x1, x2, y, width }: { x1: number; x2: number; y: number; width: number }) {
  const dir = Math.sign(x2 - x1)
  const head = 1.6 + width * 0.6
  return (
    <g className="fill-primary stroke-primary">
      <path d={`M${x1} ${y + 5} L${x1} ${y} L${x2 - dir * head} ${y}`} fill="none" strokeWidth={width} strokeLinejoin="round" />
      <path d={`M${x2} ${y} L${x2 - dir * head} ${y - head * 0.75} L${x2 - dir * head} ${y + head * 0.75} Z`} stroke="none" />
    </g>
  )
}
