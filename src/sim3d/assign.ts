/** Plain-language assignments and quiz scoring for a simulated player. Pure. */
import type { Action, Vec } from '../playbook/model'
import type { SimResult } from './sim'

const yds = (n: number) => `${Math.abs(Math.round(n))} yd${Math.abs(Math.round(n)) === 1 ? '' : 's'}`
const side = (x: number) => (x < -0.5 ? 'left' : x > 0.5 ? 'right' : 'straight')

function describeAction(a: Action, sim: SimResult, from: Vec): string {
  const end = a.path[a.path.length - 1] ?? from
  const dx = end.x - from.x
  const dy = end.y - from.y
  const byId = (id?: string, team?: 'O' | 'D') => sim.players.find((p) => p.id === id && (!team || p.team === team))
  switch (a.kind) {
    case 'route': {
      const breaks = a.path.length - 1
      const depth = Math.max(...a.path.map((p) => p.y))
      const name = breaks === 0 ? `${side(dx)} release` : breaks === 1 ? `stem then break ${side(dx)}` : `${breaks + 1}-part route`
      return `Route: ${name}, ${depth > 0 ? `${yds(depth)} deep` : 'behind the line'}${a.style === 'curve' ? ', rounded' : ', sharp cuts'}.`
    }
    case 'run':
      return `Ball carrier track: aim ${side(a.path[0]?.x - from.x)} of the center, ${yds(dy)} downhill, then read the blocks.`
    case 'block':
      return dy < -0.5 ? `Pass protect: kick-set ${yds(dy)}, keep your hands inside, don't get beat to the quarterback.` : `Block: step ${side(dx)} ${dx ? yds(dx) : ''} and drive the nearest defender off the ball.`
    case 'motion':
      return `Pre-snap motion ${side(dx)} ${yds(dx)} before the snap.`
    case 'pass':
      return `Drop ${yds(dy)}, read it out, deliver the ball on time.`
    case 'handoff': {
      const t = byId(a.target, 'O')
      return `Open and hand the ball to ${t ? `#${t.number} ${t.pos}` : 'the back'}, then carry out the fake.`
    }
    case 'blitz':
      return `Rush: attack ${side(dx)} gap, ${yds(dy)} into the backfield, then find the ball.`
    case 'zone':
      return `Zone: drop to ${a.label ?? 'your zone'} (${yds(end.y)} deep), eyes on the quarterback, break on the throw.`
    case 'man': {
      const t = byId(a.target, 'O')
      return `Man coverage on ${t ? `#${t.number} ${t.pos}` : a.target ?? 'your man'}: stay on his hip wherever he goes.`
    }
  }
}

/** Assignment text lines for one player. */
export function describeAssignment(sim: SimResult, i: number): string[] {
  const pl = sim.players[i]
  const lines: string[] = []
  let from = pl.start
  for (const a of pl.actions) {
    lines.push(describeAction(a, sim, from))
    from = a.path[a.path.length - 1] ?? from
  }
  if (!lines.length) {
    if (pl.team === 'D') lines.push('Read your key, then pursue the ball carrier with a good angle.')
    else if (['LT', 'LG', 'C', 'RG', 'RT'].includes(pl.id)) lines.push('Block the man in front of you.')
    else lines.push('No assignment drawn for this player.')
  }
  if (pl.note) lines.push(pl.note)
  return lines
}

/** Where the player should end up for the quiz: the end of his first post-snap action. */
export function quizTarget(sim: SimResult, i: number): Vec {
  const pl = sim.players[i]
  const post = pl.actions.filter((a) => a.kind !== 'motion' && a.path.length)
  if (post.length) {
    const a = post[0]
    return { ...a.path[a.path.length - 1] }
  }
  // no drawn path: where the sim has him 2.5 s after the snap
  const n = sim.players.length
  const f = Math.min(sim.frameCount - 1, Math.round((2.5 - sim.tStart) / sim.dt))
  const o = (f * n + i) * 6
  return { x: sim.frames[o], y: sim.frames[o + 1] }
}

/** 100 inside 1.5 yd, falling linearly to 0 at 12 yd. */
export function quizScore(guess: Vec, target: Vec): number {
  const d = Math.hypot(guess.x - target.x, guess.y - target.y)
  return Math.round(100 * Math.max(0, Math.min(1, (12 - d) / (12 - 1.5))))
}
