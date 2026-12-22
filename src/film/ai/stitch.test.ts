import { describe, expect, it } from 'vitest'
import type { FieldTrack } from './reconstruct'
import { stitchTracks } from './stitch'
import type { TeamLabel } from './types'

// ---- deterministic RNG -------------------------------------------------------
function mulberry32(seed: number) {
  let a = seed >>> 0
  return () => {
    a = (a + 0x6d2b79f5) >>> 0
    let t = a
    t = Math.imul(t ^ (t >>> 15), t | 1)
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61)
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}
const gauss = (r: () => number) => Math.sqrt(-2 * Math.log(1 - r())) * Math.cos(2 * Math.PI * r())

// ---- play simulation ----------------------------------------------------------
// Field coords (yards): x lateral from centre line, y downfield. LOS at y = 50, offense (A) attacks +y.
interface Truth { team: TeamLabel; pts: { t: number; x: number; y: number }[] }

interface Spec { team: TeamLabel; x: number; y: number; vx: number; vy: number; vmax: number; acc: number }

function simulatePlay(seed: number, fps = 5, dur = 4, jitter = 0.7): Truth[] {
  const r = mulberry32(seed)
  const specs: Spec[] = []
  const A = (x: number, y: number, vx: number, vy: number, vmax: number, acc = 2.5) =>
    specs.push({ team: 'A', x, y, vx, vy, vmax, acc })
  const B = (x: number, y: number, vx: number, vy: number, vmax: number, acc = 2.5) =>
    specs.push({ team: 'B', x, y, vx, vy, vmax, acc })
  // Offense: 5 OL (1.5 yd splits), TE, QB, RB, 2 WR + 1 crossing receiver below.
  for (const x of [-3, -1.5, 0, 1.5, 3]) A(x, 49, 0, -1, 3, 1.5)
  A(4.8, 49, 0, 4, 7)
  A(0, 45, 0, -3, 5)
  A(0, 43, 2, 2, 8)
  A(-20, 50, 0, 7, 8.5)
  A(20, 50, 0, 7, 8.5)
  // Crossing receivers (A): meet around t = 2 s near x = 0, y ~ 55.
  A(-12, 51, 6, 2, 8, 0.5)
  // Defense: 4 DL, 3 LB, 2 CB, 2 S.
  for (const x of [-2.5, -0.8, 0.8, 2.5]) B(x, 51, 0, -2, 4, 2)
  for (const x of [-5, 0, 5]) B(x, 55, 0, -1, 7)
  B(-19, 57, 0, -2, 8.5)
  B(19, 57, 0, -2, 8.5)
  B(-8, 63, 0, -1, 8)
  B(8, 63, 0, -1, 8)
  // Turn one of the WRs into the second crosser so we have 11 A.
  specs[9] = { team: 'A', x: 12, y: 51.5, vx: -6, vy: 2, vmax: 8, acc: 0.5 }
  // Umpire.
  specs.push({ team: 'REF', x: 0, y: 56, vx: 0, vy: 0, vmax: 3, acc: 1 })

  const h = 0.02
  const steps = Math.round(dur / h)
  const every = Math.round(1 / fps / h)
  return specs.map((s) => {
    let { x, y, vx, vy } = s
    let ax = 0, ay = 0
    const pts: Truth['pts'] = []
    for (let k = 0; k <= steps; k++) {
      if (k % 25 === 0) { ax = gauss(r) * s.acc; ay = gauss(r) * s.acc }
      if (k % every === 0) pts.push({ t: +(k * h).toFixed(3), x: x + gauss(r) * jitter, y: y + gauss(r) * jitter })
      vx += ax * h; vy += ay * h
      const sp = Math.hypot(vx, vy)
      if (sp > s.vmax) { vx *= s.vmax / sp; vy *= s.vmax / sp }
      x += vx * h; y += vy * h
    }
    return { team: s.team, pts }
  })
}

interface Broken { tracks: FieldTrack[]; owner: Map<number, number>; breaks: number; ptOwner: Map<string, number> }

const key = (t: number, x: number, y: number) => `${t}|${x}|${y}`

