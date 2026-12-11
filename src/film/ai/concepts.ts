import type { Action, Play, PlayPlayer, Vec } from '../../playbook/model'
import { applyPreset, BACK_PRESETS, LINE_PRESETS, presetById, QB_PRESETS, quickRole } from '../../playbook/quick'
import type { ReconstructedPlay } from './reconstruct'
import { simplify } from './reconstruct'
import { FAMILY_LABEL, readRoute, type RouteFamily, type RouteRead, type Sample } from './routes'

/**
 * From a reconstructed play (raw tracked paths) to what a coach would write on the card:
 * every receiver's route, the pass or run concept, and a clean, editable play built from the
 * play builder's one-tap presets (so it animates, mirrors and steps deeper/shorter like any play).
 *
 * Concept rules are the coaching definitions (smash = #1 hitch + #2 corner, power = one guard
 * pulls...). Receivers are numbered outside-in on each side of the ball, the way coaches count.
 */

export interface ConceptRead {
  /** coach's name, e.g. "Smash", "Power" */
  name: string
  kind: 'run' | 'pass' | 'screen'
  /** 0..1 */
  confidence: number
  /** one line on why, in coach words */
  why: string
  /** run direction or the side the pass concept is run to (offense's view) */
  dir?: 'L' | 'R'
}

export interface RouteOn { id: string; at: Vec; read: RouteRead; back: boolean }

const side = (x: number): 'L' | 'R' => (x < 0 ? 'L' : 'R')
const minConf = (xs: RouteOn[]) => Math.min(...xs.map((x) => x.read.confidence))
const label = (dir?: 'L' | 'R') => (dir ? (dir === 'R' ? ' Rt' : ' Lt') : '')

/** Receivers on one side, numbered from the outside in (#1 is the widest). */
function bySide(routes: RouteOn[]) {
  const out: Record<'L' | 'R', RouteOn[]> = { L: [], R: [] }
  for (const r of routes) if (!r.back) out[side(r.at.x)].push(r)
  for (const s of ['L', 'R'] as const) out[s].sort((a, b) => Math.abs(b.at.x) - Math.abs(a.at.x))
  // backs count on the side they release to
  for (const r of routes) if (r.back) out[r.read.id.endsWith('-l') ? 'L' : r.read.id.endsWith('-r') ? 'R' : side(r.at.x)].push(r)
  return out
}

const fam = (r: RouteOn | undefined, ...f: RouteFamily[]) => !!r && f.includes(r.read.family)

