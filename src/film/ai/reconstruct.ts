import { DEFENSE_FRONTS, OFFENSE_FORMATIONS } from '../../playbook/formations'
import { LIB_FORMATIONS } from '../../playbook/library/formations'
import type { Action, Play, PlayPlayer, Vec } from '../../playbook/model'
import { hungarian } from './hungarian'
import { toPlayCoords } from './homography'
import type { FieldPoint, TeamLabel } from './types'

/**
 * Turn tracked, field-mapped players into a Play (model.ts), and score the
 * snap alignment against known formations/plays.
 */

export interface FieldTrack {
  id: number
  team: TeamLabel
  /** Field positions over time (seconds, same clock as snapTime). */
  pts: { t: number; p: FieldPoint }[]
}

/** Linear interpolation of a track at time t. Null if t is outside the track by more than `slack` seconds. */
export function positionAt(tr: FieldTrack, t: number, slack = 0.5): FieldPoint | null {
  const p = tr.pts
  if (!p.length) return null
  if (t <= p[0].t) return p[0].t - t <= slack ? p[0].p : null
  const last = p[p.length - 1]
  if (t >= last.t) return t - last.t <= slack ? last.p : null
  for (let i = 1; i < p.length; i++) {
    if (p[i].t >= t) {
      const a = p[i - 1]
      const b = p[i]
      const u = (t - a.t) / Math.max(b.t - a.t, 1e-9)
      return { x: a.p.x + u * (b.p.x - a.p.x), y: a.p.y + u * (b.p.y - a.p.y) }
    }
  }
  return null
}

/** Ramer-Douglas-Peucker polyline simplification. */
export function simplify(pts: Vec[], eps: number): Vec[] {
  if (pts.length < 3) return pts.slice()
  const a = pts[0]
  const b = pts[pts.length - 1]
  const dx = b.x - a.x
  const dy = b.y - a.y
  const len = Math.hypot(dx, dy)
  let idx = -1
  let dmax = 0
  for (let i = 1; i < pts.length - 1; i++) {
    const p = pts[i]
    const d = len < 1e-9 ? Math.hypot(p.x - a.x, p.y - a.y) : Math.abs(dy * p.x - dx * p.y + b.x * a.y - b.y * a.x) / len
    if (d > dmax) {
      dmax = d
      idx = i
    }
  }
  if (dmax <= eps) return [a, b]
  return [...simplify(pts.slice(0, idx + 1), eps).slice(0, -1), ...simplify(pts.slice(idx), eps)]
}

const pct = (xs: number[], p: number) => {
  const a = [...xs].sort((m, n) => m - n)
  return a.length ? a[Math.min(a.length - 1, Math.max(0, Math.round((a.length - 1) * p)))] : 0
}

// ---------------------------------------------------------------- formation matching

export interface FormationTemplate {
  name: string
  side: 'O' | 'D'
  players: Pick<PlayPlayer, 'id' | 'pos' | 'at'>[]
  /** Optional play id if the template came from the playbook. */
  playId?: string
}

export interface FormationMatch {
  name: string
  playId?: string
  mirrored: boolean
  /** absolute fit 0..1 (1 = every player within inches of the template) */
  fit: number
  /** fit share among all candidates (0..1); use as "confidence" in the UI */
  confidence: number
  /** mean weighted distance in yards over matched players */
  meanDist: number
  /** detected index -> template player (id/pos) */
  assignment: ({ id: string; pos: string } | null)[]
}

/** Lateral error matters less for wide players (split widths vary by hash/field). */
function cost(a: Vec, b: Vec): number {
  const wx = Math.abs(b.x) > 8 ? 0.4 : 1
  return Math.hypot((a.x - b.x) * wx, a.y - b.y)
}

export function mirrorName(name: string): string {
  const swap: Record<string, string> = { Rt: 'Lt', Lt: 'Rt', Right: 'Left', Left: 'Right', R: 'L', L: 'R' }
  let changed = false
  const out = name.replace(/\b(Rt|Lt|Right|Left|R|L)\b/g, (m) => {
    changed = true
    return swap[m]
  })
  return changed ? out : `${name} (flipped)`
}

/**
 * Score `players` (model.ts coords of ONE side at the snap) against templates.
 * Templates are tried as-is and mirrored. Missing/extra players cost `missPenalty` yd each.
 */
