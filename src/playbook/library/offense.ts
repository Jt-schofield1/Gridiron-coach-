/**
 * Offensive play library: run and pass concepts generated onto library formations.
 *
 * Plays are ordinary model.ts Plays. Linemen carry a blocking rule (`block`, `dir`, `partner`,
 * `climb`, `finish`) and a footwork / landmark path; the 3D sim resolves the actual defender to
 * block from the rule at the snap, so the same play works against any front.
 */
import type { Action, BlockKind, Play, PlayPlayer, Vec } from '../model'
import { defaultSpeed } from '../model'
import { samplePath } from '../geometry'
import { analyzeFormation, gapX, type FormationInfo } from './analyze'
import { LIB_FORMATIONS, formationById } from './formations'

type Dir = 'L' | 'R'
type LibPlay = Omit<Play, 'id' | 'createdAt' | 'updatedAt'>

const v = (x: number, y: number): Vec => ({ x: Math.round(x * 100) / 100, y: Math.round(y * 100) / 100 })
const OLS = ['LT', 'LG', 'C', 'RG', 'RT']

export interface Ctx {
  pl: PlayPlayer[]
  f: FormationInfo
  ps: 1 | -1
  dir: Dir
  under: boolean
  get: (id: string) => PlayPlayer | undefined
  /** playside / backside linemen */
  PT: PlayPlayer; PG: PlayPlayer; C: PlayPlayer; BG: PlayPlayer; BT: PlayPlayer
  QB: PlayPlayer
  /** attached tight ends (play side, back side) */
  teP?: PlayPlayer
  teB?: PlayPlayer
  /** deepest back (tailback), and the up back / offset back if any */
  tail?: PlayPlayer
  up?: PlayPlayer
  /** receivers not attached and not in the backfield */
  wide: PlayPlayer[]
}

export function ctxFor(players: PlayPlayer[], dir: Dir): Ctx {
  const pl = structuredClone(players)
  const f = analyzeFormation(pl)
  const ps = dir === 'R' ? 1 : -1
  const get = (id: string) => pl.find((q) => q.id === id)
  const side = (id: 'T' | 'G', s: number) => get(s > 0 ? `R${id}` : `L${id}`)!
  const byId = (r?: { id: string }) => (r ? get(r.id) : undefined)
  const backs = f.backs.map((b) => get(b.id)!).sort((a, b) => a.at.y - b.at.y)
  const tail = backs[0]
  const up = backs.length > 1 ? backs[backs.length - 1] : undefined
  const teIds = new Set([f.te[1]?.id, f.te[-1]?.id].filter(Boolean))
  const wide = pl.filter((q) => !OLS.includes(q.id) && q.id !== 'QB' && !backs.includes(q) && !teIds.has(q.id))
  return {
    pl, f, ps, dir, under: get('QB')!.at.y > -2.5, get,
    PT: side('T', ps), PG: side('G', ps), C: get('C')!, BG: side('G', -ps), BT: side('T', -ps), QB: get('QB')!,
    teP: byId(f.te[ps]), teB: byId(f.te[-ps]), tail, up, wide,
  }
}

// ---------------------------------------------------------------- blocking helpers

function blk(q: PlayPlayer, block: BlockKind, path: Vec[], extra: Partial<Action> = {}) {
  // pulling linemen run at their top pulling speed (a touch faster than their default)
  const speed = (block === 'pull' || block === 'trap') && OLS.includes(q.id) ? 6 : undefined
  q.actions = [{ kind: 'block', block, path, ...(speed ? { speed } : {}), ...extra }]
}
const footwork = (c: Ctx, q: PlayPlayer, kind: BlockKind): Vec[] => {
  const { x, y } = q.at
  switch (kind) {
    case 'zone': return [v(x + c.ps * 1.0, y + 1.0)]
    case 'reach': return [v(x + c.ps * 1.4, y + 0.7)]
    case 'down': return [v(x - c.ps * 1.0, y + 1.0)]
    case 'cut': return [v(x - c.ps * 0.3, y + 0.6)]
    case 'pass': return [v(x + Math.sign(x || 0.001) * (Math.abs(x) > 3.5 ? 1.0 : 0.3), y - (Math.abs(x) > 3.5 ? 2.0 : 1.4))]
    default: return [v(x, y + 1.4)]
  }
}
const line = (c: Ctx, q: PlayPlayer | undefined, kind: BlockKind, extra: Partial<Action> = {}) => {
  if (q) blk(q, kind, footwork(c, q, kind), { dir: c.dir, ...extra })
}
/** Pull path: open-hip step, flat across behind the line, then turn up at the landmark x. */
function pullPath(c: Ctx, q: PlayPlayer, landmarkX: number, finish: 'kick' | 'wrap' | 'lead'): Vec[] {
  const { x, y } = q.at
  const deep = y - 0.9
  const pts = [v(x + c.ps * 0.7, deep), v(landmarkX - c.ps * 1.2, deep - 0.1)]
  if (finish === 'kick') pts.push(v(landmarkX, y + 0.2))
  else pts.push(v(landmarkX, y + 0.4), v(landmarkX + c.ps * 0.2, y + 2.8))
  return pts
}
/** Wide receivers / non-blocking skill players stalk the man over them on runs. */
function stalk(c: Ctx, skip: PlayPlayer[] = []) {
  for (const q of c.wide) if (!skip.includes(q) && !q.actions.length) blk(q, 'drive', [v(q.at.x, q.at.y + 3.5)])
}
function runPath(start: Vec, aimX: number, ps: number, meshY = -1.2): Vec[] {
  return [v(start.x + (aimX - start.x) * 0.45, start.y + (meshY - start.y) * 0.55), v(aimX, -1.0), v(aimX + ps * 0.4, 3), v(aimX + ps * 0.9, 12)]
}

function snapOnly(): NonNullable<Play['ballPath']> { return [{ from: 'C', to: 'QB', t: 0, kind: 'snap' }] }

/** Seconds to run `d` yards from a standing start: accelerate at `a` to `top` (and brake at `b` to stop there). */
function runTime(d: number, top: number, a = 10, b = 0): number {
  if (d <= 1e-6) return 0
  const k = 1 / (2 * a) + (b ? 1 / (2 * b) : 0)
  const vPk = Math.sqrt(d / k)
  return vPk <= top ? vPk / a + (b ? vPk / b : 0) : d / top + top / (2 * a) + (b ? top / (2 * b) : 0)
}

