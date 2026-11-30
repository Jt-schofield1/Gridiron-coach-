/** Pure play-editing operations used by the editor (and tests). */
import type { Action, ActionKind, Play, PlayPlayer, Vec } from './model'
import { defaultZoneLabel, dist, simplify, snapPoint } from './geometry'
import { playerSegments } from './timeline'

export function updatePlayer(play: Play, id: string, fn: (p: PlayPlayer) => PlayPlayer): Play {
  return { ...play, players: play.players.map((p) => (p.id === id ? fn(p) : p)) }
}

/** Turn a freehand stroke (field yards, starting at the player) into clean, snapped cut points. */
export function strokeToPath(raw: Vec[], curve: boolean): Vec[] {
  if (raw.length < 2) return []
  const pts = simplify(raw, curve ? 0.9 : 0.6).slice(1).map(snapPoint)
  const out: Vec[] = []
  for (const p of pts) if (!out.length || dist(out[out.length - 1], p) > 0.01) out.push(p)
  if (out.length && dist(out[0], raw[0]) < 0.01) out.shift()
  return out
}

/** Build the action a drawn path represents, resolving man targets and zone labels. */
export function buildAction(play: Play, playerId: string, kind: ActionKind, path: Vec[], curve: boolean): Action | null {
  if (!path.length) return null
  const pl = play.players.find((p) => p.id === playerId)
  if (!pl) return null
  const end = path[path.length - 1]
  if (kind === 'zone') return { kind, path: [end], label: defaultZoneLabel(end) }
  if (kind === 'man') {
    let best: PlayPlayer | null = null
    for (const o of play.players) if (o.team !== pl.team && (!best || dist(o.at, end) < dist(best.at, end))) best = o
    if (!best || dist(best.at, end) > 5) return null
    return { kind, path: [best.at], target: best.id }
  }
  const a: Action = { kind, path }
  if (curve && path.length >= 2) a.style = 'curve'
  return a
}

/**
 * Motion is pre-snap so it always comes first and replaces earlier motion.
 * Any other assignment replaces the player's post-snap assignment.
 */
export function addAction(pl: PlayPlayer, a: Action): PlayPlayer {
  if (a.kind === 'motion') return { ...pl, actions: [a, ...pl.actions.filter((x) => x.kind !== 'motion')] }
  return { ...pl, actions: [...pl.actions.filter((x) => x.kind === 'motion'), a] }
}

export function removeAction(pl: PlayPlayer, index: number): PlayPlayer {
  return { ...pl, actions: pl.actions.filter((_, i) => i !== index) }
}

export function uniqueId(play: Pick<Play, 'players'>, base: string): string {
  const ids = new Set(play.players.map((p) => p.id))
  if (!ids.has(base)) return base
  let i = 2
  while (ids.has(`${base}${i}`)) i++
  return `${base}${i}`
}

export function addPlayer(play: Play, team: 'O' | 'D', pos = team === 'O' ? 'WR' : 'LB'): { play: Play; id: string } {
  const id = uniqueId(play, pos)
  const x = ((play.players.filter((p) => p.team === team).length % 5) - 2) * 3
  const pl: PlayPlayer = { id, pos, team, at: { x, y: team === 'O' ? -8 : 8 }, actions: [] }
  return { play: { ...play, players: [...play.players, pl] }, id }
}

export function removePlayer(play: Play, id: string): Play {
  return {
    ...play,
    players: play.players.filter((p) => p.id !== id).map((p) => ({ ...p, actions: p.actions.filter((a) => a.target !== id) })),
    ballPath: play.ballPath?.filter((b) => b.from !== id && b.to !== id),
  }
}

/**
 * Make `id` the ball carrier (handoff) or primary target (pass). Rebuilds the
 * ball path: snap C -> QB, then QB -> id, timed off the QB's drop.
 */
export function setBallTo(play: Play, id: string, kind: 'handoff' | 'pass' | 'pitch'): Play {
  const has = (x: string) => play.players.some((p) => p.id === x)
  const qb = has('QB') ? 'QB' : null
  const snapper = has('C') ? 'C' : null
  const path: NonNullable<Play['ballPath']> = []
  if (snapper && qb && id !== qb) path.push({ from: snapper, to: qb, t: 0, kind: 'snap' })
  const passer = qb ?? snapper
  if (passer && passer !== id) {
    const qbPl = play.players.find((p) => p.id === passer)!
    const drop = playerSegments(qbPl).filter((s) => s.kind !== 'motion').reduce((m, s) => Math.max(m, s.end), 0)
    const t = kind === 'pass' ? Math.max(1.4, drop + 0.1) : kind === 'pitch' ? 0.6 : 0.8
    path.push({ from: passer, to: id, t: Math.round(t * 10) / 10, kind })
  }
  return { ...play, ballPath: path }
}

export function ballRole(play: Play, id: string): 'handoff' | 'pass' | 'pitch' | null {
  const last = play.ballPath?.[play.ballPath.length - 1]
  return last && last.to === id && last.kind !== 'snap' ? (last.kind as 'handoff' | 'pass' | 'pitch') : null
}
