/**
 * Path fidelity: does the 3D sim run every library play exactly as it is drawn?
 *
 * For every library offense (OFFENSE_CATALOG) against the four defenses used in rules.test.ts this
 * measures, for each offensive player whose drawn path the sim is supposed to follow:
 *
 *  - perpendicular deviation (yards, max + mean) of his sim trajectory from the path the COACH SEES
 *    (the 2D diagram's own curve: src/playbook/geometry.ts `samplePath`, actions chained end to start
 *    exactly like `actionChains`), and whether he passes each drawn waypoint / cut in order;
 *  - route breaks: at every sharp cut of 50 degrees or more the receiver throttles down into the
 *    break and makes it AT the drawn spot (closest approach <= 0.75 yd; sharp paths are not rounded);
 *  - pre-snap motion: the motion runs on its drawn path and is finished (at its drawn end) at the snap;
 *  - QB drops: deepest point reached before the throw vs the drawn drop depth, and when he gets there;
 *  - handoff / pitch mesh: where (vs the point where the drawn paths of passer and carrier meet) and
 *    when (vs the drawn ballPath time) the ball is actually exchanged.
 *
 * What is NOT measured (the sim legitimately overrides the drawing there) and why:
 *  - Rule-moved blocks (RULE_MOVED in sim.ts: zone, reach, down, drive, cut, combo, double, pass):
 *    the drawn path is only footwork for the diagram; the blocking rule engine picks the man and moves
 *    the blocker. Offensive linemen without a pull / trap path are therefore skipped entirely.
 *  - Landmark blockers (pull, trap, kick, lead, arc, wham) are measured only until a defender is within
 *    3.2 yd of them (the distance at which sim.ts lets them come off the landmark to block a man) or
 *    they engage, whichever is first.
 *  - The ball carrier once he has the ball and has reached y > -2.2: that is where sim.ts `readLane`
 *    lets him read the hole and bounce / cut back to daylight (running to daylight is the point).
 *  - A receiver from the moment the ball is thrown TO HIM (he adjusts to the ball) and every player
 *    after a catch elsewhere if he is already off his path (escort / pursuit after the catch).
 *  - A passer after the handoff / pitch leaves his hands: the fake carry-out is not drawn.
 *  - A zone-read QB's keep path when the read says give (the sim drops it), and vice versa.
 *  - Everything after the whistle (tackle, touchdown, out of bounds, incompletion, time).
 *  - The part of the trajectory after a player has reached the end of his drawn path (he settles).
 */
import { describe, expect, it } from 'vitest'
import type { Action, DefenseCall, Play, Vec } from '../playbook/model'
import { defaultSpeed } from '../playbook/model'
import { samplePath } from '../playbook/geometry'
import { OFFENSE_CATALOG, offenseById } from '../playbook/library/offense'
import { buildDefense } from '../playbook/library/defense'
import { BALL_STRIDE, DT, STRIDE, simulate, type SimResult } from './sim'

const stamp = (p: Omit<Play, 'id' | 'createdAt' | 'updatedAt'>, id: string) => ({ ...p, id, createdAt: 0, updatedAt: 0 }) as Play
const call = (s: string): DefenseCall => { const [front, coverage, pressure] = s.split(':'); return { front, coverage, pressure } }
/** same four defenses as rules.test.ts */
const DEFENSES = ['43-over:c3s:none', '34:c2:none', '425:c4:mike', '46:c1r:none']
const RULE_MOVED = ['zone', 'reach', 'down', 'drive', 'cut', 'combo', 'double', 'pass']
const LANDMARK = ['pull', 'trap', 'kick', 'lead', 'arc', 'wham']
const REPORT = !!process.env.FIDELITY_REPORT

function run(offId: string, def: string) {
  const o = stamp(offenseById(offId)!, 'o')
  const d = stamp(buildDefense(call(def), o), 'd')
  return simulate(o, d)
}