/**
 * Hand the ball to `carrier` on `path`; the QB opens to the mesh point.
 *
 * The mesh is drawn so it can really be made hand to hand, on time (the 3D sim runs it exactly as drawn):
 *  - the mesh is a point ON the back's drawn track, and the QB's drawn spot is at arm's length (0.6 yd) beside it;
 *  - it is the first point of the track that the QB (6 yd/s, braking into his spot) gets to no later than the back
 *    (sim accelerations: 10 yd/s^2, braking 14), so neither has to wait long or reach across the backfield;
 *  - gun: the back is beside the QB, so the mesh is where the track crosses the QB's face, in front of him;
 *  - the handoff time is when the back arrives there, never before the QB can have the snap and ride the mesh
 *    (`minT`); if that is later than the back would arrive, the back's start (t0) is delayed to arrive on time.
 */
function handoff(c: Ctx, carrier: PlayPlayer, path: Vec[], extra: Partial<Action> = {}, keep?: Vec[], run: { t0?: number; speed?: number; minT?: number } = {}): NonNullable<Play['ballPath']> {
  const qb = c.QB.at
  const top = run.speed ?? defaultSpeed(carrier.pos)
  const qbTime = (to: Vec) => runTime(Math.hypot(to.x - qb.x, to.y - qb.y), 6, 10, 14)
  let mesh: Vec, qPt: Vec, sMesh: number
  if (!c.under && Math.abs(carrier.at.y - qb.y) < 1.5) {
    const side = Math.sign((path[1] ?? path[0]).x - qb.x) || c.ps
    mesh = v(qb.x + side * 0.3, qb.y + 0.6)
    path = [mesh, ...path.slice(1)]
    qPt = v(qb.x + side * 0.1, qb.y)
    sMesh = Math.hypot(mesh.x - carrier.at.x, mesh.y - carrier.at.y)
  } else {
    const track = samplePath([carrier.at, ...path], 'curve')
    let s = 0
    mesh = path[0]; qPt = qb; sMesh = 0
    let best = Infinity
    for (let k = 1; k < track.length; k++) {
      const a = track[k - 1], b = track[k]
      const tl = Math.hypot(b.x - a.x, b.y - a.y)
      if (tl < 1e-9) continue
      s += tl
      if (b.y > -1.2) break // the QB stays in the backfield
      // the QB's spot: arm's length beside the track, on his side of it
      const nx = -(b.y - a.y) / tl, ny = (b.x - a.x) / tl
      const sd = Math.sign(nx * (qb.x - b.x) + ny * (qb.y - b.y)) || 1
      const spot = v(b.x + nx * sd * 0.6, Math.min(b.y + ny * sd * 0.6, qb.y))
      // the earliest exchange both can make (ties: the first such point on the track)
      const T = Math.max(qbTime(spot), (run.t0 ?? 0) + runTime(s, top))
      if (T < best - 1e-3) { best = T; mesh = v(b.x, b.y); qPt = spot; sMesh = s }
    }
  }
  const minT = run.minT ?? (c.under ? 0.45 : 0.65)
  const arrive = runTime(sMesh, top)
  const t0 = Math.max(run.t0 ?? 0, minT - arrive, qbTime(qPt) - arrive)
  const t = Math.round((t0 + arrive) * 100) / 100
  carrier.actions = [{ kind: 'run', path, style: 'curve', ...(t0 > 0.005 ? { t0: Math.round(t0 * 100) / 100 } : {}), ...(run.speed ? { speed: run.speed } : {}) }]
  c.QB.actions = [{ kind: 'handoff', path: [qPt], target: carrier.id, ...extra }]
  if (keep) c.QB.actions.push({ kind: 'run', path: keep, style: 'curve' })
  return [{ from: 'C', to: 'QB', t: 0, kind: 'snap' }, { from: 'QB', to: carrier.id, t, kind: 'handoff' }]
}

// ---------------------------------------------------------------- run concepts

type Gen = (c: Ctx) => { ballPath: NonNullable<Play['ballPath']>; notes: string; type?: Play['type'] } | null

const IZ: Gen = (c) => {
  if (!c.tail) return null
  for (const q of [c.BT, c.BG, c.C, c.PG, c.PT, c.teP, c.teB]) line(c, q, 'zone')
  if (c.up) blk(c.up, 'lead', [v(c.ps * 1.5, -1), v(c.ps * 2.2, 2.5)])
  stalk(c)
  const aim = gapX(c.f, 'A', c.ps) + c.ps * 1.0
  return { ballPath: handoff(c, c.tail, runPath(c.tail.at, aim, c.ps)), notes: 'Inside zone: covered = block the defender on you, uncovered = combo to the backer. Aim: playside guard\'s outside hip, read the first down lineman past the center (bang, bend or bounce).' }
}

const ZONE_READ: Gen = (c) => {
  if (!c.tail || c.under) return null
  for (const q of [c.BG, c.C, c.PG, c.PT, c.teP]) line(c, q, 'zone')
  // the backside tackle blocks down; the end man on the line backside is left unblocked and read
  if (c.teB) line(c, c.teB, 'zone')
  line(c, c.BT, 'zone')
  stalk(c)
  const aim = gapX(c.f, 'A', c.ps) + c.ps * 1.0
  const keep = [v(c.QB.at.x - c.ps * 1.5, c.QB.at.y + 0.6), v(c.QB.at.x - c.ps * 4.5, -0.5), v(c.QB.at.x - c.ps * 6, 8)]
  return { ballPath: handoff(c, c.tail, runPath(c.tail.at, aim, c.ps), { fake: 'read' }, keep, { minT: 0.8 }), notes: 'Zone read: line zones playside, the backside end is unblocked. End crashes = QB keeps; end stays home = give.' }
}

const OZ: Gen = (c) => {
  if (!c.tail) return null
  for (const q of [c.BT, c.BG, c.C, c.PG, c.PT, c.teP, c.teB]) line(c, q, 'zone')
  if (c.up) blk(c.up, 'arc', [v(c.ps * 3.5, -2), v(c.ps * 6.5, 1.5)])
  stalk(c)
  const edge = (c.teP?.at.x ?? c.PT.at.x) + c.ps * 1.2
  const path = [v(c.tail.at.x + (edge - c.tail.at.x) * 0.4, c.tail.at.y + 1.2), v(edge, -1.2), v(edge + c.ps * 0.5, 3), v(edge + c.ps * 2, 12)]
  return { ballPath: handoff(c, c.tail, path), notes: 'Outside zone: everybody reach-steps playside. Aim: outside leg of the end man; bounce, bang or cut back on the first down lineman to block.' }
}

