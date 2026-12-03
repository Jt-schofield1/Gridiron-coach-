/**
 * One-tap assignments ("quick routes"): the route tree for receivers, blocking calls for linemen,
 * run / protect / release calls for backs, drops for the QB and rush / zone / man jobs for defenders.
 *
 * Every preset is a pure function of the player's alignment, so it mirrors itself: a slant breaks
 * toward the ball from either side of the formation. The action remembers which preset (and depth)
 * made it, so "deeper" and "shorter" regenerate it instead of stretching a drawing.
 */
import type { Action, Play, PlayPlayer, Vec } from './model'
import { clampToField, dist, tidyVec } from './geometry'
import { addAction, setBallTo, updatePlayer } from './edit'

export type QuickRole = 'receiver' | 'back' | 'line' | 'qb' | 'defender'

export interface Preset {
  id: string
  label: string
  /** default depth in yards (routes / drops); presets without depth ignore it */
  depth?: number
  min?: number
  max?: number
  /** short coach-speak shown under the chip label */
  hint?: string
  build: (pl: PlayPlayer, depth: number, play: Pick<Play, 'players'>) => Action | null
}

const OL_IDS = new Set(['LT', 'LG', 'C', 'RG', 'RT'])
const OL_POS = new Set(['LT', 'LG', 'C', 'RG', 'RT', 'T', 'G', 'OL', 'OT', 'OG'])

export function quickRole(pl: PlayPlayer): QuickRole {
  if (pl.team === 'D') return 'defender'
  const pos = pl.pos.toUpperCase()
  if (OL_IDS.has(pl.id) || OL_POS.has(pos)) return 'line'
  if (pos === 'QB') return 'qb'
  if (['RB', 'FB', 'HB', 'TB', 'B', 'F', 'H-BACK'].includes(pos)) return 'back'
  // anyone else lined up in the backfield behind the tackles is a back too
  if (pl.at.y < -2.5 && Math.abs(pl.at.x) < 5.5) return 'back'
  return 'receiver'
}

const v = (x: number, y: number): Vec => tidyVec(clampToField({ x: Math.round(x * 2) / 2, y: Math.round(y * 2) / 2 }))
/** +1 / -1: the direction toward the ball (the inside) for a player at x. */
const insideOf = (x: number) => (x > 0.25 ? -1 : x < -0.25 ? 1 : 1)
/** Toward the sideline the player is closer to (outside). */
const outsideOf = (x: number) => -insideOf(x)

const route = (path: Vec[], style: 'sharp' | 'curve' = 'sharp'): Action => ({ kind: 'route', path, ...(style === 'curve' ? { style } : {}) })

// ---------------------------------------------------------------- receivers (route tree, mirrored to the player's side)

const R = (id: string, label: string, depth: number, min: number, max: number, hint: string,
  fn: (at: Vec, d: number, i: number) => Vec[], style: 'sharp' | 'curve' = 'sharp'): Preset =>
  ({ id, label, depth, min, max, hint, build: (pl, d) => route(fn(pl.at, d, insideOf(pl.at.x)), style) })

