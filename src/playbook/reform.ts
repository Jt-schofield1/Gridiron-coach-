/**
 * "Same play, another formation": move a play into a different formation.
 *  - A library play (or the coach's copy of one) is rebuilt by the library's own concept rules,
 *    so Mesh from Bunch is the real Bunch Mesh, not Trips Mesh dragged around.
 *  - Anything else keeps each player's assignment and carries it to that player's new spot. A player who
 *    crosses the ball gets his route mirrored (an outside release stays outside); one-tap presets are
 *    simply re-run from the new spot.
 */
import type { Action, Play, PlayPlayer, Vec } from './model'
import { formationPlayers } from './plays'
import { buildOffense, LIB_FORMATIONS } from './library'
import { presetById, quickRole, applyPreset } from './quick'
import { tidyVec, clampToField } from './geometry'
import { DEFENSE_FRONTS, OFFENSE_FORMATIONS } from './formations'

export interface Reformed { play: Play; how: 'library' | 'moved' }

/** Formations a play on this side can move to: the editor's and the library's, by name. */
export function formationChoices(side: Play['side']): string[] {
  if (side !== 'O') return Object.keys(formationPlayersMap(side))
  return [...new Set([...LIB_FORMATIONS.map((f) => f.name), ...Object.keys(formationPlayersMap('O'))])]
}
const formationPlayersMap = (side: Play['side']) => (side === 'D' ? DEFENSE_FRONTS : OFFENSE_FORMATIONS)

function playersFor(side: Play['side'], name: string): PlayPlayer[] | null {
  const lib = side === 'O' ? LIB_FORMATIONS.find((f) => f.name === name) : undefined
  if (lib) return lib.players()
  const map = formationPlayersMap(side)
  return map[name] ? formationPlayers(side, name) : null
}

export function reformPlay(play: Play, formation: string): Reformed | null {
  // library rebuild
  if (play.side === 'O' && play.libraryId?.startsWith('off:') && play.concept) {
    const dir = play.libraryId.split(':')[3] === 'L' ? 'L' : 'R'
    const lib = LIB_FORMATIONS.find((f) => f.name === formation)
    const built = lib && buildOffense(lib.id, play.concept, dir)
    if (built) {
      return {
        how: 'library',
        play: { ...play, ...built, name: play.name.replace(play.formation, built.formation) || built.name, tags: play.tags, libraryId: built.libraryId },
      }
    }
  }
  const target = playersFor(play.side, formation)
  if (!target) return null
  return { how: 'moved', play: movePlayers(play, target, formation) }
}

function movePlayers(play: Play, target: PlayPlayer[], formation: string): Play {
  const own = play.players.filter((p) => p.team === (play.side === 'D' ? 'D' : 'O'))
  const others = play.players.filter((p) => !own.includes(p))
  const free = new Set(own)
  const take = (p?: PlayPlayer) => { if (p) free.delete(p); return p }
  const match = new Map<PlayPlayer, PlayPlayer>() // new -> old
  // 1) same id, 2) same position label, 3) nearest of the same kind of player
  for (const t of target) { const o = take([...free].find((x) => x.id === t.id)); if (o) match.set(t, o) }
  for (const t of target) if (!match.has(t)) { const o = take([...free].find((x) => x.pos === t.pos)); if (o) match.set(t, o) }
  for (const t of target) if (!match.has(t)) {
    const cand = [...free].filter((x) => quickRole(x) === quickRole(t)).sort((a, b) => d2(a.at, t.at) - d2(b.at, t.at))[0]
    const o = take(cand); if (o) match.set(t, o)
  }
  const idMap = new Map<string, string>()
  const players: PlayPlayer[] = target.map((t) => {
    const o = match.get(t)
    if (!o) return t
    idMap.set(o.id, t.id)
    const flip = Math.sign(o.at.x) !== Math.sign(t.at.x) && Math.abs(o.at.x) > 1 && Math.abs(t.at.x) > 1
    return { ...t, note: o.note, rule: o.rule, actions: o.actions.map((a) => carry(a, o.at, t.at, flip)) }
  })
  // keep targets pointing at the right people
  for (const p of players) p.actions = p.actions.map((a) => (a.target && idMap.has(a.target) ? { ...a, target: idMap.get(a.target) } : a))
  const ballPath = play.ballPath
    ?.map((b) => ({ ...b, from: idMap.get(b.from) ?? b.from, to: idMap.get(b.to) ?? b.to, ...(b.reads ? { reads: b.reads.map((r) => idMap.get(r) ?? r) } : {}) }))
    .filter((b) => players.some((p) => p.id === b.from) && players.some((p) => p.id === b.to))
  let next: Play = { ...play, formation, players: [...players, ...others], ballPath, name: play.formation && play.name.includes(play.formation) ? play.name.replace(play.formation, formation) : play.name }
  // presets are re-run from the new spot (a mirrored slant is still a slant)
  for (const p of players) {
    const a = p.actions.find((x) => x.kind !== 'motion')
    const pre = a?.preset && presetById(quickRole(p), a.preset.id)
    if (pre) next = applyPreset(next, p.id, pre, a!.preset!.depth)
  }
  return next
}

function carry(a: Action, from: Vec, to: Vec, flip: boolean): Action {
  const path = a.path.map((q) => {
    const dx = q.x - from.x
    return tidyVec(clampToField({ x: to.x + (flip ? -dx : dx), y: to.y + (q.y - from.y) }))
  })
  // zones and man coverage are about the field / the receiver, not the defender's spot
  if (a.kind === 'zone' || a.kind === 'man') return a
  return { ...a, path, ...(flip && a.dir ? { dir: a.dir === 'R' ? 'L' : 'R' } : {}) }
}

const d2 = (a: Vec, b: Vec) => (a.x - b.x) ** 2 + (a.y - b.y) ** 2