function gapScheme(c: Ctx, opts: { counter?: boolean; qb?: boolean; trap?: boolean }): ReturnType<Gen> {
  // trap hits quick: the dive back nearest the QB carries
  const dive = [...c.f.backs].map((b) => c.get(b.id)!).sort((a, b) => Math.abs(a.at.x) - Math.abs(b.at.x) || b.at.y - a.at.y)[0]
  const carrier = opts.qb ? c.QB : opts.trap ? dive : c.tail
  if (!carrier) return null
  // play side: down blocks. Back side: pullers.
  line(c, c.teP, 'down')
  line(c, c.PT, 'down')
  line(c, c.PG, 'down')
  line(c, c.C, 'down')
  const edgeX = (c.teP?.at.x ?? c.PT.at.x) // end man on the line (offense)
  // the hole is off the last down block: outside the tight end's hip if he blocks down, else the tackle's
  const wrapX = (c.teP?.at.x ?? c.PT.at.x) + c.ps * 0.9
  const kickX = edgeX + c.ps * 1.4
  const lead = opts.qb ? c.tail : opts.trap ? c.f.backs.map((b) => c.get(b.id)!).find((b) => b !== carrier) : c.up ?? (c.tail !== carrier ? c.tail : undefined)
  if (opts.trap) {
    // trap: the backside guard kicks out the first down lineman past the center
    line(c, c.PG, 'drive', { climb: true })
    line(c, c.PT, 'down', { climb: true })
    blk(c.BG, 'trap', [v(c.BG.at.x + c.ps * 0.6, c.BG.at.y - 0.8), v(c.PG.at.x - c.ps * 0.2, c.PG.at.y - 0.7), v(c.PG.at.x + c.ps * 0.6, 0.2)], { dir: c.dir })
    line(c, c.BT, 'cut')
    if (c.teB) line(c, c.teB, 'cut')
    const aim = c.PG.at.x - c.ps * 0.3
    stalk(c)
    if (lead && lead !== carrier) blk(lead, 'lead', [v(c.ps * 2, -1), v(c.ps * 3.5, 2)])
    return { ballPath: handoff(c, carrier, [v(carrier.at.x + (aim - carrier.at.x) * 0.5, carrier.at.y + 1.2), v(aim, -0.8), v(aim, 3), v(aim + c.ps * 0.5, 12)]), notes: 'Trap: influence the first lineman past the center, the backside guard traps him; center blocks back, playside guard and tackle climb.' }
  }
  if (opts.counter) {
    blk(c.BG, 'pull', pullPath(c, c.BG, kickX, 'kick'), { finish: 'kick', dir: c.dir })
    blk(c.BT, 'pull', pullPath(c, c.BT, wrapX, 'wrap'), { finish: 'wrap', dir: c.dir })
    if (c.teB) line(c, c.teB, 'cut')
    if (lead && lead !== carrier) blk(lead, 'pass', [v(lead.at.x - c.ps * 1.5, lead.at.y + 0.5)], { dir: c.dir })
  } else {
    blk(c.BG, 'pull', pullPath(c, c.BG, wrapX, lead && lead !== carrier ? 'wrap' : 'kick'), { finish: lead && lead !== carrier ? 'wrap' : 'kick', dir: c.dir })
    line(c, c.BT, 'pass') // hinge
    if (c.teB) line(c, c.teB, 'cut')
    if (lead && lead !== carrier) blk(lead, 'kick', [v(lead.at.x + (kickX - lead.at.x) * 0.6, -1.6), v(kickX - c.ps * 0.3, -0.3)], { dir: c.dir })
  }
  stalk(c)
  const s = carrier.at
  const path = opts.counter
    ? [v(s.x - c.ps * 0.8, s.y + 0.1), v(s.x + c.ps * 0.6, s.y + 0.9), v(wrapX, -1.0), v(wrapX + c.ps * 0.3, 3), v(wrapX + c.ps * 0.8, 12)]
    : [v(s.x + c.ps * 0.9, s.y + 0.5), v(wrapX - c.ps * 0.2, -1.4), v(wrapX, 3), v(wrapX + c.ps * 0.6, 12)]
  if (opts.qb) {
    c.QB.actions = [{ kind: 'run', path, style: 'curve', t0: 0.25 }]
    return { ballPath: snapOnly(), notes: 'QB power: down blocks, the back kicks out the end man, backside guard pulls and wraps for the backer. QB follows the puller.' }
  }
  // the back presses the hole behind the pullers: a beat of patience, then downhill
  const bp = handoff(c, carrier, path, {}, undefined, { t0: opts.counter ? 0.6 : 0.5, speed: 6.5 })
  return {
    ballPath: bp,
    notes: opts.counter
      ? 'Counter GT: down blocks play side; the backside guard pulls and kicks out the end man, the backside tackle pulls and wraps through for the backer.'
      : 'Power: down blocks play side, double the 3-technique if you have one; the back kicks out the end man; the backside guard pulls and wraps for the playside backer.',
  }
}
const POWER: Gen = (c) => gapScheme(c, {})
const COUNTER: Gen = (c) => (c.teB && !c.teP ? null : gapScheme(c, { counter: true }))
const TRAP: Gen = (c) => gapScheme(c, { trap: true })
const QB_POWER: Gen = (c) => (c.under || !c.tail ? null : gapScheme(c, { qb: true }))

const DUO: Gen = (c) => {
  if (!c.tail) return null
  line(c, c.PG, 'combo', { partner: c.PT.id, climb: true })
  line(c, c.PT, 'combo', { partner: c.PG.id })
  line(c, c.C, 'combo', { partner: c.BG.id, climb: true })
  line(c, c.BG, 'combo', { partner: c.C.id })
  line(c, c.BT, 'drive')
  line(c, c.teP, 'drive')
  line(c, c.teB, 'drive')
  if (c.up) blk(c.up, 'lead', [v(c.ps * 1.2, -1), v(c.ps * 1.6, 2.5)])
  stalk(c)
  const aim = gapX(c.f, 'A', c.ps) + c.ps * 0.6
  return { ballPath: handoff(c, c.tail, runPath(c.tail.at, aim, c.ps)), notes: 'Duo: two double teams on the down linemen, the backers are read by the back; climb off the double when the backer commits.' }
}