/** Break truth tracks into fragments with fresh (shuffled) ids. */
function breakTracks(truth: Truth[], seed: number, pBreak = 0.12, forceAt?: { players: number[]; t: number }): Broken {
  const r = mulberry32(seed * 7919 + 1)
  const frags: { player: number; team: TeamLabel; pts: Truth['pts'] }[] = []
  let breaks = 0
  truth.forEach((tr, pi) => {
    let curr: Truth['pts'] = []
    let k = 0
    while (k < tr.pts.length) {
      const forced = forceAt && forceAt.players.includes(pi) && Math.abs(tr.pts[k].t - forceAt.t) < 1e-6
      if (curr.length && (forced || r() < pBreak)) {
        frags.push({ player: pi, team: tr.team, pts: curr })
        breaks++
        curr = []
        const miss = forced ? 2 : Math.floor(r() * 7) // 0..6 missing samples => 0.2..1.4 s gaps at 5 fps
        k += miss
        if (k >= tr.pts.length) { breaks--; break }
        continue
      }
      curr.push(tr.pts[k])
      k++
    }
    if (curr.length) frags.push({ player: pi, team: tr.team, pts: curr })
  })
  // Fresh ids in shuffled order.
  const ids = frags.map((_, i) => i + 1)
  for (let i = ids.length - 1; i > 0; i--) { const j = Math.floor(r() * (i + 1)); [ids[i], ids[j]] = [ids[j], ids[i]] }
  const owner = new Map<number, number>()
  const ptOwner = new Map<string, number>()
  const tracks: FieldTrack[] = frags.map((f, i) => {
    owner.set(ids[i], f.player)
    for (const q of f.pts) ptOwner.set(key(q.t, q.x, q.y), f.player)
    return { id: ids[i], team: f.team, pts: f.pts.map((q) => ({ t: q.t, p: { x: q.x, y: q.y } })) }
  })
  tracks.sort((a, b) => a.id - b.id)
  return { tracks, owner, breaks, ptOwner }
}

/** Score the reported merges: a merge is wrong when the tail of `into` and the head of `from` are different true players. */
function evaluate(tracks: FieldTrack[], merges: { into: number; from: number }[], br: Broken) {
  const tail = new Map<number, number>()
  for (const tr of tracks) tail.set(tr.id, br.owner.get(tr.id)!)
  let good = 0, bad = 0
  for (const m of merges) {
    if (tail.get(m.into) === br.owner.get(m.from)) good++
    else bad++
    tail.set(m.into, tail.get(m.from)!)
  }
  return { good, bad }
}

function runSuite(o: { pBreak: number; fps?: number; jitter?: number; seeds?: number }) {
  let joins = 0, wrong = 0, breaksTotal = 0, merged = 0, fragsBefore = 0
  const perTeam: Record<'A' | 'B', number[]> = { A: [], B: [] }
  for (let seed = 1; seed <= (o.seeds ?? 16); seed++) {
    const truth = simulatePlay(seed, o.fps ?? 5, 4, o.jitter ?? 0.7)
    const br = breakTracks(truth, seed, o.pBreak, { players: [9, 10], t: 1.8 })
    const res = stitchTracks(br.tracks)
    const ev = evaluate(br.tracks, res.merges, br)
    joins += ev.good + ev.bad
    wrong += ev.bad
    merged += ev.good
    breaksTotal += br.breaks
    fragsBefore += br.tracks.filter((x) => x.team !== 'REF').length
    for (const t of ['A', 'B'] as const) perTeam[t].push(res.tracks.filter((x) => x.team === t).length)
  }
  const mean = (xs: number[]) => xs.reduce((s, x) => s + x, 0) / xs.length
  const r = {
    purity: 1 - wrong / Math.max(1, joins),
    recall: merged / Math.max(1, breaksTotal),
    a: mean(perTeam.A),
    b: mean(perTeam.B),
    fragsPerTeam: fragsBefore / (o.seeds ?? 16) / 2,
  }
  console.info(
    `[stitch fps=${o.fps ?? 5} jitter=${o.jitter ?? 0.7}] breaks=${breaksTotal} merges=${joins} wrong=${wrong} ` +
      `purity=${r.purity.toFixed(3)} recall=${r.recall.toFixed(3)} fragments/team=${r.fragsPerTeam.toFixed(1)} ` +
      `tracks/team A=${r.a.toFixed(1)} B=${r.b.toFixed(1)}`,
  )
  return r
}

