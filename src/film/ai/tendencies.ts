/**
 * Scouting tendency helpers. Input is a list of tagged plays (from film tags,
 * either auto-suggested by the engine or entered by the coach).
 */
export type PlayKind = 'run' | 'pass' | 'rpo' | 'screen' | 'kick' | 'other'
export type Hash = 'L' | 'M' | 'R'

export interface TaggedPlay {
  down: 1 | 2 | 3 | 4
  distance: number
  hash?: Hash
  formation?: string
  playType: PlayKind
  /** e.g. 'Power', 'Mesh' */
  concept?: string
  /** direction of the play: to the field/boundary or L/R */
  direction?: 'L' | 'M' | 'R'
  /** yards gained (negative = loss) */
  gain?: number
  result?: string
}

export type DistanceBucket = 'short' | 'medium' | 'long'
/** Standard coaching buckets: short 1-3, medium 4-6, long 7+. */
export const bucketOf = (d: number): DistanceBucket => (d <= 3 ? 'short' : d <= 6 ? 'medium' : 'long')

export interface Split {
  n: number
  run: number
  pass: number
  other: number
  /** share of run among run+pass (rpo counts half each, screens count as pass) */
  runPct: number
  passPct: number
  avgGain: number | null
  /** most frequent concept / formation in this split */
  top: { name: string; n: number; pct: number }[]
}

function split(plays: TaggedPlay[], key: (p: TaggedPlay) => string | undefined = (p) => p.concept): Split {
  let run = 0
  let pass = 0
  let other = 0
  let gainSum = 0
  let gainN = 0
  const counts = new Map<string, number>()
  for (const p of plays) {
    if (p.playType === 'run') run++
    else if (p.playType === 'pass' || p.playType === 'screen') pass++
    else if (p.playType === 'rpo') {
      run += 0.5
      pass += 0.5
    } else other++
    if (typeof p.gain === 'number') {
      gainSum += p.gain
      gainN++
    }
    const k = key(p)
    if (k) counts.set(k, (counts.get(k) ?? 0) + 1)
  }
  const rp = run + pass
  const top = [...counts.entries()].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0])).slice(0, 3).map(([name, n]) => ({ name, n, pct: r(n / plays.length) }))
  return { n: plays.length, run, pass, other, runPct: rp ? r(run / rp) : 0, passPct: rp ? r(pass / rp) : 0, avgGain: gainN ? r(gainSum / gainN, 10) : null, top }
}

function groupBy<K extends string>(plays: TaggedPlay[], key: (p: TaggedPlay) => K | undefined) {
  const m = new Map<K, TaggedPlay[]>()
  for (const p of plays) {
    const k = key(p)
    if (k === undefined) continue
    if (!m.has(k)) m.set(k, [])
    m.get(k)!.push(p)
  }
  return m
}

export interface TendencyReport {
  total: number
  overall: Split
  /** key like "1st & long", "3rd & short" */
  byDownDistance: { key: string; down: number; bucket: DistanceBucket; split: Split }[]
  byFormation: { formation: string; n: number; pct: number; split: Split }[]
  byHash: { hash: Hash; split: Split; directionPct: { L: number; M: number; R: number } | null }[]
  /** human-readable call-outs, strongest first */
  callouts: string[]
}

const ORD = ['', '1st', '2nd', '3rd', '4th']

/** Build a tendency report. `minSample` hides call-outs drawn from tiny samples. */
export function tendencies(plays: TaggedPlay[], minSample = 4): TendencyReport {
  const byDD = groupBy(plays, (p) => `${p.down}|${bucketOf(p.distance)}`)
  const order: DistanceBucket[] = ['short', 'medium', 'long']
  const byDownDistance = [...byDD.entries()]
    .map(([k, ps]) => {
      const [d, b] = k.split('|') as [string, DistanceBucket]
      return { key: `${ORD[+d]} & ${b}`, down: +d, bucket: b, split: split(ps) }
    })
    .sort((a, b) => a.down - b.down || order.indexOf(a.bucket) - order.indexOf(b.bucket))

  const byF = groupBy(plays, (p) => p.formation)
  const byFormation = [...byF.entries()]
    .map(([formation, ps]) => ({ formation, n: ps.length, pct: r(ps.length / plays.length), split: split(ps) }))
    .sort((a, b) => b.n - a.n || a.formation.localeCompare(b.formation))

  const byH = groupBy(plays, (p) => p.hash)
  const byHash = (['L', 'M', 'R'] as Hash[])
    .filter((h) => byH.has(h))
    .map((hash) => {
      const ps = byH.get(hash)!
      const withDir = ps.filter((p) => p.direction)
      const dp = withDir.length
        ? { L: r(withDir.filter((p) => p.direction === 'L').length / withDir.length), M: r(withDir.filter((p) => p.direction === 'M').length / withDir.length), R: r(withDir.filter((p) => p.direction === 'R').length / withDir.length) }
        : null
      return { hash, split: split(ps), directionPct: dp }
    })

  const callouts: { s: string; w: number }[] = []
  for (const d of byDownDistance) {
    if (d.split.n < minSample) continue
    const lean = Math.max(d.split.runPct, d.split.passPct)
    if (lean >= 0.7) callouts.push({ s: `${d.key}: ${Math.round(lean * 100)}% ${d.split.runPct >= d.split.passPct ? 'run' : 'pass'} (${d.split.n} plays)`, w: lean * Math.sqrt(d.split.n) })
  }
  for (const f of byFormation) {
    if (f.n < minSample) continue
    const lean = Math.max(f.split.runPct, f.split.passPct)
    if (lean >= 0.75) callouts.push({ s: `${f.formation}: ${Math.round(lean * 100)}% ${f.split.runPct >= f.split.passPct ? 'run' : 'pass'} (${f.n} plays)`, w: lean * Math.sqrt(f.n) })
  }
  for (const h of byHash) {
    if (!h.directionPct || h.split.n < minSample) continue
    const field = h.hash === 'L' ? 'R' : h.hash === 'R' ? 'L' : null // wide side of the field
    if (field && h.directionPct[field] >= 0.7) callouts.push({ s: `${h.hash} hash: ${Math.round(h.directionPct[field] * 100)}% of plays go to the field (${field})`, w: h.directionPct[field] * Math.sqrt(h.split.n) })
  }
  return { total: plays.length, overall: split(plays), byDownDistance, byFormation, byHash, callouts: callouts.sort((a, b) => b.w - a.w).map((c) => c.s) }
}

const r = (v: number, k = 100) => Math.round(v * k) / k