const TOSS: Gen = (c) => {
  if (!c.tail || !c.under) return null
  line(c, c.teP, 'reach')
  line(c, c.PT, 'reach')
  line(c, c.C, 'reach')
  line(c, c.BT, 'cut')
  if (c.teB) line(c, c.teB, 'cut')
  const edge = (c.teP?.at.x ?? c.PT.at.x) + c.ps * 2.5
  blk(c.PG, 'pull', [v(c.PG.at.x + c.ps * 0.8, c.PG.at.y - 1.0), v(edge, -1.0), v(edge + c.ps * 1.0, 2.5)], { finish: 'lead', dir: c.dir })
  line(c, c.BG, 'cut')
  if (c.up) blk(c.up, 'arc', [v(c.up.at.x + c.ps * 3, c.up.at.y + 1.5), v(edge + c.ps * 0.5, 1.5)])
  stalk(c)
  c.tail.actions = [{ kind: 'run', path: [v(c.tail.at.x + c.ps * 3, c.tail.at.y + 0.3), v(edge + c.ps * 1.5, -2.5), v(edge + c.ps * 3, 2), v(edge + c.ps * 3.5, 12)], style: 'curve' }]
  c.QB.actions = [{ kind: 'handoff', path: [v(c.QB.at.x + c.ps * 0.8, c.QB.at.y - 1)], target: c.tail.id }]
  return { ballPath: [{ from: 'C', to: 'QB', t: 0, kind: 'snap' }, { from: 'QB', to: c.tail.id, t: 0.45, kind: 'pitch' }], notes: 'Toss: reach play side, playside guard pulls and leads around the edge, fullback arcs to the force player.' }
}

const BUCK_SWEEP: Gen = (c) => {
  const carrier = c.get('HB') ?? c.tail
  if (!carrier || !c.under) return null
  line(c, c.teP, 'down')
  line(c, c.PT, 'down')
  line(c, c.C, 'down')
  const edgeX = (c.teP?.at.x ?? c.PT.at.x) + c.ps * 1.5
  blk(c.PG, 'pull', pullPath(c, c.PG, edgeX + c.ps * 0.8, 'kick'), { finish: 'kick', dir: c.dir })
  blk(c.BG, 'pull', pullPath(c, c.BG, edgeX, 'wrap'), { finish: 'wrap', dir: c.dir })
  line(c, c.BT, 'cut')
  const fb = c.get('FB')
  if (fb && fb !== carrier) blk(fb, 'drive', [v(c.ps * -1.5, -1.0)], { dir: c.dir }) // fills for the pulling guard
  const wb = c.get('WB')
  if (wb) blk(wb, 'down', [v(wb.at.x - c.ps * 1.2, 0.5)], { dir: c.dir })
  stalk(c)
  const s = carrier.at
  const path = [v(s.x + c.ps * 2, s.y + 0.4), v(edgeX - c.ps * 1.5, -2.4), v(edgeX + c.ps * 0.5, -0.5), v(edgeX + c.ps * 1.0, 3), v(edgeX + c.ps * 2, 12)]
  return { ballPath: handoff(c, carrier, path), notes: 'Buck sweep: both guards pull: playside guard kicks out the end man, backside guard wraps for the backer; wingback and tight end block down.' }
}

const JET: Gen = (c) => {
  // a receiver from the back side (or a slot) comes in jet motion and takes the ball at the snap
  const cands = c.wide.filter((q) => Math.sign(q.at.x) === -c.ps).sort((a, b) => Math.abs(a.at.x) - Math.abs(b.at.x))
  const jet = cands[0]
  if (!jet || !c.tail) return null
  for (const q of [c.BT, c.BG, c.C, c.PG, c.PT, c.teP, c.teB]) line(c, q, 'reach')
  const mx = c.QB.at.x - c.ps * 0.5
  // the exchange: right after the snap under center; from the gun / pistol the snap has to get to the QB first
  // (about 0.35 s from 5 yards), then he extends the ball. The motion is drawn to end where the jet man is at the
  // snap: that many yards (at 7.5 yd/s) short of the mesh.
  const tx = c.under ? 0.2 : Math.round((0.3 + Math.abs(c.QB.at.y) * 0.06) * 100) / 100
  const trackY = c.QB.at.y + (c.under ? -0.9 : 1.2)
  const mEnd = v(mx - c.ps * 7.5 * tx, trackY)
  const t = Math.abs(jet.at.x - mEnd.x) / 7.5
  jet.actions = [
    { kind: 'motion', path: [mEnd], t0: -Math.round(t * 100) / 100, speed: 7.5 },
    { kind: 'run', path: [v(c.ps * 5, trackY + 0.3), v((c.teP?.at.x ?? c.PT.at.x) + c.ps * 4, -0.5), v((c.teP?.at.x ?? c.PT.at.x) + c.ps * 6, 12)], style: 'curve' },
  ]
  blk(c.tail, 'arc', [v(c.tail.at.x + c.ps * 2.5, c.tail.at.y + 1), v((c.teP?.at.x ?? c.PT.at.x) + c.ps * 2.5, 1.5)])
  c.QB.actions = [{ kind: 'handoff', path: [v(c.QB.at.x - c.ps * 0.2, trackY + (c.under ? 0.65 : -0.65))], target: jet.id }]
  stalk(c, [jet])
  return { ballPath: [{ from: 'C', to: 'QB', t: 0, kind: 'snap' }, { from: 'QB', to: jet.id, t: tx, kind: 'handoff' }], notes: 'Jet sweep: full-speed motion, ball at the snap; the line reach-blocks and the back arcs to the force player.' }
}