export const ROUTES: Preset[] = [
  R('flat', 'Flat', 2, 0, 5, 'out to the sideline', (a, d, i) => [v(a.x - i * 2, Math.max(a.y + 1.5, 0.5)), v(a.x - i * 8, d)]),
  R('slant', 'Slant', 1.5, 1, 4, '3 steps, break in', (a, d, i) => [v(a.x, d), v(a.x + i * 6, d + 5.5)]),
  R('hitch', 'Hitch', 5, 3, 8, 'stop and turn', (a, d, i) => [v(a.x, d), v(a.x + i * 0.5, d - 1)]),
  R('out', 'Out', 10, 4, 15, 'square to the sideline', (a, d, i) => [v(a.x, d), v(a.x - i * 7, d - 0.5)]),
  R('in', 'In', 10, 4, 16, 'square across', (a, d, i) => [v(a.x, d), v(a.x + i * 10, d + 0.5)]),
  R('curl', 'Curl', 12, 8, 15, 'turn back inside', (a, d, i) => [v(a.x, d), v(a.x + i * 1.5, d - 1.5)]),
  R('comeback', 'Comeback', 15, 10, 18, 'back to the sideline', (a, d, i) => [v(a.x, d), v(a.x - i * 2.5, d - 3)]),
  R('corner', 'Corner', 11, 8, 15, '45° to the pylon', (a, d, i) => [v(a.x, d), v(a.x - i * 7, d + 8)]),
  R('post', 'Post', 11, 8, 15, '45° to the goal post', (a, d, i) => [v(a.x, d), v(a.x + i * 7, d + 10)]),
  R('go', 'Go', 25, 15, 35, 'straight up the field', (a, d, i) => [v(a.x - i * 0.5, 4), v(a.x - i * 1, d)]),
  R('fade', 'Fade', 22, 12, 30, 'release outside, up the sideline', (a, d, i) => [v(a.x - i * 2, 5), v(a.x - i * 4, d)], 'curve'),
  R('seam', 'Seam', 22, 12, 30, 'up the hash', (a, d, i) => [v(a.x, 6), v(a.x + i * 1.5, d)]),
  R('dig', 'Dig', 14, 10, 18, 'deep in-breaker', (a, d, i) => [v(a.x, d), v(a.x + i * 13, d + 0.5)]),
  R('drag', 'Drag', 2, 1, 6, 'shallow across', (a, d, i) => [v(a.x + i * 1.5, d), v(a.x + i * 18, d + 0.5)]),
  R('stick', 'Stick', 6, 4, 8, 'sit vs zone, out vs man', (a, d, i) => [v(a.x, d), v(a.x - i * 0.5, d - 0.5)]),
  R('wheel', 'Wheel', 20, 12, 30, 'out, then turn up the sideline', (a, d, i) => [v(a.x - i * 4, a.y + 2), v(a.x - i * 6, 6), v(a.x - i * 6.5, d)], 'curve'),
  R('bubble', 'Bubble', 0, -2, 2, 'loop back for the screen', (a, d, i) => [v(a.x - i * 2, a.y - 1.5), v(a.x - i * 5, Math.max(d, a.y))], 'curve'),
]

// ---------------------------------------------------------------- backs

const blockAct = (path: Vec[], extra: Partial<Action> = {}): Action => ({ kind: 'block', path, ...extra })

export const BACK_PRESETS: Preset[] = [
  { id: 'dive-r', label: 'Dive Rt', hint: 'hand off, B gap right', build: () => ({ kind: 'run', path: [v(3, -1), v(3.5, 6)], dir: 'R' }) },
  { id: 'dive-l', label: 'Dive Lt', hint: 'hand off, B gap left', build: () => ({ kind: 'run', path: [v(-3, -1), v(-3.5, 6)], dir: 'L' }) },
  { id: 'sweep-r', label: 'Sweep Rt', hint: 'bounce outside right', build: (pl) => ({ kind: 'run', path: [v(pl.at.x + 5, pl.at.y + 0.5), v(11, 1), v(13, 8)], style: 'curve', dir: 'R' }) },
  { id: 'sweep-l', label: 'Sweep Lt', hint: 'bounce outside left', build: (pl) => ({ kind: 'run', path: [v(pl.at.x - 5, pl.at.y + 0.5), v(-11, 1), v(-13, 8)], style: 'curve', dir: 'L' }) },
  { id: 'pro', label: 'Pass pro', hint: 'stay in and block', build: (pl) => blockAct([v(pl.at.x + (pl.at.x >= 0 ? 0.5 : -0.5), pl.at.y + 0.5)], { block: 'pass' }) },
  { id: 'lead', label: 'Lead', hint: 'lead through the hole', build: (pl) => blockAct([v(pl.at.x + (pl.at.x >= 0 ? 1.5 : 2), 0), v(pl.at.x + (pl.at.x >= 0 ? 2 : 2.5), 4)], { block: 'lead' }) },
  { id: 'swing-r', label: 'Swing Rt', hint: 'arc to the flat', build: (pl) => route([v(pl.at.x + 3, pl.at.y + 0.5), v(pl.at.x + 9, pl.at.y + 3)], 'curve') },
  { id: 'swing-l', label: 'Swing Lt', hint: 'arc to the flat', build: (pl) => route([v(pl.at.x - 3, pl.at.y + 0.5), v(pl.at.x - 9, pl.at.y + 3)], 'curve') },
  { id: 'check-r', label: 'Check Rt', hint: 'check the blitz, release', build: (pl) => ({ ...route([v(pl.at.x + 1, pl.at.y + 1.5), v(pl.at.x + 4, 3)], 'curve'), t0: 0.6 }) },
  { id: 'check-l', label: 'Check Lt', hint: 'check the blitz, release', build: (pl) => ({ ...route([v(pl.at.x - 1, pl.at.y + 1.5), v(pl.at.x - 4, 3)], 'curve'), t0: 0.6 }) },
  { id: 'wheel-r', label: 'Wheel Rt', hint: 'flat, then up the sideline', build: (pl) => route([v(pl.at.x + 6, pl.at.y + 2), v(pl.at.x + 10, 4), v(pl.at.x + 10.5, 20)], 'curve') },
  { id: 'wheel-l', label: 'Wheel Lt', hint: 'flat, then up the sideline', build: (pl) => route([v(pl.at.x - 6, pl.at.y + 2), v(pl.at.x - 10, 4), v(pl.at.x - 10.5, 20)], 'curve') },
]