// ---------------------------------------------------------------- geometry
const dist = (a: Vec, b: Vec) => Math.hypot(a.x - b.x, a.y - b.y)
function segDist(p: Vec, a: Vec, b: Vec): { d: number; u: number } {
  const ab = { x: b.x - a.x, y: b.y - a.y }
  const l2 = ab.x * ab.x + ab.y * ab.y
  const u = l2 < 1e-12 ? 0 : Math.max(0, Math.min(1, ((p.x - a.x) * ab.x + (p.y - a.y) * ab.y) / l2))
  return { d: Math.hypot(p.x - (a.x + ab.x * u), p.y - (a.y + ab.y * u)), u }
}
interface Line { pts: Vec[]; cum: number[] }
function mkLine(pts: Vec[]): Line {
  const cum = [0]
  for (let i = 1; i < pts.length; i++) cum.push(cum[i - 1] + dist(pts[i - 1], pts[i]))
  return { pts, cum }
}
/** distance to the polyline and the arc length of the closest point */
function project(L: Line, p: Vec): { d: number; s: number } {
  let best = { d: Infinity, s: 0 }
  for (let i = 1; i < L.pts.length; i++) {
    const r = segDist(p, L.pts[i - 1], L.pts[i])
    if (r.d < best.d - 1e-9) best = { d: r.d, s: L.cum[i - 1] + (L.cum[i] - L.cum[i - 1]) * r.u }
  }
  return best
}
const turn = (a: Vec, b: Vec, c: Vec) => {
  const h1 = Math.atan2(b.x - a.x, b.y - a.y), h2 = Math.atan2(c.x - b.x, c.y - b.y)
  let d = h2 - h1
  while (d > Math.PI) d -= 2 * Math.PI
  while (d < -Math.PI) d += 2 * Math.PI
  return Math.abs(d)
}

// ---------------------------------------------------------------- sim accessors
const P = (s: SimResult, i: number, f: number): Vec => { const o = (f * s.players.length + i) * STRIDE; return { x: s.frames[o], y: s.frames[o + 1] } }
const speedAt = (s: SimResult, i: number, f: number) => Math.abs(s.frames[(f * s.players.length + i) * STRIDE + 3])
const holderAt = (s: SimResult, f: number) => s.ball[f * BALL_STRIDE + 3]
const frameOf = (s: SimResult, t: number) => Math.max(0, Math.min(s.frameCount - 1, Math.round((t - s.tStart) / DT)))
const tOf = (s: SimResult, f: number) => s.tStart + f * DT
const whistleT = (s: SimResult) => Math.min(...s.events.filter((e) => ['tackle', 'touchdown', 'out', 'incomplete', 'end'].includes(e.kind)).map((e) => e.t), s.tEnd)

/** Which of a player's actions the sim follows the drawing of (in order), with the drawn chain start of each. */
function followedChain(s: SimResult, i: number): { act: Action; from: Vec }[] {
  const p = s.players[i]
  let cur = p.start
  const out: { act: Action; from: Vec }[] = []
  for (const act of p.actions) {
    const from = cur
    if (act.kind !== 'man' && act.path.length) cur = act.path[act.path.length - 1]
    if (!act.path.length) continue
    if (act.kind === 'block' && (!act.block || RULE_MOVED.includes(act.block))) break // rule engine moves him from here on
    if (!['route', 'run', 'motion', 'pass', 'handoff', 'block'].includes(act.kind)) break
    // zone read: the QB's keep path only runs on a keep
    if (act.kind === 'run' && p.id === 'QB' && p.actions.some((a) => a.kind === 'handoff' && a.fake === 'read') && s.option?.kind !== 'keep') break
    out.push({ act, from })
  }
  return out
}

interface PlayerFid {
  key: string
  kind: string
  maxDev: number
  meanDev: number
  /** drawn waypoints (controls) that should have been reached in the window, and the misses */
  wpChecked: number
  wpMissed: string[]
  outOfOrder: boolean
  /** sharp cuts checked: [rounded-off yards, speed at the cut / speed into the cut] */
  cuts: { at: Vec; miss: number; slow: number; angle: number }[]
  /** peak speed in the window, yd/s */
  peak: number
  /** window [t0, t1] actually measured */
  win: [number, number]
  frames: number
}

