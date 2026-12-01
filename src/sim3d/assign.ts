/** Plain-language assignments and quiz scoring for a simulated player. Pure. */
import type { Action, DefRule, Vec } from '../playbook/model'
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

const OL = ['LT', 'LG', 'C', 'RG', 'RT']
const sideWord = (ps: number) => (ps > 0 ? 'right' : 'left')
const gapWord = (g: string, s: string) => `${s === 'S' ? 'strong' : 'weak'} ${g} gap`

/** The block the rule engine resolved at the snap, in coaching words. */
function describeBlock(sim: SimResult, i: number): string | null {
  const b = sim.blocks?.find((x) => x.i === i)
  if (!b) return null
  const who = (j: number) => (j >= 0 && sim.players[j] ? `#${sim.players[j].number} ${sim.players[j].pos}` : null)
  const t = who(b.target), second = who(b.second), side = sideWord(b.ps)
  switch (b.kind) {
    case 'pull': return `Pull ${side}: open, flat down the line, turn up through the hole${t ? ` and block ${t}` : ' and block the first color you see'}.`
    case 'trap': return `Trap ${side}: pull flat and kick out ${t ?? 'the first defender past the center'}.`
    case 'kick': return `Kick out ${t ?? 'the end man on the line'}: inside-out, keep the hole open.`
    case 'lead': return `Lead ${side} through the hole${t ? ` on ${t}` : ''}.`
    case 'wham': return `Wham ${t ?? 'the defensive tackle'}: come across and hit him from the side.`
    case 'arc': return `Arc release ${side} to ${t ?? 'the force defender'}.`
    case 'combo':
    case 'double': return `Combo${t ? ` on ${t}` : ''} with your partner, hip to hip${second ? `, then climb to ${second}` : ''}.`
    case 'zone': return `Zone step ${side}: covered, block your man${t ? ` (${t})` : ''}; uncovered, help and climb${second ? ` to ${second}` : ''}.`
    case 'reach': return `Reach ${side}: get your helmet outside ${t ?? 'the man to your play side'}.`
    case 'down':
      if (b.target >= 0 && sim.players[b.target].start.y > 2.2) return `Down block: nobody inside you on the line, climb to ${t}.`
      if (!t) return 'Block back: step inside, seal the gap to your inside, nobody crosses your face.'
      return `Down block${t ? ` on ${t}` : ''}: step inside and seal him away from the hole.`
    case 'cut': return `Cut${t ? ` ${t}` : ''}: get him on the ground.`
    case 'pass':
      if (sim.players.some((p) => p.team === 'O' && p.actions.some((a) => a.kind === 'run'))) return `Hinge: step and set on the back side, take ${t ?? 'the first man in your gap'}, nobody crosses your face.`
      return `Pass protect: set, take ${t ?? 'the first rusher in your gap'}, keep him off the quarterback.`
    default:
      if (!OL.includes(sim.players[i].id) && Math.abs(sim.players[i].start.x) > 8) return `Stalk block ${t ?? 'the defender over you'}: break down, mirror him, stay between him and the ball.`
      return `Drive block ${t ?? 'the man over you'} off the ball.`
  }
}

const ZONE_WORDS: Record<string, string> = {
  deep3: 'deep third', deepMid: 'deep middle', half: 'deep half', quarter: 'deep quarter', quarterSafety: 'quarters safety: read #2',
  curlFlat: 'curl to flat', hookCurl: 'hook / curl', hole: 'hole (middle hook)', flat: 'flat', tampa: 'Tampa middle runner', robber: 'robber',
}

/** A library defender's rule card, in coaching words. */
function describeRule(r: DefRule): string[] {
  const j = r.job
  const job = j.kind === 'rush' ? `Rush the ${gapWord(j.gap, j.side)}${j.contain ? ', contain the quarterback' : ''}${j.stunt ? `, then loop to the ${gapWord(j.stunt.gap, j.stunt.side)}` : ''}.`
    : j.kind === 'blitz' ? `Blitz the ${gapWord(j.gap, j.side)}.`
    : j.kind === 'zone' ? `Zone: ${ZONE_WORDS[j.zone] ?? j.zone}. Match the route that enters it, break on the throw.`
    : j.kind === 'man' ? `Man on ${j.n === 'back' ? 'the back' : `#${j.n} ${j.side === 'S' ? 'strong' : 'weak'}`}${j.tech ? ` (${j.tech})` : ''}.`
    : 'Spy the quarterback.'
  const f = r.fit
  const fit = f.gap === 'force' ? 'Run: force, turn the ball back inside.' : f.gap === 'alley' ? 'Run: fill the alley.' : f.gap === 'cutback' ? 'Run: cutback, stay home.' : f.gap === 'deep' ? 'Run: last line, take the deep angle.'
    : `Run: fit the ${gapWord(f.gap, f.side)}${f.vsPull ? `, ${f.vsPull} the puller` : ''}.`
  return [...(r.role ? [`${r.role}.`] : []), job, fit]
}

/** Assignment text lines for one player. */
export function describeAssignment(sim: SimResult, i: number): string[] {
  const pl = sim.players[i]
  if (pl.team === 'D' && pl.rule) return [...describeRule(pl.rule), ...(pl.note ? [pl.note] : [])]
  const lines: string[] = []
  let from = pl.start
  const block = describeBlock(sim, i)
  for (const a of pl.actions) {
    lines.push(a.kind === 'block' && block ? block : describeAction(a, sim, from))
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