// ---------------------------------------------------------------- QB

export const QB_PRESETS: Preset[] = [
  { id: 'quick', label: 'Quick set', hint: '1 step, ball out', build: (pl) => ({ kind: 'pass', path: [v(pl.at.x, pl.at.y - 1)] }) },
  { id: 'drop3', label: '3-step', hint: 'drop and throw on time', build: (pl) => ({ kind: 'pass', path: [v(pl.at.x, pl.at.y > -2.5 ? -5 : -6.5)] }) },
  { id: 'drop5', label: '5-step', hint: 'deeper drop, longer routes', build: (pl) => ({ kind: 'pass', path: [v(pl.at.x, pl.at.y > -2.5 ? -7 : -7.5)] }) },
  { id: 'boot-r', label: 'Boot Rt', hint: 'fake, roll out right', build: (pl) => ({ kind: 'pass', path: [v(pl.at.x + 1.5, pl.at.y - 2.5), v(pl.at.x + 9, pl.at.y - 3)], style: 'curve' }) },
  { id: 'boot-l', label: 'Boot Lt', hint: 'fake, roll out left', build: (pl) => ({ kind: 'pass', path: [v(pl.at.x - 1.5, pl.at.y - 2.5), v(pl.at.x - 9, pl.at.y - 3)], style: 'curve' }) },
  { id: 'sneak', label: 'Sneak', hint: 'QB keeps it, A gap', build: (pl) => ({ kind: 'run', path: [v(pl.at.x + 0.5, 0), v(pl.at.x + 1, 4)] }) },
]

// ---------------------------------------------------------------- line

const sideX = (x: number) => (x >= 0 ? 1 : -1)
export const LINE_PRESETS: Preset[] = [
  { id: 'drive', label: 'Drive', hint: 'fire off, man on him', build: (pl) => blockAct([v(pl.at.x, pl.at.y + 1.5)], { block: 'drive' }) },
  { id: 'pass', label: 'Pass pro', hint: 'set and protect', build: (pl) => blockAct([v(pl.at.x + sideX(pl.at.x) * 0.5, pl.at.y - 1)], { block: 'pass' }) },
  { id: 'down-r', label: 'Down Rt', hint: 'block down to the right', build: (pl) => blockAct([v(pl.at.x + 1.5, pl.at.y + 1.5)], { block: 'down', dir: 'L' }) },
  { id: 'down-l', label: 'Down Lt', hint: 'block down to the left', build: (pl) => blockAct([v(pl.at.x - 1.5, pl.at.y + 1.5)], { block: 'down', dir: 'R' }) },
  { id: 'reach-r', label: 'Reach Rt', hint: 'zone step, reach right', build: (pl) => blockAct([v(pl.at.x + 1.5, pl.at.y + 1)], { block: 'reach', dir: 'R' }) },
  { id: 'reach-l', label: 'Reach Lt', hint: 'zone step, reach left', build: (pl) => blockAct([v(pl.at.x - 1.5, pl.at.y + 1)], { block: 'reach', dir: 'L' }) },
  { id: 'pull-r', label: 'Pull Rt', hint: 'pull, kick out the end', build: (pl) => blockAct([v(pl.at.x + 0.5, pl.at.y - 1.2), v(Math.max(pl.at.x + 6, 7), pl.at.y - 0.8), v(Math.max(pl.at.x + 7, 8), 1.5)], { block: 'pull', dir: 'R', finish: 'kick' }) },
  { id: 'pull-l', label: 'Pull Lt', hint: 'pull, kick out the end', build: (pl) => blockAct([v(pl.at.x - 0.5, pl.at.y - 1.2), v(Math.min(pl.at.x - 6, -7), pl.at.y - 0.8), v(Math.min(pl.at.x - 7, -8), 1.5)], { block: 'pull', dir: 'L', finish: 'kick' }) },
]