describe('stitchTracks', () => {
  it('repairs fragmented tracks with high purity (5 fps, 0.7 yd jitter)', () => {
    const r = runSuite({ pBreak: 0.06 })
    expect(r.purity).toBeGreaterThanOrEqual(0.97)
    expect(r.recall).toBeGreaterThanOrEqual(0.7)
    for (const n of [r.a, r.b]) {
      expect(n).toBeGreaterThanOrEqual(11)
      expect(n).toBeLessThanOrEqual(15)
    }
  })

  it('stays pure at 10 fps and on noisier film', () => {
    const f10 = runSuite({ pBreak: 0.04, fps: 10 })
    expect(f10.purity).toBeGreaterThanOrEqual(0.97)
    expect(f10.recall).toBeGreaterThanOrEqual(0.75)
    const noisy = runSuite({ pBreak: 0.06, jitter: 1.2 })
    expect(noisy.purity).toBeGreaterThanOrEqual(0.95)
    expect(noisy.recall).toBeGreaterThanOrEqual(0.5)
  })

  it('keeps the crossing receivers apart', () => {
    let wrong = 0
    for (const seed of [11, 12, 13, 14, 15]) {
      const truth = simulatePlay(seed)
      const br = breakTracks(truth, seed, 0, { players: [9, 10], t: 1.8 })
      const res = stitchTracks(br.tracks)
      wrong += evaluate(br.tracks, res.merges, br).bad
      expect(res.tracks.filter((x) => x.team === 'A')).toHaveLength(11)
    }
    expect(wrong).toBe(0)
  })

  it('leaves unbroken tracks unchanged', () => {
    const truth = simulatePlay(3)
    const br = breakTracks(truth, 3, 0)
    const res = stitchTracks(br.tracks)
    expect(res.merges).toEqual([])
    expect(res.tracks).toEqual(br.tracks)
  })

  it('never merges referee fragments', () => {
    const truth = simulatePlay(5)
    const br = breakTracks(truth, 5, 0.25)
    const refIds = new Set(br.tracks.filter((t) => t.team === 'REF').map((t) => t.id))
    expect(refIds.size).toBeGreaterThan(1)
    const res = stitchTracks(br.tracks)
    expect(res.merges.some((m) => refIds.has(m.into) || refIds.has(m.from))).toBe(false)
    expect(res.tracks.filter((t) => t.team === 'REF')).toHaveLength(refIds.size)
    // A ref fragment that is a perfect continuation of a player is still not joined.
    const player: FieldTrack = { id: 900, team: 'A', pts: [0, 0.2, 0.4].map((t) => ({ t, p: { x: 0, y: 50 + 5 * t } })) }
    const ref: FieldTrack = { id: 901, team: 'REF', pts: [0.8, 1, 1.2].map((t) => ({ t, p: { x: 0, y: 50 + 5 * t } })) }
    expect(stitchTracks([player, ref]).merges).toEqual([])
  })

  it('joins a simple broken straight run, keeps the earlier id and fills the gap', () => {
    const a: FieldTrack = { id: 7, team: 'A', pts: [0, 0.2, 0.4, 0.6].map((t) => ({ t, p: { x: 1, y: 40 + 6 * t } })) }
    const b: FieldTrack = { id: 3, team: 'UNK', pts: [1.2, 1.4, 1.6].map((t) => ({ t, p: { x: 1, y: 40 + 6 * t } })) }
    const res = stitchTracks([b, a])
    expect(res.tracks).toHaveLength(1)
    const tr = res.tracks[0]
    expect(tr.id).toBe(7)
    expect(tr.team).toBe('A')
    expect(tr.pts.map((q) => +q.t.toFixed(3))).toEqual([0, 0.2, 0.4, 0.6, 0.8, 1, 1.2, 1.4, 1.6])
    expect(tr.pts[5].p.y).toBeCloseTo(46, 5)
    expect(res.merges).toEqual([{ into: 7, from: 3, gap: 0.6, score: expect.any(Number) }])
  })

  it('is fast for ~60 tracks x 50 samples', () => {
    const r = mulberry32(99)
    const tracks: FieldTrack[] = Array.from({ length: 60 }, (_, i) => {
      const t0 = Math.floor(r() * 40) * 0.2, x0 = r() * 40 - 20, y0 = 40 + r() * 20, vx = gauss(r) * 3, vy = gauss(r) * 3
      return {
        id: i + 1,
        team: i % 2 ? 'A' : 'B',
        pts: Array.from({ length: 50 }, (_, k) => ({ t: +(t0 + k * 0.2).toFixed(3), p: { x: x0 + vx * k * 0.2 + gauss(r) * 0.7, y: y0 + vy * k * 0.2 + gauss(r) * 0.7 } })),
      }
    })
    const t = performance.now()
    stitchTracks(tracks)
    const ms = performance.now() - t
    console.info(`[stitch perf] 60x50 in ${ms.toFixed(1)} ms`)
    expect(ms).toBeLessThan(500)
  })
})