/** Name the pass concept from the routes. */
export function readPassConcept(routes: RouteOn[]): ConceptRead {
  const reads = routes.filter((r) => r.read.confidence > 0)
  if (!reads.length) return { name: 'Pass', kind: 'pass', confidence: 0.2, why: 'no routes could be read' }
  const S = bySide(reads)
  const all = [...S.L, ...S.R]
  const count = (f: RouteFamily) => all.filter((r) => r.read.family === f)

  const screen = all.find((r) => r.read.family === 'screen' && r.read.confidence >= 0.3)
  if (screen) return { name: 'Bubble Screen', kind: 'screen', confidence: screen.read.confidence, why: `${screen.id} bubbles back behind the line`, dir: side(screen.at.x) }

  const verts = count('vertical')
  const drags = count('drag')
  const ins = count('in')
  if (verts.length >= 4 || (verts.length === 3 && !drags.length && !ins.length)) return { name: 'Four Verts', kind: 'pass', confidence: minConf(verts.slice(0, 3)), why: `${verts.length} receivers go vertical` }

  const shallow = all.filter((r) => fam(r, 'drag') || (fam(r, 'in') && (r.read.depth ?? 10) <= 6.5))
  if (shallow.length >= 2 && new Set(shallow.map((d) => side(d.at.x))).size === 2) return { name: 'Mesh', kind: 'pass', confidence: minConf(shallow), why: 'two shallow crossers from opposite sides' }

  for (const s of ['R', 'L'] as const) {
    const [n1, n2] = S[s]
    if (fam(n1, 'hitch', 'curl') && fam(n2, 'corner')) return { name: 'Smash', kind: 'pass', confidence: minConf([n1, n2]), why: `#1 ${FAMILY_LABEL[n1.read.family].toLowerCase()}, #2 corner`, dir: s }
  }
  for (const s of ['R', 'L'] as const) {
    const xs = S[s]
    const deep = xs.find((r) => fam(r, 'vertical', 'post'))
    const mid = xs.find((r) => fam(r, 'out', 'corner') && r !== deep)
    const low = xs.find((r) => fam(r, 'flat', 'swing') && r !== deep && r !== mid)
    if (deep && mid && low) return { name: 'Flood', kind: 'pass', confidence: minConf([deep, mid, low]), why: 'three levels to one side: deep, out, flat', dir: s }
  }
  for (const s of ['R', 'L'] as const) {
    const xs = S[s]
    const stick = xs.find((r) => fam(r, 'hitch') && (r.read.depth ?? 6) <= 8 && Math.abs(r.at.x) < 16)
    const flat = xs.find((r) => fam(r, 'flat', 'swing') && r !== stick)
    if (stick && flat) return { name: 'Stick', kind: 'pass', confidence: minConf([stick, flat]), why: 'inside receiver sits at 5-6, flat outside him', dir: s }
  }
  for (const s of ['R', 'L'] as const) {
    const xs = S[s]
    const curl = xs.find((r) => fam(r, 'curl'))
    const flat = xs.find((r) => fam(r, 'flat', 'swing') && r !== curl)
    if (curl && flat) return { name: 'Curl-Flat', kind: 'pass', confidence: minConf([curl, flat]), why: 'curl over the flat', dir: s }
  }
  if (drags.length && ins.some((r) => (r.read.depth ?? 0) >= 9)) return { name: 'Shallow', kind: 'pass', confidence: minConf([drags[0], ins.find((r) => (r.read.depth ?? 0) >= 9)!]), why: 'shallow cross under a dig' }
  for (const s of ['R', 'L'] as const) {
    const xs = S[s]
    const seam = xs.find((r) => fam(r, 'vertical'))
    const dig = xs.find((r) => fam(r, 'in') && (r.read.depth ?? 0) >= 11)
    if (seam && dig) return { name: 'Dagger', kind: 'pass', confidence: minConf([seam, dig]), why: 'seam clears, dig behind it', dir: s }
  }
  const cross = count('cross')
  if (cross.length) return { name: 'Y-Cross', kind: 'pass', confidence: cross[0].read.confidence, why: `${cross[0].id} runs the deep cross`, dir: side(-cross[0].at.x) }
  const quick = all.filter((r) => fam(r, 'slant', 'hitch'))
  if (quick.length >= Math.max(2, all.length - 1)) return { name: 'Quick', kind: 'pass', confidence: minConf(quick), why: 'slants and hitches, ball out on rhythm' }
  const names = [...new Set(all.filter((r) => !r.back).map((r) => FAMILY_LABEL[r.read.family]))].slice(0, 3).join(' / ')
  return { name: 'Dropback', kind: 'pass', confidence: 0.3, why: names ? `routes: ${names}` : 'routes unclear' }
}

const OL = ['LT', 'LG', 'C', 'RG', 'RT']

/**
 * Movement of a path over its first `secs` seconds, smoothed so tracking jitter can't fake a pull:
 * positions are averaged over 3 samples and the end spot over the last 0.5 s.
 */
function early(path: Sample[] | undefined, at: Vec, secs: number) {
  const raw = (path ?? []).filter((s) => s.dt > 0 && s.dt <= secs)
  if (!raw.length) return { dx: 0, dy: 0, minY: at.y, maxDx: 0 }
  const pts = raw.map((s, i) => {
    const a = raw[Math.max(0, i - 1)].p, b = raw[Math.min(raw.length - 1, i + 1)].p
    return { dt: s.dt, p: { x: (a.x + s.p.x + b.x) / 3, y: (a.y + s.p.y + b.y) / 3 } }
  })
  const tail = pts.filter((s) => s.dt >= secs - 0.5)
  const end = (tail.length ? tail : pts.slice(-1)).reduce((m, s) => ({ x: m.x + s.p.x / (tail.length || 1), y: m.y + s.p.y / (tail.length || 1) }), { x: 0, y: 0 })
  let minY = at.y, maxDx = 0
  for (const s of pts) {
    minY = Math.min(minY, s.p.y)
    if (Math.abs(s.p.x - at.x) > Math.abs(maxDx)) maxDx = s.p.x - at.x
  }
  return { dx: end.x - at.x, dy: end.y - at.y, minY, maxDx }
}