// ---------------------------------------------------------------- defenders

const zone = (at: Vec, label: string): Action => ({ kind: 'zone', path: [v(at.x, at.y)], label })
const rush = (path: Vec[]): Action => ({ kind: 'blitz', path })

/** Nearest offensive player to `pl` that is not a lineman (for man coverage). */
function manTarget(pl: PlayPlayer, play: Pick<Play, 'players'>): PlayPlayer | null {
  let best: PlayPlayer | null = null
  for (const o of play.players) {
    if (o.team === pl.team || quickRole(o) === 'line' || quickRole(o) === 'qb') continue
    if (!best || dist(o.at, pl.at) < dist(best.at, pl.at)) best = o
  }
  return best
}

export const DEF_PRESETS: Preset[] = [
  { id: 'rush', label: 'Rush', hint: 'get to the QB', build: (pl) => rush([v(pl.at.x, -1), v(pl.at.x * 0.3, -5.5)]) },
  { id: 'blitz-a', label: 'A gap', hint: 'blitz between C and G', build: (pl) => rush([v(sideX(pl.at.x) * 1.1, 0), v(sideX(pl.at.x) * 0.5, -5)]) },
  { id: 'blitz-b', label: 'B gap', hint: 'blitz between G and T', build: (pl) => rush([v(sideX(pl.at.x) * 3.3, 0), v(sideX(pl.at.x) * 1.5, -5)]) },
  { id: 'edge', label: 'Edge', hint: 'contain rush off the edge', build: (pl) => rush([v(sideX(pl.at.x) * 8, -0.5), v(sideX(pl.at.x) * 3, -6)]) },
  { id: 'deep3', label: 'Deep 1/3', hint: 'deep third on his side', build: (pl) => zone({ x: Math.abs(pl.at.x) < 6 ? 0 : sideX(pl.at.x) * 17, y: 18 }, Math.abs(pl.at.x) < 6 ? 'deep middle' : 'deep 1/3') },
  { id: 'deep2', label: 'Deep 1/2', hint: 'deep half on his side', build: (pl) => zone({ x: sideX(pl.at.x) * 12, y: 18 }, 'deep 1/2') },
  { id: 'flat', label: 'Flat', hint: 'flat to his side', build: (pl) => zone({ x: sideX(pl.at.x) * 17, y: 4 }, 'flat') },
  { id: 'curlflat', label: 'Curl/flat', hint: 'curl to the flat', build: (pl) => zone({ x: sideX(pl.at.x) * 12, y: 8 }, 'curl/flat') },
  { id: 'hook', label: 'Hook', hint: 'hook / curl window', build: (pl) => zone({ x: sideX(pl.at.x) * 5, y: 8 }, 'hook') },
  { id: 'middle', label: 'Middle', hint: 'middle hole / robber', build: () => zone({ x: 0, y: 11 }, 'hole') },
  {
    id: 'man', label: 'Man', hint: 'man on the nearest receiver', build: (pl, _d, play) => {
      const t = manTarget(pl, play)
      return t ? { kind: 'man', path: [t.at], target: t.id } : null
    },
  },
]