const SPEED_OPTION: Gen = (c) => {
  if (!c.tail || c.under) return null
  for (const q of [c.BT, c.BG, c.C, c.PG, c.PT]) line(c, q, 'reach')
  if (c.teP) blk(c.teP, 'arc', [v(c.teP.at.x + c.ps * 2, 1), v(c.teP.at.x + c.ps * 4, 4)])
  stalk(c)
  const pitchKey = (c.teP?.at.x ?? c.PT.at.x) + c.ps * 1.5
  c.QB.actions = [{ kind: 'run', path: [v(c.QB.at.x + c.ps * 2.5, c.QB.at.y + 1.2), v(pitchKey - c.ps * 1.5, -1.6), v(pitchKey, 1), v(pitchKey + c.ps * 0.5, 10)], style: 'curve', fake: 'pitch' }]
  c.tail.actions = [{ kind: 'run', path: [v(c.tail.at.x + c.ps * 4, c.tail.at.y), v(pitchKey + c.ps * 4, -3.2), v(pitchKey + c.ps * 6.5, 1), v(pitchKey + c.ps * 7.5, 12)], style: 'curve' }]
  return { ballPath: snapOnly(), notes: 'Speed option: QB attacks the end man\'s outside shoulder. End takes the QB = pitch; end widens = QB turns up. Tight end arcs to the force player.' }
}

const WHAM: Gen = (c) => {
  if (!c.tail) return null
  const whammer = c.teB ?? c.get('U') ?? c.up
  if (!whammer) return null
  // the playside 3-technique / 1-technique is left unblocked at the line and whammed by the TE
  line(c, c.PG, 'drive', { climb: true })
  line(c, c.PT, 'reach')
  line(c, c.teP, 'reach')
  line(c, c.C, 'down', { climb: false })
  line(c, c.BG, 'down')
  line(c, c.BT, 'cut')
  blk(whammer, 'wham', [v(whammer.at.x + (c.PG.at.x - whammer.at.x) * 0.6, -1.4), v(c.PG.at.x + c.ps * 0.6, -0.4)], { dir: c.dir })
  stalk(c)
  const aim = c.PG.at.x + c.ps * 0.2
  return { ballPath: handoff(c, c.tail, runPath(c.tail.at, aim, c.ps)), notes: 'Wham: the playside guard climbs and leaves the 3-technique; the tight end comes across and whams that tackle. Back hits the B gap.' }
}

const ISO: Gen = (c) => {
  if (!c.tail || !c.up) return null
  for (const q of [c.BT, c.BG, c.C, c.PG, c.PT, c.teP, c.teB]) line(c, q, 'drive')
  const aim = gapX(c.f, 'B', c.ps)
  blk(c.up, 'lead', [v(aim, -1.2), v(aim, 3)], { dir: c.dir })
  stalk(c)
  return { ballPath: handoff(c, c.tail, runPath(c.tail.at, aim, c.ps)), notes: 'Iso: man (big-on-big) blocking up front, the fullback isolates the playside backer in the B gap.' }
}

// ---------------------------------------------------------------- pass helpers

const rt = (q: PlayPlayer, path: Vec[], style: 'sharp' | 'curve' = 'sharp') => { q.actions = [{ kind: 'route', path, style }] }
const ins = (q: PlayPlayer, cx = 0) => -Math.sign(q.at.x - cx || 1)
const R = {
  go: (q: PlayPlayer) => [v(q.at.x + Math.sign(q.at.x) * 0.5, 4), v(q.at.x + Math.sign(q.at.x) * 1, 28)],
  seam: (q: PlayPlayer) => [v(q.at.x, 6), v(Math.sign(q.at.x || 1) * Math.max(Math.abs(q.at.x) - 2, 7), 28)],
  slant: (q: PlayPlayer) => [v(q.at.x, 1.5), v(q.at.x + ins(q) * 6, 7)],
  hitch: (q: PlayPlayer) => [v(q.at.x, 5.5), v(q.at.x + ins(q) * 0.6, 4.6)],
  out: (q: PlayPlayer) => [v(q.at.x, 12), v(q.at.x - ins(q) * 7, 11.5)],
  corner: (q: PlayPlayer) => [v(q.at.x, 11), v(q.at.x - ins(q) * 7, 19)],
  post: (q: PlayPlayer) => [v(q.at.x, 11), v(q.at.x + ins(q) * 7, 21)],
  dig: (q: PlayPlayer) => [v(q.at.x, 14), v(q.at.x + ins(q) * 13, 14.5)],
  curl: (q: PlayPlayer) => [v(q.at.x, 12), v(q.at.x + ins(q) * 1.2, 10.5)],
  flat: (q: PlayPlayer) => [v(q.at.x - ins(q) * 2, Math.max(q.at.y + 1.5, 0.5)), v(q.at.x - ins(q) * 8, 2.5)],
  shallow: (q: PlayPlayer) => [v(q.at.x + ins(q) * 1.5, 2), v(q.at.x + ins(q) * 18, 2.5)],
  mesh: (q: PlayPlayer) => [v(q.at.x + ins(q) * 1.5, 4.5), v(q.at.x + ins(q) * 16, 6)],
  stick: (q: PlayPlayer) => [v(q.at.x, 6), v(q.at.x - ins(q) * 0.6, 5.5)],
  sit: (q: PlayPlayer) => [v(q.at.x, 8), v(q.at.x, 7.5)],
  cross: (q: PlayPlayer) => [v(q.at.x, 8), v(q.at.x + ins(q) * 20, 18)],
  swing: (q: PlayPlayer, s: number) => [v(q.at.x + s * 3, q.at.y + 0.5), v(q.at.x + s * 8, q.at.y + 3)],
  check: (q: PlayPlayer, s: number) => [v(q.at.x + s * 1, q.at.y + 1.5), v(q.at.x + s * 4, 3)],
}

/** Pass protection for the line (and backs who stay in): big-on-big with pickup rules in the sim. */
function protect(c: Ctx, backs: PlayPlayer[] = []) {
  for (const q of [c.BT, c.BG, c.C, c.PG, c.PT]) line(c, q, 'pass')
  for (const b of backs) blk(b, 'pass', [v(b.at.x + 0.3 * Math.sign(b.at.x || 1), b.at.y + 0.4)])
}
function drop(c: Ctx, steps: 1 | 3 | 5) {
  const depth = c.under ? { 1: 3, 3: 5, 5: 7 }[steps] : { 1: 6, 3: 6.5, 5: 7.5 }[steps]
  c.QB.actions = [{ kind: 'pass', path: [v(c.QB.at.x, -depth)] }]
  return depth
}
/** Throw time: drop + set (seconds after the snap). */
const throwT = (c: Ctx, steps: 1 | 3 | 5, hitch = 0) => Math.round(((c.under ? { 1: 0.8, 3: 1.25, 5: 1.75 }[steps] : { 1: 0.7, 3: 1.05, 5: 1.5 }[steps]) + hitch) * 100) / 100