export function matchFormation(
  players: Vec[],
  templates: FormationTemplate[],
  opts: { sigma?: number; missPenalty?: number; mirror?: boolean; shiftX?: number; shiftY?: number } = {},
): FormationMatch[] {
  const sigma = opts.sigma ?? 2.5
  const miss = opts.missPenalty ?? 4
  // The inferred ball spot / LOS can be off by a couple of yards, so each
  // template is also tried with small rigid shifts and the best one is kept.
  const sx = opts.shiftX ?? 3
  const sy = opts.shiftY ?? 1
  const shifts: Vec[] = []
  for (let dx = -sx; dx <= sx + 1e-9; dx += 0.5) for (let dy = -sy; dy <= sy + 1e-9; dy += 0.5) shifts.push({ x: dx, y: dy })
  const out: Omit<FormationMatch, 'confidence'>[] = []
  for (const t of templates) {
    for (const mirrored of opts.mirror === false ? [false] : [false, true]) {
      let bestM: Omit<FormationMatch, 'confidence'> | null = null
      for (const sh of shifts) {
        const tp = t.players.map((p) => ({ ...p, at: { x: (mirrored ? -p.at.x : p.at.x) + sh.x, y: p.at.y + sh.y } }))
        const C = players.map((p) => tp.map((q) => cost(p, q.at)))
        const asg = hungarian(C)
        let sum = 0
        let matched = 0
        asg.forEach((j, i) => {
          if (j >= 0) {
            sum += C[i][j]
            matched++
          }
        })
        const missing = Math.abs(players.length - tp.length)
        // Small penalty for shifting, so an exact fit at zero shift wins ties.
        const meanDist = (sum + missing * miss) / Math.max(1, matched + missing) + 0.05 * Math.hypot(sh.x, sh.y)
        if (bestM && bestM.meanDist <= meanDist) continue
        bestM = {
          name: mirrored ? mirrorName(t.name) : t.name,
          playId: t.playId,
          mirrored,
          fit: Math.exp(-((meanDist / sigma) ** 2)),
          meanDist,
          assignment: asg.map((j) => (j >= 0 ? { id: tp[j].id, pos: tp[j].pos } : null)),
        }
      }
      if (bestM) out.push(bestM)
    }
  }
  // Keep the best entry per name (playbook plays often share a formation).
  const best = new Map<string, Omit<FormationMatch, 'confidence'>>()
  for (const m of out) {
    const k = m.name
    if (!best.has(k) || best.get(k)!.fit < m.fit) best.set(k, m)
  }
  const list = [...best.values()].sort((a, b) => b.fit - a.fit)
  const total = list.reduce((s, m) => s + m.fit, 0) || 1
  return list.map((m) => ({ ...m, confidence: Math.round((m.fit / total) * 1000) / 1000 }))
}

/** Templates from the built-in formations plus every play in the playbook. */
export function templatesFrom(plays: Pick<Play, 'id' | 'formation' | 'side' | 'players'>[] = [], side: 'O' | 'D' = 'O'): FormationTemplate[] {
  const base = side === 'O' ? OFFENSE_FORMATIONS : DEFENSE_FRONTS
  const t: FormationTemplate[] = Object.entries(base).map(([name, f]) => ({ name, side, players: f() }))
  // The formation library adds the sets the starter list lacks (Trey, Bunch, Y-Off, Strong I, Ace Twins...).
  // Left-handed copies are skipped: every template is also tried mirrored.
  if (side === 'O') for (const f of LIB_FORMATIONS) {
    if (/ Lt$|Left$/.test(f.name) || t.some((x) => x.name === f.name)) continue
    t.push({ name: f.name.replace(/ \(.*\)$/, ''), side, players: f.players() })
  }
  for (const p of plays) {
    if (p.side !== side) continue
    const team = p.players.filter((pl) => pl.team === side)
    if (team.length) t.push({ name: p.formation || 'Playbook', side, players: team, playId: p.id })
  }
  return t
}

// ---------------------------------------------------------------- run / pass

export interface RunPassGuess {
  type: 'run' | 'pass'
  pPass: number
  confidence: number
  features: { olDy: number; deepest: number }
}

/**
 * Heuristic from what an OL coach watches first:
 *  - pass: linemen step BACK (pass pro), receivers get deep (8+ yd) by ~2.5 s.
 *  - run: linemen fire FORWARD, receivers stalk-block short.
 * `ol` / `skill` are play-coord paths keyed by time offset from the snap.
 */