export function presetsFor(role: QuickRole): Preset[] {
  return role === 'receiver' ? ROUTES : role === 'back' ? BACK_PRESETS : role === 'qb' ? QB_PRESETS : role === 'line' ? LINE_PRESETS : DEF_PRESETS
}

/** Receivers, tight ends and backs can also run any route of the tree. */
export function presetById(role: QuickRole, id: string): Preset | undefined {
  return presetsFor(role).find((p) => p.id === id) ?? (role === 'back' ? ROUTES.find((p) => p.id === id) : undefined)
}

export const clampDepth = (p: Preset, d: number) => Math.min(p.max ?? d, Math.max(p.min ?? d, d))

/**
 * Apply a preset to a player: replaces the post-snap assignment (motion is kept), remembers the
 * preset so depth can be stepped, and keeps the ball path sensible (a run preset makes this back the
 * ball carrier; replacing a ball carrier's run with a route stops the handoff to him).
 */
export function applyPreset(play: Play, playerId: string, p: Preset, depth = p.depth ?? 0): Play {
  const pl = play.players.find((x) => x.id === playerId)
  if (!pl) return play
  const d = clampDepth(p, depth)
  const built = p.build(pl, d, play)
  if (!built) return play
  const a: Action = { ...built, preset: { id: p.id, ...(p.depth !== undefined ? { depth: d } : {}) } }
  let next = updatePlayer(play, playerId, (x) => addAction(x, a))
  const role = quickRole(pl)
  const last = next.ballPath?.at(-1)
  if (a.kind === 'run' && role === 'back' && play.side !== 'D') next = setBallTo(next, playerId, 'handoff')
  else if (last && last.to === playerId && last.kind === 'handoff' && a.kind !== 'run') next = { ...next, ballPath: next.ballPath!.filter((b) => b !== last) }
  return next
}

/** The preset (and depth) behind a player's current post-snap assignment, if it came from one. */
export function currentPreset(pl: PlayPlayer): { action: number; id: string; depth?: number } | null {
  const i = pl.actions.findIndex((a) => a.kind !== 'motion')
  const a = pl.actions[i]
  return a?.preset ? { action: i, ...a.preset } : null
}

/** Re-run the player's preset at a new depth (step = +/- yards). Returns the play unchanged when not possible. */
export function stepDepth(play: Play, playerId: string, step: number): Play {
  const pl = play.players.find((x) => x.id === playerId)
  const cur = pl && currentPreset(pl)
  if (!pl || !cur || cur.depth === undefined) return play
  const p = presetById(quickRole(pl), cur.id)
  if (!p) return play
  const d = clampDepth(p, cur.depth + step)
  if (d === cur.depth) return play
  return applyPreset(play, playerId, p, d)
}

/**
 * The next player (in reading order: left to right across the formation) that still has no
 * assignment, after `fromId`. Lets a coach go "X: Go, next, Y: Seam, next..." without hunting.
 */
export function nextUnassigned(play: Pick<Play, 'players'>, fromId: string | null, team: 'O' | 'D'): string | null {
  const order = play.players.filter((p) => p.team === team)
    .sort((a, b) => rank(a) - rank(b) || a.at.x - b.at.x)
  if (!order.length) return null
  const start = fromId ? order.findIndex((p) => p.id === fromId) : -1
  for (let k = 1; k <= order.length; k++) {
    const p = order[(start + k + order.length) % order.length]
    if (!p.actions.some((a) => a.kind !== 'motion')) return p.id
  }
  return null
}
/** Skill players first (they are the ones a coach assigns one by one), linemen last. */
const rank = (p: PlayPlayer) => (quickRole(p) === 'line' ? 2 : quickRole(p) === 'qb' ? 1 : 0)

/** Freehand kind for a player when the Pencil draws without a tool picked. */
export function autoKind(pl: PlayPlayer): Action['kind'] {
  const r = quickRole(pl)
  return r === 'defender' ? 'blitz' : r === 'line' ? 'block' : 'route'
}

/** Stops sideline-bound routes leaking off the field: used in tests. */
export const outside = outsideOf