const strongRec = (c: Ctx) => c.f.rec[c.f.strength].map((r) => c.get(r.id)!).filter((q) => !c.f.backs.some((b) => b.id === q.id))
const weakRec = (c: Ctx) => c.f.rec[-c.f.strength].map((r) => c.get(r.id)!).filter((q) => !c.f.backs.some((b) => b.id === q.id))

function passPlay(c: Ctx, target: PlayPlayer, steps: 1 | 3 | 5, hitch: number, notes: string, backsIn = true, prog: (PlayPlayer | undefined | null)[] = []) {
  drop(c, steps)
  if (c.tail && !c.tail.actions.length) {
    if (backsIn) blk(c.tail, 'pass', [v(c.tail.at.x, c.tail.at.y + 0.4)])
    else rt(c.tail, R.check(c.tail, -c.f.strength), 'curve')
  }
  if (c.up && !c.up.actions.length) blk(c.up, 'pass', [v(c.up.at.x, c.up.at.y + 0.4)])
  for (const q of c.pl) if (!q.actions.length && !OLS.includes(q.id) && q.id !== 'QB') rt(q, R.go(q))
  // the progression: primary first, then the rest in order (receivers only, no duplicates)
  const reads = [target, ...prog].filter((q, i, a): q is PlayPlayer => !!q && q.actions[0]?.kind === 'route' && a.findIndex((x) => x?.id === q.id) === i).map((q) => q.id)
  return { ballPath: [...snapOnly(), { from: 'QB', to: target.id, t: throwT(c, steps, hitch), kind: 'pass' as const, ...(reads.length > 1 ? { reads } : {}) }], notes, type: 'pass' as const }
}

// ---------------------------------------------------------------- pass concepts

const QUICK: Gen = (c) => {
  protect(c)
  const S = strongRec(c), W = weakRec(c)
  for (const side of [S, W]) side.forEach((q, i) => rt(q, i === 0 ? R.slant(q) : R.hitch(q)))
  const tgt = W[0] ?? S[0]
  return tgt ? passPlay(c, tgt, 3, -0.1, 'Quick game: slants outside, hitches inside. Throw the slant on rhythm off the third step.', true, [W[1], S[0], S[1]]) : null
}

const FOUR_VERTS: Gen = (c) => {
  const S = strongRec(c), W = weakRec(c)
  if (S.length + W.length < 4) return null
  protect(c)
  for (const side of [S, W]) side.forEach((q, i) => rt(q, i === 0 ? R.go(q) : R.seam(q), 'curve'))
  if (c.tail) rt(c.tail, R.check(c.tail, c.f.strength), 'curve')
  const seam = S[1] ?? W[1]
  return passPlay(c, seam, 5, 0.25, 'Four verticals: outside go routes, inside seams bend to the hashes. Read the middle safety: throw the seam away from that safety.', false, [W[1], S[0], W[0], c.tail])
}

const MESH: Gen = (c) => {
  const S = strongRec(c), W = weakRec(c)
  if (!S.length || !W.length) return null
  protect(c)
  const a = S[S.length - 1], b = W[W.length - 1]
  rt(a, R.mesh(a))
  rt(b, [v(b.at.x + ins(b) * 1.5, 5.5), v(b.at.x + ins(b) * 16, 7)])
  for (const q of [...S, ...W]) if (!q.actions.length) rt(q, Math.abs(q.at.x) > 15 ? R.corner(q) : R.sit(q))
  if (c.tail) rt(c.tail, R.swing(c.tail, c.f.strength), 'curve')
  return passPlay(c, a, 3, 0.55, 'Mesh: two shallow crossers rub at 5-6 yards, corner over the top, back swings. Throw the crosser running away from man coverage.', false, [b, c.tail])
}

const SMASH: Gen = (c) => {
  const S = strongRec(c), W = weakRec(c)
  if (S.length < 2) return null
  protect(c, c.tail ? [c.tail] : [])
  for (const side of [S, W]) {
    side.forEach((q, i) => rt(q, i === 0 ? R.hitch(q) : i === 1 ? R.corner(q) : R.sit(q)))
  }
  return passPlay(c, S[1], 5, 0.2, 'Smash: #1 hitch at 5, #2 corner at 10-12. High-low the corner: corner sinks = hitch, corner squats = corner route.', true, [S[0], W[0]])
}

const FLOOD: Gen = (c) => {
  const S = strongRec(c)
  if (S.length < 2) return null
  protect(c)
  rt(S[0], R.go(S[0]))
  rt(S[1], R.out(S[1]))
  const third = S[2] ?? c.tail
  if (third) rt(third, R.flat(third), 'curve')
  for (const q of weakRec(c)) rt(q, R.dig(q))
  return passPlay(c, S[1], 5, 0.4, 'Flood: three levels to one side: go clears, #2 runs the deep out, #3 the flat. Read high to low.', true, [third, S[0]])
}

const STICK: Gen = (c) => {
  const S = strongRec(c)
  if (S.length < 2) return null
  protect(c)
  rt(S[0], R.go(S[0]))
  const stickMan = S[S.length >= 3 ? 2 : 1]
  rt(stickMan, R.stick(stickMan))
  const flatMan = S.length >= 3 ? S[1] : c.tail
  if (flatMan) rt(flatMan, R.flat(flatMan), 'curve')
  for (const q of weakRec(c)) rt(q, R.slant(q))
  return passPlay(c, stickMan, 3, 0.05, 'Stick: #1 clears with a fade, the stick sits at 6 facing the QB, the flat stretches the curl/flat defender.', true, [flatMan, weakRec(c)[0]])
}

const CURL_FLAT: Gen = (c) => {
  const S = strongRec(c)
  if (!S.length) return null
  protect(c)
  rt(S[0], R.curl(S[0]))
  const flat = S[1] ?? c.tail
  if (flat) rt(flat, R.flat(flat), 'curve')
  for (const q of weakRec(c)) rt(q, R.curl(q))
  return passPlay(c, S[0], 5, 0.2, 'Curl / flat: curl at 12 back to 10, flat underneath. Read the curl/flat defender.', true, [flat, weakRec(c)[0]])
}