export function guessRunPass(ol: { dt: number; p: Vec }[][], skill: { dt: number; p: Vec }[][]): RunPassGuess {
  const at = (path: { dt: number; p: Vec }[], dt: number) => {
    let best = path[0]
    for (const s of path) if (Math.abs(s.dt - dt) < Math.abs(best.dt - dt)) best = s
    return best?.p
  }
  const dys = ol.filter((p) => p.length > 1).map((p) => at(p, 1.5)!.y - p[0].p.y)
  const olDy = dys.length ? dys.reduce((a, b) => a + b, 0) / dys.length : 0
  const deep = skill.filter((p) => p.length > 1).map((p) => at(p, 2.5)!.y)
  const deepest = deep.length ? pct(deep, 0.85) : 0
  const z = -1.6 * olDy + 0.3 * (deepest - 7)
  const pPass = 1 / (1 + Math.exp(-z))
  return { type: pPass >= 0.5 ? 'pass' : 'run', pPass: round3(pPass), confidence: round3(Math.abs(pPass - 0.5) * 2), features: { olDy: round3(olDy), deepest: round3(deepest) } }
}

// ---------------------------------------------------------------- reconstruction

export interface ReconstructOptions {
  snapTime: number
  /** end of the play (seconds); defaults to snap + 5 s */
  endTime?: number
  /** ball spot in field coords; inferred from the offensive line if omitted */
  ball?: FieldPoint
  offenseTeam?: 'A' | 'B'
  /** +1 if the offense attacks increasing field y */
  attack?: 1 | -1
  /** playbook plays to match against (built-in formations are always included) */
  playbook?: Pick<Play, 'id' | 'formation' | 'side' | 'players'>[]
  /** RDP tolerance for route paths, yards */
  pathTolerance?: number
  now?: number
}

export interface ReconstructedPlay {
  offense: Play
  defense: Play
  ball: FieldPoint
  los: number
  attack: 1 | -1
  offenseTeam: 'A' | 'B'
  formations: FormationMatch[]
  fronts: FormationMatch[]
  runPass: RunPassGuess
  /** track id -> play player id */
  trackToPlayer: Map<number, string>
  /** play player id of the ball carrier on a run (may be the QB), else null */
  carrier: string | null
  /** post-snap paths in play coords by play player id (dt = seconds after the snap), for route reading */
  paths: Map<string, { dt: number; p: Vec }[]>
  warnings: string[]
}

const OL_IDS = new Set(['LT', 'LG', 'C', 'RG', 'RT'])

/**
 * Nobody joins a play after the snap. So any track that starts after the snap (a player the tracker
 * lost and found again under a new id) must continue one of the players who were there at the snap:
 * give it to the teammate whose track ended last before it, best by constant-velocity extrapolation,
 * within what a player can run. Returns new tracks; the input is not changed.
 */
export function attachOrphans(atSnap: FieldTrack[], all: FieldTrack[], snap: number, maxSpeed = 10.5): FieldTrack[] {
  const chains = atSnap.map((t) => ({ ...t, pts: t.pts.slice() }))
  const used = new Set(atSnap.map((t) => t.id))
  const orphans = all.filter((t) => !used.has(t.id) && (t.team === 'A' || t.team === 'B' || t.team === 'UNK') && t.pts.length && t.pts[0].t > snap).sort((a, b) => a.pts[0].t - b.pts[0].t)
  for (const o of orphans) {
    const start = o.pts[0]
    let best: (typeof chains)[number] | null = null
    let bestCost = Infinity
    for (const c of chains) {
      if (o.team !== 'UNK' && c.team !== o.team) continue
      const last = c.pts[c.pts.length - 1]
      const gap = start.t - last.t
      if (gap < -0.05 || gap > 2.5) continue
      // velocity over the chain's last ~0.6 s
      const ref = [...c.pts].reverse().find((q) => q.t <= last.t - 0.5) ?? c.pts[0]
      const dtv = Math.max(0.2, last.t - ref.t)
      const vx = (last.p.x - ref.p.x) / dtv, vy = (last.p.y - ref.p.y) / dtv
      const d = Math.hypot(start.p.x - last.p.x, start.p.y - last.p.y)
      if (d > maxSpeed * Math.max(gap, 0.1) + 2) continue
      const ex = Math.hypot(start.p.x - (last.p.x + vx * gap), start.p.y - (last.p.y + vy * gap))
      const cost = ex + 0.5 * gap
      if (cost < bestCost) {
        bestCost = cost
        best = c
      }
    }
    if (best && bestCost < 6) best.pts.push(...o.pts)
  }
  return chains
}