function measurePlayer(s: SimResult, i: number): PlayerFid | null {
  const p = s.players[i]
  const chain = followedChain(s, i)
  if (!chain.length) return null
  const isLandmark = chain.some((c) => c.act.kind === 'block' && LANDMARK.includes(c.act.block ?? ''))
  // ---- the drawn line exactly as the 2D diagram draws it (each action from where the previous one ended)
  const drawnPts: Vec[] = []
  const controls: Vec[] = []
  const sharpCorners: { at: Vec; angle: number }[] = []
  for (const { act, from } of chain) {
    const pts = samplePath([from, ...act.path], act.style ?? 'sharp')
    drawnPts.push(...(drawnPts.length ? pts.slice(1) : pts))
    controls.push(...act.path)
    if ((act.style ?? 'sharp') === 'sharp') {
      const c = [from, ...act.path]
      for (let k = 1; k < c.length - 1; k++) { const ang = turn(c[k - 1], c[k], c[k + 1]); if (ang >= (50 * Math.PI) / 180) sharpCorners.push({ at: c[k], angle: ang }) }
    }
  }
  const L = mkLine(drawnPts)
  const total = L.cum[L.cum.length - 1]
  const end = drawnPts[drawnPts.length - 1]

  // ---- the window where the drawing is in charge
  const firstAct = chain[0].act
  const tFirst = firstAct.kind === 'motion' ? (firstAct.t0 ?? -4.5) : Math.max(0, firstAct.t0 ?? 0)
  let t1 = whistleT(s)
  const thrownTo = s.events.find((e) => e.kind === 'pass' && e.b === i)
  if (thrownTo) t1 = Math.min(t1, thrownTo.t)
  const gaveIt = s.events.find((e) => (e.kind === 'handoff' || e.kind === 'pitch') && e.a === i)
  // passer: after the ball leaves his hands his carry-out fake is not drawn (unless the play continues with his own drawn path)
  if (gaveIt && !(s.option?.kind === 'keep' && p.id === 'QB')) t1 = Math.min(t1, gaveIt.t + DT)
  const f0 = frameOf(s, tFirst)
  let f1 = frameOf(s, t1)
  for (let f = f0; f <= f1; f++) {
    const q = P(s, i, f)
    // ball carrier reading the hole (sim.ts readLane): running to daylight is allowed from here
    if (holderAt(s, f) === i && tOf(s, f) > 0 && q.y > -2.2 && chain.some((c) => c.act.kind === 'run')) { f1 = f; break }
    // landmark blockers: a defender close enough to block takes over
    if (isLandmark && tOf(s, f) > 0) {
      const engaged = s.events.some((e) => e.kind === 'engage' && e.a === i && e.t <= tOf(s, f))
      const near = s.players.some((d, j) => d.team === 'D' && dist(P(s, j, f), q) < 3.2)
      if (engaged || near) { f1 = f; break }
    }
    // reached the end of the drawing: he settles from here
    if (dist(q, end) < 0.3 || project(L, q).s >= total - 0.05) { f1 = f; break }
  }
  let maxDev = 0, sumDev = 0, cnt = 0, peak = 0, sReached = 0
  for (let f = f0; f <= f1; f++) {
    const q = P(s, i, f)
    const pr = project(L, q)
    maxDev = Math.max(maxDev, pr.d)
    sumDev += pr.d
    cnt++
    peak = Math.max(peak, speedAt(s, i, f))
    sReached = Math.max(sReached, pr.s)
  }
  // ---- waypoints / cuts reached in order (only the ones the window reaches along the drawing)
  let wpChecked = 0
  const wpMissed: string[] = []
  let lastF = f0, outOfOrder = false
  const wpTol = 0.75
  for (const c of controls) {
    const sc = project(L, c).s
    if (sc > sReached + 0.25) break
    wpChecked++
    let bd = Infinity, bf = -1
    for (let f = lastF; f <= f1; f++) { const d = dist(P(s, i, f), c); if (d < bd) { bd = d; bf = f } }
    if (bd > wpTol) wpMissed.push(`(${c.x.toFixed(1)},${c.y.toFixed(1)}) by ${bd.toFixed(2)}`)
    if (bf < lastF) outOfOrder = true
    else lastF = bf
  }
  // ---- sharp cuts (routes / runs): at the spot, and the runner throttles down into it
  const cuts: PlayerFid['cuts'] = []
  for (const c of sharpCorners) {
    if (project(L, c.at).s > sReached - 0.5) continue
    let bd = Infinity, bf = f0
    for (let f = f0; f <= f1; f++) { const d = dist(P(s, i, f), c.at); if (d < bd) { bd = d; bf = f } }
    // speed carried into the break (best over the second before it) vs the slowest he gets within 0.5 yd of it
    let into = 0, atCut = Infinity
    for (let f = Math.max(f0, bf - Math.round(1.0 / DT)); f < bf; f++) into = Math.max(into, speedAt(s, i, f))
    for (let f = f0; f <= f1; f++) if (dist(P(s, i, f), c.at) < 0.5) atCut = Math.min(atCut, speedAt(s, i, f))
    cuts.push({ at: c.at, miss: bd, slow: into > 0.5 && atCut < Infinity ? atCut / into : 1, angle: (c.angle * 180) / Math.PI })
  }
  return {
    key: p.key, kind: chain.map((c) => c.act.kind + (c.act.block ? `:${c.act.block}` : '')).join('>'),
    maxDev, meanDev: cnt ? sumDev / cnt : 0, wpChecked, wpMissed, outOfOrder, cuts, peak,
    win: [tOf(s, f0), tOf(s, f1)], frames: cnt,
  }
}