const DAGGER: Gen = (c) => {
  const S = strongRec(c)
  if (S.length < 2) return null
  protect(c, c.tail ? [c.tail] : [])
  rt(S[1], R.seam(S[1]), 'curve')
  rt(S[0], R.dig(S[0]))
  for (const q of weakRec(c)) rt(q, R.post(q))
  return passPlay(c, S[0], 5, 0.75, 'Dagger: the seam clears the safety, the dig comes in behind the backers at 14-15 yards.', true, [S[1], weakRec(c)[0]])
}

const Y_CROSS: Gen = (c) => {
  const y = c.get('Y')
  if (!y) return null
  protect(c, c.tail ? [c.tail] : [])
  rt(y, R.cross(y))
  for (const q of [...strongRec(c), ...weakRec(c)]) if (q !== y) rt(q, Math.sign(q.at.x) === Math.sign(y.at.x) ? R.post(q) : R.go(q))
  return passPlay(c, y, 5, 0.95, 'Y-cross: the Y runs a deep cross at 18 under the post; backside go clears the other half.', true, [...strongRec(c), ...weakRec(c)].filter((q) => q !== y))
}

const SHALLOW: Gen = (c) => {
  const S = strongRec(c), W = weakRec(c)
  if (!S.length || !W.length) return null
  protect(c)
  const sh = S[S.length - 1]
  rt(sh, R.shallow(sh))
  const dig = W[W.length - 1]
  rt(dig, [v(dig.at.x, 12), v(dig.at.x + ins(dig) * 12, 12.5)])
  for (const q of [...S, ...W]) if (!q.actions.length) rt(q, R.go(q))
  return passPlay(c, sh, 3, 0.45, 'Shallow cross: the shallow at 2 yards under, the dig at 12 behind the backers, go routes clear.', true, [dig, ...S, ...W])
}

const PA_BOOT: Gen = (c) => {
  if (!c.tail) return null
  // run action one way (zone), QB boots the other way
  for (const q of [c.BT, c.BG, c.C, c.PG, c.PT]) line(c, q, 'zone')
  const bootSide = -c.ps
  const drag = c.teP ?? c.get('Y') ?? c.wide[0]
  const aim = gapX(c.f, 'A', c.ps) + c.ps * 1.0
  c.tail.actions = [{ kind: 'run', path: runPath(c.tail.at, aim, c.ps).slice(0, 3), style: 'curve' }]
  const q = c.QB.at
  c.QB.actions = [
    { kind: 'handoff', path: [v(q.x + c.ps * 0.8, q.y - 0.7)], fake: c.tail.id },
    { kind: 'pass', path: [v(q.x + bootSide * 2.5, q.y - 2.2), v(q.x + bootSide * 7, q.y - 1)], style: 'curve' },
  ]
  // protect the boot side: the boot-side tackle reaches the end man (or the up back kicks him, below)
  if (!c.up) blk(c.BT, 'reach', [v(c.BT.at.x + bootSide * 1.4, c.BT.at.y + 0.6)], { dir: bootSide > 0 ? 'R' : 'L' })
  if (drag) rt(drag, [v(drag.at.x - c.ps * 1, 1.5), v(drag.at.x - c.ps * 12, 5), v(bootSide * 14, 7)], 'curve')
  for (const r of c.pl) {
    if (r.actions.length || OLS.includes(r.id) || r.id === 'QB') continue
    if (r === c.up) { blk(r, 'kick', [v(bootSide * 2, -2.5), v(bootSide * 5, -1.5)]); continue }
    rt(r, Math.sign(r.at.x) === bootSide ? R.corner(r) : R.post(r))
  }
  return { ballPath: [...snapOnly(), { from: 'QB', to: drag!.id, t: 2.3, kind: 'pass', reads: [drag!.id, ...c.pl.filter((r) => r.actions[0]?.kind === 'route' && Math.sign(r.at.x) === bootSide && r !== drag).map((r) => r.id)] }], notes: 'Play-action boot: zone run action one way, QB fakes and boots the other way; the drag comes across to the flat, corner over the top.', type: 'pass' }
}

const BUBBLE: Gen = (c) => {
  const S = strongRec(c)
  if (S.length < 2) return null
  for (const q of [c.BT, c.BG, c.C, c.PG, c.PT]) line(c, q, 'zone')
  if (c.tail) c.tail.actions = [{ kind: 'run', path: runPath(c.tail.at, -c.f.strength * 1.5, -c.f.strength).slice(0, 3), style: 'curve' }]
  const bub = S[S.length - 1]
  const st = bub.at, o = c.f.strength
  rt(bub, [v(st.x + o * 1.5, st.y - 1.5), v(st.x + o * 4, st.y - 1.2), v(st.x + o * 6, 6)], 'curve')
  for (const q of S) if (q !== bub) blk(q, 'drive', [v(q.at.x, 3)])
  for (const q of weakRec(c)) rt(q, R.go(q))
  c.QB.actions = [{ kind: 'pass', path: [v(c.QB.at.x, c.QB.at.y - 0.3)] }]
  return { ballPath: [...snapOnly(), { from: 'QB', to: bub.id, t: 0.55, kind: 'pass' }], notes: 'Bubble screen: the inside slot bubbles out, the outside receivers stalk the defenders over them. Line run-blocks (no linemen downfield before the catch).', type: 'screen' }
}

const RB_SCREEN: Gen = (c) => {
  if (!c.tail || c.under) return null
  const s = -c.f.strength
  for (const q of [c.BT, c.BG, c.C, c.PG, c.PT]) {
    const releases = Math.sign(q.at.x || s) === s || q === c.C
    q.actions = [{ kind: 'block', block: 'pass', path: footwork(c, q, 'pass') }]
    if (releases) q.actions.push({ kind: 'block', block: 'drive', t0: 1.3, path: [v(s * (6 + Math.abs(q.at.x)), 1.5)] })
  }
  rt(c.tail, [v(c.tail.at.x + s * 1.5, c.tail.at.y - 0.3), v(s * 6.5, -4.5), v(s * 7.5, -3.5)], 'curve')
  for (const q of [...strongRec(c), ...weakRec(c)]) rt(q, R.go(q))
  c.QB.actions = [{ kind: 'pass', path: [v(c.QB.at.x, c.QB.at.y - 2.5)] }]
  return { ballPath: [...snapOnly(), { from: 'QB', to: c.tail.id, t: 2.0, kind: 'pass' }], notes: 'Slow screen: the line sets, lets the rush through, then releases to the screen side to lead. Receivers clear out with go routes.', type: 'screen' }
}