export function reconstructPlay(tracks: FieldTrack[], o: ReconstructOptions): ReconstructedPlay {
  const warnings: string[] = []
  const snap = o.snapTime
  const end = o.endTime ?? snap + 5
  const present = tracks.filter((t) => (t.team === 'A' || t.team === 'B') && !!positionAt(t, snap))
  const at0 = attachOrphans(present, tracks, snap)
    .map((t) => ({ t, p: positionAt(t, snap) }))
    .filter((x): x is { t: FieldTrack; p: FieldPoint } => !!x.p)
  const A = at0.filter((x) => x.t.team === 'A')
  const Bt = at0.filter((x) => x.t.team === 'B')
  if (A.length < 3 || Bt.length < 3) warnings.push(`few players at the snap (A=${A.length}, B=${Bt.length})`)

  // Line of scrimmage between the two fronts.
  const meanY = (xs: { p: FieldPoint }[]) => xs.reduce((s, x) => s + x.p.y, 0) / Math.max(1, xs.length)
  const [lowT, highT] = meanY(A) <= meanY(Bt) ? [A, Bt] : [Bt, A]
  const los = o.ball?.y ?? (pct(lowT.map((x) => x.p.y), 0.9) + pct(highT.map((x) => x.p.y), 0.1)) / 2

  // Offense: given, or the team whose deepest players are shallower (defense has safeties at 10-12 yd).
  let offenseTeam = o.offenseTeam
  if (!offenseTeam) {
    const depth = (xs: { p: FieldPoint }[]) => pct(xs.map((x) => Math.abs(x.p.y - los)), 0.9)
    offenseTeam = depth(A) <= depth(Bt) ? 'A' : 'B'
    if (Math.abs(depth(A) - depth(Bt)) < 2) warnings.push('offense/defense guess is uncertain; set it manually')
  }
  const off = offenseTeam === 'A' ? A : Bt
  const def = offenseTeam === 'A' ? Bt : A
  const attack: 1 | -1 = o.attack ?? (meanY(off) <= los ? 1 : -1)

  // Ball: middle of the tightest group of 5 offensive players on the line.
  let ball = o.ball
  if (!ball) {
    const onLine = off.filter((x) => Math.abs(x.p.y - los) < 2.2).sort((a, b) => a.p.x - b.p.x)
    let bx = onLine.length ? onLine[onLine.length >> 1].p.x : 0
    if (onLine.length >= 5) {
      let bestSpan = Infinity
      for (let i = 0; i + 5 <= onLine.length; i++) {
        const span = onLine[i + 4].p.x - onLine[i].p.x
        if (span < bestSpan) {
          bestSpan = span
          bx = onLine[i + 2].p.x
        }
      }
    } else warnings.push('could not find 5 offensive linemen; ball spot is a guess')
    ball = { x: bx, y: los }
  }

  const toV = (p: FieldPoint) => toPlayCoords(p, ball!, attack)
  const offV = off.map((x) => toV(x.p))
  const defV = def.map((x) => toV(x.p))
  const formations = matchFormation(offV, templatesFrom(o.playbook, 'O'))
  const fronts = matchFormation(defV, templatesFrom(o.playbook, 'D'))
  const bestF = formations[0]
  const bestD = fronts[0]

  // Post-snap paths in play coords.
  const pathOf = (t: FieldTrack) =>
    t.pts.filter((s) => s.t >= snap - 1e-6 && s.t <= end + 1e-6).map((s) => ({ dt: s.t - snap, p: toV(s.p) }))

  const trackToPlayer = new Map<number, string>()
  const used = new Set<string>()
  const ident = (base: string) => {
    let id = base
    for (let k = 2; used.has(id); k++) id = `${base}${k}`
    used.add(id)
    return id
  }

  const offPaths = off.map((x) => pathOf(x.t))
  const offIds = off.map((x, i) => {
    const slot = bestF?.assignment[i]
    const id = ident(slot?.id ?? `O${x.t.id}`)
    trackToPlayer.set(x.t.id, id)
    return { id, pos: slot?.pos ?? '?' }
  })
  const olIdx = offIds.map((s, i) => (OL_IDS.has(s.id.replace(/\d+$/, '')) ? i : -1)).filter((i) => i >= 0)
  const skillIdx = offIds.map((_, i) => i).filter((i) => !olIdx.includes(i) && offIds[i].pos !== 'QB')
  const runPass = guessRunPass(olIdx.map((i) => offPaths[i]), skillIdx.map((i) => offPaths[i]))
  // Ball carrier on a run: the back/skill player with the most downfield gain.
  let carrier = -1
  if (runPass.type === 'run') {
    let gain = -Infinity
    for (const i of offIds.map((_, k) => k)) {
      if (olIdx.includes(i) || offIds[i].pos === 'QB') continue
      const p = offPaths[i]
      if (p.length < 2 || p[0].p.y > -1.5) continue // carriers start in the backfield
      const g = p[p.length - 1].p.y - p[0].p.y
      if (g > gain) {
        gain = g
        carrier = i
      }
    }
    // QB keepers (QB power, QB draw, a pulled read): the QB out-gains the backs.
    const qi = offIds.findIndex((s) => s.pos === 'QB')
    const qp = qi >= 0 ? offPaths[qi] : []
    if (qp.length >= 2) {
      const g = qp[qp.length - 1].p.y - qp[0].p.y
      if (g >= 3 && qp[qp.length - 1].p.y > 1 && g >= gain - 1) carrier = qi
    }
  }

  const tol = o.pathTolerance ?? 0.75
  const mkAction = (path: { dt: number; p: Vec }[], kind: Action['kind']): Action[] => {
    if (path.length < 2) return []
    const pts = simplify(path.map((s) => s.p), tol)
    const dist = path.slice(1).reduce((s, q, i) => s + Math.hypot(q.p.x - path[i].p.x, q.p.y - path[i].p.y), 0)
    const dur = path[path.length - 1].dt - path[0].dt
    if (dist < 0.75) return []
    return [{ kind, path: pts.slice(1).map(r2), style: 'sharp', t0: 0, speed: dur > 0 ? round3(dist / dur) : undefined }]
  }

  const now = o.now ?? Date.now()
  const offPlayers: PlayPlayer[] = off.map((_, i) => {
    const { id, pos } = offIds[i]
    let kind: Action['kind'] = 'route'
    if (olIdx.includes(i)) kind = 'block'
    else if (i === carrier) kind = 'run'
    else if (pos === 'QB') kind = runPass.type === 'pass' ? 'pass' : 'handoff'
    else if (runPass.type === 'run') kind = 'block'
    return { id, pos, team: 'O', at: r2(offV[i]), actions: mkAction(offPaths[i], kind) }
  })
  const paths = new Map<string, { dt: number; p: Vec }[]>()
  offIds.forEach((s, i) => paths.set(s.id, offPaths[i]))
  const defPlayers: PlayPlayer[] = def.map((x, i) => {
    const slot = bestD?.assignment[i]
    const id = ident(slot?.id ?? `D${x.t.id}`)
    trackToPlayer.set(x.t.id, id)
    const path = pathOf(x.t)
    paths.set(id, path)
    const crosses = path.some((s) => s.p.y < -0.5)
    return { id, pos: slot?.pos ?? '?', team: 'D', at: r2(defV[i]), actions: mkAction(path, crosses ? 'blitz' : 'zone') }
  })

  const fname = bestF ? bestF.name : 'Unknown'
  const qb = offPlayers.find((p) => p.pos === 'QB')
  const center = offPlayers.find((p) => p.id === 'C')
  const ballPath: Play['ballPath'] = []
  if (qb && center) ballPath.push({ from: center.id, to: qb.id, t: 0, kind: 'snap' })
  if (qb && carrier >= 0 && offPlayers[carrier] !== qb) ballPath.push({ from: qb.id, to: offPlayers[carrier].id, t: 0.8, kind: 'handoff' })

  const offense: Play = {
    id: `film-${now}-O`,
    name: `Film: ${fname} ${runPass.type === 'run' ? 'Run' : 'Pass'}`,
    side: 'O',
    formation: fname,
    type: runPass.type,
    tags: ['film', 'auto'],
    players: [...offPlayers, ...defPlayers],
    ballPath,
    notes: `Auto-reconstructed from film. Formation fit ${Math.round((bestF?.fit ?? 0) * 100)}%, ${runPass.type} p=${runPass.pPass}. Verify before using.`,
    createdAt: now,
    updatedAt: now,
    vs: `film-${now}-D`,
  }
  const defense: Play = {
    id: `film-${now}-D`,
    name: `Film: ${bestD?.name ?? 'Unknown'} look`,
    side: 'D',
    formation: bestD?.name ?? 'Unknown',
    type: 'coverage',
    tags: ['film', 'auto'],
    players: [...defPlayers, ...offPlayers],
    createdAt: now,
    updatedAt: now,
    vs: offense.id,
  }
  return { offense, defense, ball, los, attack, offenseTeam, formations, fronts, runPass, trackToPlayer, carrier: carrier >= 0 ? offPlayers[carrier].id : null, paths, warnings }
}

const round3 = (v: number) => Math.round(v * 1000) / 1000
const r2 = (v: Vec): Vec => ({ x: Math.round(v.x * 100) / 100, y: Math.round(v.y * 100) / 100 })