/** A puller runs 2.5+ yd along the line, behind it, in the first 1.5 s. */
const pulls = (e: ReturnType<typeof early>) => Math.abs(e.maxDx) >= 2.5 && Math.abs(e.dx) >= 2 && e.minY <= 0.4 && e.dy < 1.8

/** Name the run concept from the line's footwork and the ball carrier's path. */
export function readRunConcept(players: PlayPlayer[], paths: Map<string, Sample[]>, carrierId: string | null): ConceptRead {
  const get = (id: string) => players.find((p) => p.id === id)
  const carrier = carrierId ? get(carrierId) : undefined
  const cp = carrier ? paths.get(carrier.id) ?? [] : []
  // Where the carrier crosses the line (or his last spot behind it).
  const cross = cp.find((s) => s.p.y >= 0)?.p ?? cp[cp.length - 1]?.p
  const dir: 'L' | 'R' | undefined = cross && carrier ? side(cross.x - (carrier.at.x === cross.x ? 0 : 0)) : undefined
  // A puller moves 2.5+ yd along the line while staying behind it in the first 1.5 s.
  const pullers: { id: string; dx: number }[] = []
  let lateral = 0, n = 0
  for (const id of OL) {
    const pl = get(id)
    if (!pl) continue
    const e = early(paths.get(id), pl.at, 1.5)
    n++
    lateral += e.dx
    if (pulls(e)) pullers.push({ id, dx: e.maxDx })
  }
  lateral /= Math.max(1, n)
  const carrierStart = carrier?.at
  const isQB = carrier?.pos === 'QB'
  const conf = (base: number) => Math.round(Math.min(0.95, base) * 100) / 100
  if (!carrier || !cross) return { name: 'Run', kind: 'run', confidence: 0.25, why: 'ball carrier not found' }
  const guards = pullers.filter((p) => p.id.endsWith('G'))
  const tackles = pullers.filter((p) => p.id.endsWith('T'))
  // jet: the carrier is already running across the formation at the snap (motion), or started wide
  const first = cp.filter((s) => s.dt <= 0.5)
  const motionSpeed = first.length >= 2 ? Math.abs(first[first.length - 1].p.x - first[0].p.x) / Math.max(0.1, first[first.length - 1].dt - first[0].dt) : 0
  if (carrierStart && !isQB && ((Math.abs(carrierStart.x) > 6 && carrierStart.y > -3) || (motionSpeed >= 5 && Math.abs(carrierStart.x) > 3.5))) return { name: 'Jet Sweep', kind: 'run', confidence: conf(0.7), why: `${carrier.id} takes it from a wide alignment`, dir }
  if (guards.length >= 2) return { name: 'Buck Sweep', kind: 'run', confidence: conf(0.7), why: 'both guards pull', dir }
  if (guards.length && tackles.length) return { name: 'Counter GT', kind: 'run', confidence: conf(0.75), why: `${guards[0].id} and ${tackles[0].id} pull`, dir }
  if (guards.length === 1) {
    if (Math.abs(cross.x) >= 11) return { name: 'Toss', kind: 'run', confidence: conf(0.5), why: `${guards[0].id} pulls and leads a play that bounces outside`, dir }
    if (Math.abs(guards[0].dx) < 5 && Math.abs(cross.x) < 4) return { name: 'Trap', kind: 'run', confidence: conf(0.55), why: `${guards[0].id} pulls short and kicks the first lineman past the center`, dir }
    return { name: isQB ? 'QB Power' : 'Power', kind: 'run', confidence: conf(0.75), why: `${guards[0].id} pulls to kick out / lead`, dir }
  }
  if (tackles.length) return { name: 'Counter', kind: 'run', confidence: conf(0.5), why: `${tackles[0].id} pulls`, dir }
  if (isQB) return { name: 'QB Run', kind: 'run', confidence: conf(0.5), why: 'the QB keeps it', dir }
  const zoneStep = Math.abs(lateral) >= 0.4 && Math.sign(lateral) === Math.sign(cross.x)
  if (Math.abs(cross.x) >= 9 && !zoneStep) return { name: 'Toss', kind: 'run', confidence: conf(0.5), why: 'the ball gets outside fast with no zone steps', dir }
  if (Math.abs(cross.x) >= 5 && zoneStep) return { name: 'Outside Zone', kind: 'run', confidence: conf(0.6), why: 'the line zone-steps together and the back presses the edge', dir }
  return { name: 'Inside Zone', kind: 'run', confidence: conf(0.5), why: 'line fires off, no pullers, ball between the tackles', dir }
}