/** Handoff / pitch exchange: when and where the ball actually changes hands vs the drawing. */
function measureMesh(s: SimResult) {
  const out: { kind: string; drawnT: number; simT: number; releaseT: number; at: number; reach: number; carrier: string }[] = []
  for (const ev of s.offense.ballPath ?? []) {
    if (ev.kind !== 'handoff' && ev.kind !== 'pitch') continue
    const ci = s.players.findIndex((p) => p.team === 'O' && p.id === ev.to)
    const qi = s.players.findIndex((p) => p.team === 'O' && p.id === ev.from)
    if (ci < 0 || qi < 0) continue
    // the exchange: first frame after the snap the carrier holds the ball
    let fx = -1
    for (let f = frameOf(s, 0); f < s.frameCount; f++) if (holderAt(s, f) === ci) { fx = f; break }
    if (fx < 0) continue // read / option kept it
    // the drawn meeting point: the passer's drawn exchange spot projected onto the carrier's drawn chain
    const q = s.players[qi]
    const giveAct = q.actions.find((a) => a.kind === 'handoff')
    const qSpot = giveAct?.path.length ? giveAct.path[giveAct.path.length - 1] : q.start
    const c = s.players[ci]
    let cur = c.start
    const pts: Vec[] = []
    for (const a of c.actions) {
      if (!a.path.length) continue
      const sp = samplePath([cur, ...a.path], a.style ?? 'sharp')
      pts.push(...(pts.length ? sp.slice(1) : sp))
      cur = a.path[a.path.length - 1]
    }
    const L = mkLine(pts.length > 1 ? pts : [c.start, c.start])
    const pr = project(L, qSpot)
    let mesh = pts[0]
    for (let k = 1; k < L.pts.length; k++) if (L.cum[k] >= pr.s) { const w = (pr.s - L.cum[k - 1]) / Math.max(1e-9, L.cum[k] - L.cum[k - 1]); mesh = { x: L.pts[k - 1].x + (L.pts[k].x - L.pts[k - 1].x) * w, y: L.pts[k - 1].y + (L.pts[k].y - L.pts[k - 1].y) * w }; break }
    const release = s.events.find((e) => e.kind === ev.kind && e.b === ci)
    out.push({ kind: ev.kind, drawnT: ev.t, simT: tOf(s, fx), releaseT: release?.t ?? NaN, at: dist(P(s, ci, fx), mesh), reach: dist(P(s, ci, fx), P(s, qi, fx)), carrier: c.id })
  }
  return out
}

/** QB drop: deepest point before the throw vs the drawn depth, and when he got within 0.3 yd of it. */
function measureDrop(s: SimResult) {
  const qi = s.players.findIndex((p) => p.team === 'O' && p.id === 'QB')
  const q = s.players[qi]
  const drop = q.actions[0]
  if (!drop || drop.kind !== 'pass' || !drop.path.length) return null
  const drawnY = Math.min(...drop.path.map((p) => p.y))
  const tp = s.events.find((e) => e.kind === 'pass')?.t ?? whistleT(s)
  let deepest = Infinity, tReach = Infinity
  for (let f = frameOf(s, 0); f <= frameOf(s, tp); f++) {
    const y = P(s, qi, f).y
    deepest = Math.min(deepest, y)
    if (tReach === Infinity && y <= drawnY + 0.3) tReach = tOf(s, f)
  }
  return { drawnDepth: -drawnY, simDepth: -deepest, tReach, tThrow: tp, start: -q.start.y }
}