// ---------------------------------------------------------------- catalog

interface Entry { formation: string; concept: string; gen: Gen; dir: Dir; type: 'run' | 'pass' }

const RUNS: Record<string, Gen> = {
  'Inside Zone': IZ, 'Zone Read': ZONE_READ, 'Outside Zone': OZ, Power: POWER, 'Counter GT': COUNTER, Trap: TRAP, Duo: DUO,
  Toss: TOSS, 'Buck Sweep': BUCK_SWEEP, 'Jet Sweep': JET, 'Speed Option': SPEED_OPTION, 'QB Power': QB_POWER, Wham: WHAM, Iso: ISO,
}
const PASSES: Record<string, Gen> = {
  Quick: QUICK, 'Four Verts': FOUR_VERTS, Mesh: MESH, Smash: SMASH, Flood: FLOOD, Stick: STICK, 'Curl-Flat': CURL_FLAT,
  Dagger: DAGGER, 'Y-Cross': Y_CROSS, Shallow: SHALLOW, 'PA Boot': PA_BOOT, 'Bubble Screen': BUBBLE, 'RB Screen': RB_SCREEN,
}

const run = (formation: string, concept: string, dir: Dir = 'R'): Entry => ({ formation, concept, gen: RUNS[concept], dir, type: 'run' })
const pass = (formation: string, concept: string, dir: Dir = 'R'): Entry => ({ formation, concept, gen: PASSES[concept], dir, type: 'pass' })

const ENTRIES: Entry[] = [
  run('i-right', 'Inside Zone'), run('gun-trips-rt', 'Inside Zone'), run('pistol-ace', 'Inside Zone'), run('gun-doubles', 'Inside Zone', 'L'), run('i-left', 'Inside Zone', 'L'),
  run('gun-trips-rt', 'Zone Read', 'L'), run('gun-yoff-rt', 'Zone Read'),
  run('i-right', 'Outside Zone'), run('pistol-wing-rt', 'Outside Zone'),
  run('i-right', 'Power'), run('strong-i-rt', 'Power'), run('gun-yoff-rt', 'Power'), run('double-wing', 'Power'), run('i-left', 'Power', 'L'),
  run('i-right', 'Counter GT'), run('pistol-ace', 'Counter GT'),
  run('i-right', 'Trap'), run('wing-t-rt', 'Trap'),
  run('ace-twins-rt', 'Duo'), run('pistol-ace', 'Duo', 'L'),
  run('i-right', 'Toss'), run('wing-t-rt', 'Buck Sweep'),
  run('gun-doubles', 'Jet Sweep'), run('pistol-wing-rt', 'Jet Sweep', 'L'),
  run('gun-trips-rt', 'Speed Option'), run('gun-trey-rt', 'Speed Option'),
  run('gun-trey-rt', 'QB Power'), run('gun-doubles', 'QB Power', 'L'),
  run('ace-twins-rt', 'Wham'), run('i-right', 'Iso'), run('strong-i-rt', 'Iso'),
  pass('gun-doubles', 'Quick'), pass('empty-trey', 'Quick'), pass('i-right', 'Quick'),
  pass('gun-trips-rt', 'Four Verts'), pass('gun-doubles', 'Four Verts'), pass('gun-trips-lt', 'Four Verts'),
  pass('gun-trips-rt', 'Mesh'), pass('gun-doubles', 'Mesh'),
  pass('gun-doubles', 'Smash'), pass('gun-trey-rt', 'Smash'),
  pass('gun-trips-rt', 'Flood'), pass('pistol-ace', 'Flood'),
  pass('gun-trips-rt', 'Stick'), pass('gun-bunch-rt', 'Stick'), pass('gun-trips-lt', 'Stick'),
  pass('gun-doubles', 'Curl-Flat'), pass('pistol-ace', 'Curl-Flat'),
  pass('gun-doubles', 'Dagger'), pass('gun-trips-rt', 'Y-Cross'),
  pass('empty-trey', 'Shallow'), pass('gun-doubles', 'Shallow'),
  pass('i-right', 'PA Boot'), pass('pistol-ace', 'PA Boot'),
  pass('gun-trips-rt', 'Bubble Screen'), pass('gun-doubles', 'RB Screen'),
]

export interface OffenseEntry { id: string; name: string; formation: string; concept: string; type: 'run' | 'pass'; dir: Dir }

/** Build one library play. Returns null if the concept does not fit the formation. */
export function buildOffense(formationId: string, concept: string, dir: Dir = 'R'): LibPlay | null {
  const fm = formationById(formationId)
  const gen = RUNS[concept] ?? PASSES[concept]
  if (!fm || !gen) return null
  const c = ctxFor(fm.players(), dir)
  const out = gen(c)
  if (!out) return null
  for (const q of c.pl) if (!q.actions.length && OLS.includes(q.id)) line(c, q, 'pass')
  const isRun = !!RUNS[concept]
  const side = isRun ? ` ${dir === 'R' ? 'Rt' : 'Lt'}` : ''
  return {
    name: `${fm.name} ${concept}${side}`, side: 'O', formation: fm.name, concept, type: out.type ?? (isRun ? 'run' : 'pass'),
    tags: [isRun ? 'run' : 'pass'], players: c.pl, ballPath: out.ballPath, notes: out.notes,
    libraryId: `off:${formationId}:${concept}:${dir}`,
  }
}

export const OFFENSE_CATALOG: OffenseEntry[] = ENTRIES.map((e) => ({
  id: `off:${e.formation}:${e.concept}:${e.dir}`, name: `${formationById(e.formation)!.name} ${e.concept}${e.type === 'run' ? ` ${e.dir === 'R' ? 'Rt' : 'Lt'}` : ''}`,
  formation: e.formation, concept: e.concept, type: e.type, dir: e.dir,
}))

export const RUN_CONCEPTS = Object.keys(RUNS)
export const PASS_CONCEPTS = Object.keys(PASSES)
export const FORMATION_IDS = LIB_FORMATIONS.map((f) => f.id)

export function offenseById(id: string): LibPlay | null {
  const [, formation, concept, dir] = id.split(':')
  return buildOffense(formation, concept, (dir as Dir) ?? 'R')
}