export interface RebuiltPlay {
  play: Play
  concept: ConceptRead
  routes: Map<string, RouteRead>
  /** fraction of offensive players whose assignment came from a confident read (0..1) */
  coverage: number
}

/** Below this, a route keeps its traced path instead of being replaced by a clean preset. */
export const ROUTE_MIN = 0.35

/**
 * Turn a reconstructed play into a clean, editable one. Offense only; the defenders stay as traced.
 */
export function rebuildPlay(rec: ReconstructedPlay): RebuiltPlay {
  const type = rec.runPass.type
  let play: Play = structuredClone(rec.offense)
  const off = play.players.filter((p) => p.team === 'O')
  const routes = new Map<string, RouteRead>()
  const carrier = rec.carrier
  let confident = 0

  const setAction = (id: string, a: Action) => {
    play = { ...play, players: play.players.map((p) => (p.id === id ? { ...p, actions: [a] } : p)) }
  }
  const tidy = (pts: Sample[]) => simplify(pts.filter((s) => s.dt > 0 && s.dt <= 3.5).map((s) => s.p), 0.9).slice(1).map((v) => ({ x: Math.round(v.x * 2) / 2, y: Math.round(v.y * 2) / 2 }))

  const reads: RouteOn[] = []
  for (const pl of off) {
    const role = quickRole(pl)
    const path = rec.paths.get(pl.id) ?? []
    if (role === 'line') {
      const e = early(path, pl.at, 1.5)
      let id = 'drive'
      if (type === 'pass') id = 'pass'
      else if (pulls(e)) id = e.maxDx > 0 ? 'pull-r' : 'pull-l'
      else if (e.dx >= 0.8) id = e.dy < 0.8 ? 'reach-r' : 'down-r'
      else if (e.dx <= -0.8) id = e.dy < 0.8 ? 'reach-l' : 'down-l'
      play = applyPreset(play, pl.id, LINE_PRESETS.find((p) => p.id === id)!)
      confident++
      continue
    }
    if (role === 'qb') {
      if (type === 'pass') {
        const deepest = Math.min(pl.at.y, ...path.filter((s) => s.dt <= 2).map((s) => s.p.y))
        const drop = pl.at.y - deepest
        const id = drop < 1.2 ? 'quick' : drop < 3 ? 'drop3' : 'drop5'
        play = applyPreset(play, pl.id, QB_PRESETS.find((p) => p.id === id)!)
        confident++
      }
      continue // on a run the QB keeps his traced handoff action
    }
    if (type === 'run') {
      if (pl.id === carrier) {
        const pts = tidy(path)
        if (pts.length) setAction(pl.id, { kind: 'run', path: pts, style: 'curve' })
        confident++
      } else if (role === 'back') {
        const pts = tidy(path)
        if (pts.length) setAction(pl.id, { kind: 'block', block: 'lead', path: pts })
      } else {
        const pts = tidy(path)
        setAction(pl.id, { kind: 'block', path: pts.length ? [pts[0]] : [{ x: pl.at.x, y: pl.at.y + 1.5 }] })
        confident++
      }
      continue
    }
    // pass: read the route
    const back = role === 'back'
    const r = readRoute(pl.at, path, back)
    if (!r) {
      if (back) {
        play = applyPreset(play, pl.id, BACK_PRESETS.find((p) => p.id === 'pro')!)
        confident++
      }
      continue
    }
    routes.set(pl.id, r)
    reads.push({ id: pl.id, at: pl.at, read: r, back })
    const preset = r.id === 'cross' ? null : presetById(back ? 'back' : 'receiver', r.id) ?? presetById('receiver', r.id)
    if (r.confidence >= ROUTE_MIN && preset) {
      play = applyPreset(play, pl.id, preset, r.depth ?? preset.depth)
      confident++
    } else if (r.confidence >= ROUTE_MIN && r.id === 'cross') {
      const i = pl.at.x > 0.25 ? -1 : 1
      const d = r.depth ?? 8
      setAction(pl.id, { kind: 'route', path: [{ x: pl.at.x, y: d }, { x: pl.at.x + i * 20, y: d + 10 }] })
      confident++
    } else {
      const pts = tidy(path)
      if (pts.length) setAction(pl.id, { kind: 'route', path: pts })
    }
  }

  let concept = type === 'run' ? readRunConcept(off, rec.paths, carrier) : readPassConcept(reads)
  // Bubble / now screens look like runs up front (the line run-blocks), so check the receivers too.
  if (type === 'run') for (const pl of off) {
    if (quickRole(pl) !== 'receiver' || Math.abs(pl.at.x) < 6) continue
    const r = readRoute(pl.at, rec.paths.get(pl.id) ?? [], false)
    if (r?.family === 'screen' && r.confidence >= 0.65) {
      concept = { name: 'Bubble Screen', kind: 'screen', confidence: r.confidence, why: `${pl.id} bubbles back behind the line while the line run-blocks`, dir: side(pl.at.x) }
      routes.set(pl.id, r)
      break
    }
  }
  // Bootleg: the QB rolls 4+ yards to one side before he throws.
  const qb = off.find((p) => p.pos === 'QB')
  if (type === 'pass' && qb) {
    const e = early(rec.paths.get(qb.id), qb.at, 2.2)
    if (Math.abs(e.dx) >= 4) concept = { name: 'PA Boot', kind: 'pass', confidence: Math.max(0.5, concept.confidence), why: `QB rolls ${e.dx > 0 ? 'right' : 'left'} (${concept.name.toLowerCase()} routes)`, dir: e.dx > 0 ? 'R' : 'L' }
  }
  // the pass goes to the most confident route of the concept's side (a guess; the film can't see the ball yet)
  if (type === 'pass' && reads.length) {
    const target = [...reads].filter((r) => !concept.dir || side(r.at.x) === concept.dir).sort((a, b) => b.read.confidence - a.read.confidence)[0] ?? reads[0]
    const snap = play.ballPath?.filter((b) => b.kind === 'snap') ?? []
    play = { ...play, ballPath: [...snap, { from: 'QB', to: target.id, t: 1.5, kind: 'pass' }] }
  }
  // Fewer (or more) than 11 tracked offensive players means someone's assignment is unknown: trust the call less.
  const missing = Math.abs(11 - off.length)
  if (missing) concept = { ...concept, confidence: Math.round(concept.confidence * Math.max(0.4, 1 - 0.2 * missing) * 100) / 100 }
  const name = `${play.formation} ${concept.name}${concept.kind === 'run' ? label(concept.dir) : ''}`
  // Defenders are left out: their traced paths are noise for a playbook card, and the 3D sim lines up any
  // defense the coach picks against the play anyway.
  play = { ...play, name, concept: concept.name, type: concept.kind === 'screen' ? 'screen' : type, players: play.players.filter((p) => p.team === 'O'), vs: undefined }
  return { play, concept, routes, coverage: confident / Math.max(1, off.length) }
}