// ---------------------------------------------------------------- run everything once
type Row = { play: string; def: string; s: SimResult; players: PlayerFid[] }
let ROWS: Row[] | null = null
function all(): Row[] {
  if (ROWS) return ROWS
  ROWS = []
  for (const e of OFFENSE_CATALOG) for (const def of DEFENSES) {
    const s = run(e.id, def)
    const players: PlayerFid[] = []
    s.players.forEach((p, i) => { if (p.team === 'O') { const m = measurePlayer(s, i); if (m && m.frames > 1) players.push(m) } })
    ROWS.push({ play: e.name, def, s, players })
  }
  if (REPORT) {
    const worst = new Map<string, { dev: number; who: string; misses: number; cutMiss: number }>()
    for (const r of ROWS) for (const m of r.players) {
      const w = worst.get(r.play) ?? { dev: 0, who: '', misses: 0, cutMiss: 0 }
      if (m.maxDev > w.dev) { w.dev = m.maxDev; w.who = `${m.key} ${m.kind} vs ${r.def}` }
      w.misses += m.wpMissed.length
      for (const c of m.cuts) w.cutMiss = Math.max(w.cutMiss, c.miss)
      worst.set(r.play, w)
    }
    const kinds = new Map<string, number>()
    for (const r of ROWS) for (const m of r.players) kinds.set(m.kind, (kinds.get(m.kind) ?? 0) + 1)
    process.stderr.write(`FIDKINDS ${JSON.stringify([...kinds])}\n`)
    for (const [play, w] of worst) process.stderr.write(`FID ${play.padEnd(34)} maxDev ${w.dev.toFixed(2)} (${w.who}) wpMiss ${w.misses} cutMiss ${w.cutMiss.toFixed(2)}\n`)
  }
  return ROWS
}

describe('path fidelity: every library play runs as drawn', () => {
  it('route runners, ball carriers, motion men and landmark blockers stay on the drawn path and pass every waypoint in order', () => {
    const fails: string[] = []
    let measured = 0
    for (const r of all()) for (const m of r.players) {
      measured++
      const tag = `${r.play} vs ${r.def}: ${m.key} (${m.kind}) t ${m.win[0].toFixed(2)}..${m.win[1].toFixed(2)}`
      // a sharp polyline is followed exactly; the only allowance is for the body's no-teleport limiter
      if (m.maxDev > 0.35) fails.push(`${tag}: max deviation ${m.maxDev.toFixed(2)} yd`)
      if (m.meanDev > 0.12) fails.push(`${tag}: mean deviation ${m.meanDev.toFixed(2)} yd`)
      if (m.wpMissed.length) fails.push(`${tag}: missed waypoints ${m.wpMissed.join(', ')}`)
      if (m.outOfOrder) fails.push(`${tag}: waypoints out of order`)
    }
    expect(measured).toBeGreaterThan(OFFENSE_CATALOG.length * DEFENSES.length * 3)
    expect(fails.slice(0, 40)).toEqual([])
  }, 120_000)

  it('route breaks: the receiver throttles down into every sharp cut and makes it at the drawn spot', () => {
    const fails: string[] = []
    let cuts = 0
    for (const r of all()) for (const m of r.players) {
      if (!m.kind.startsWith('route')) continue
      for (const c of m.cuts) {
        cuts++
        const tag = `${r.play} vs ${r.def}: ${m.key} cut ${c.angle.toFixed(0)}deg at (${c.at.x.toFixed(1)},${c.at.y.toFixed(1)})`
        if (c.miss > 0.75) fails.push(`${tag}: rounded off by ${c.miss.toFixed(2)} yd`)
        // speed at the break vs the speed he carried into it (coaching reference for a planted cut):
        // a 50-degree break at <= 90%, a 90-degree speed cut at <= 70%, a 135-degree+ comeback at <= 50%
        const allowed = c.angle <= 90 ? 0.9 - 0.2 * ((c.angle - 50) / 40) : Math.max(0.5, 0.7 - 0.2 * ((c.angle - 90) / 45))
        if (c.slow > allowed + 1e-6) fails.push(`${tag}: no throttle (${(c.slow * 100).toFixed(0)}% speed at the break, max ${(allowed * 100).toFixed(0)}%)`)
      }
    }
    expect(cuts).toBeGreaterThan(50)
    expect(fails.slice(0, 40)).toEqual([])
  }, 120_000)

  it('pre-snap motion runs on its drawn path and is finished at its drawn end at the snap', () => {
    const fails: string[] = []
    let checked = 0
    for (const r of all()) {
      const s = r.s
      s.players.forEach((p, i) => {
        const mo = p.actions.find((a) => a.kind === 'motion')
        if (p.team !== 'O' || !mo || !mo.path.length) return
        checked++
        const endPt = mo.path[mo.path.length - 1]
        const atSnap = P(s, i, frameOf(s, 0))
        const tag = `${r.play} vs ${r.def}: ${p.key} motion`
        if (dist(atSnap, endPt) > 0.6) fails.push(`${tag}: ${dist(atSnap, endPt).toFixed(2)} yd short of the drawn end at the snap`)
        const L = mkLine(samplePath([p.start, ...mo.path], mo.style ?? 'sharp'))
        let mx = 0
        // from when the sim actually started it (it may start earlier than a drawn t0 that is too late to finish)
        const t0 = s.events.find((e) => e.kind === 'motion' && e.a === i)?.t ?? mo.t0 ?? -4.5
        for (let f = frameOf(s, t0); f <= frameOf(s, 0); f++) mx = Math.max(mx, project(L, P(s, i, f)).d)
        if (mx > 0.2) fails.push(`${tag}: off the drawn motion path by ${mx.toFixed(2)} yd`)
      })
    }
    expect(checked).toBeGreaterThan(0)
    expect(fails).toEqual([])
  })

  it('QB drops to the drawn depth before he throws (3-step 4-6 yd, 5-step 7-8 yd off the ball)', () => {
    const fails: string[] = []
    let checked = 0
    for (const r of all()) {
      const d = measureDrop(r.s)
      if (!d || r.s.offense.type !== 'pass') continue
      // only true drop-back passes (boot / screen sets are not 3- or 5-step drops)
      const tag = `${r.play} vs ${r.def}`
      checked++
      if (Math.abs(d.simDepth - d.drawnDepth) > 0.3 && d.tThrow > 0.5) fails.push(`${tag}: dropped to ${d.simDepth.toFixed(2)} yd, drawn ${d.drawnDepth.toFixed(2)}`)
      if (d.tReach > d.tThrow + 1e-6) fails.push(`${tag}: reached his depth at ${d.tReach.toFixed(2)} s, after the throw at ${d.tThrow.toFixed(2)} s`)
    }
    expect(checked).toBeGreaterThan(20)
    expect(fails).toEqual([])
  })

  it('handoffs and pitches are exchanged at the drawn mesh point, on the drawn time', () => {
    const fails: string[] = []
    let checked = 0
    for (const r of all()) for (const m of measureMesh(r.s)) {
      checked++
      const tag = `${r.play} vs ${r.def}: ${m.kind} to ${m.carrier}`
      if (REPORT) process.stderr.write(`MESH ${tag} drawn t ${m.drawnT.toFixed(2)} release ${m.releaseT.toFixed(2)} in hands ${m.simT.toFixed(2)} off mesh ${m.at.toFixed(2)} yd, QB-carrier ${m.reach.toFixed(2)} yd\n`)
      if (m.kind === 'pitch') {
        // a drawn pitch time is the release (the ball is then in the air to the back)
        if (!(m.releaseT >= m.drawnT - DT && m.releaseT <= m.drawnT + 0.1)) fails.push(`${tag}: pitched at ${m.releaseT.toFixed(2)} s, drawn ${m.drawnT.toFixed(2)} s`)
        continue
      }
      // a drawn handoff time is the exchange: the ball is in the carrier's belly on time (one 60 Hz frame of slack) ...
      if (m.simT < m.drawnT - 0.02 || m.simT > m.drawnT + 0.1) fails.push(`${tag}: exchanged at ${m.simT.toFixed(2)} s, drawn ${m.drawnT.toFixed(2)} s`)
      // ... at the spot where the drawn paths of the QB and the carrier meet ...
      if (m.at > 1.0) fails.push(`${tag}: exchanged ${m.at.toFixed(2)} yd from the drawn mesh`)
      // ... hand to hand: the two bodies within arm's reach of each other
      if (m.reach > 1.3) fails.push(`${tag}: QB and carrier ${m.reach.toFixed(2)} yd apart at the exchange`)
    }
    expect(checked).toBeGreaterThan(40)
    expect(fails).toEqual([])
  })

  it('route runners and ball carriers respect position speed caps', () => {
    const fails: string[] = []
    for (const r of all()) for (const m of r.players) {
      const p = r.s.players.find((x) => x.key === m.key)!
      const own = Math.max(0, ...p.actions.map((a) => a.speed ?? 0))
      const cap = Math.max(defaultSpeed(p.pos), own) + 1e-3
      if (m.peak > cap) fails.push(`${r.play} vs ${r.def}: ${m.key} ${m.peak.toFixed(2)} yd/s > ${cap.toFixed(2)}`)
    }
    expect(fails.slice(0, 20)).toEqual([])
  })
})
