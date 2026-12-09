/**
 * Play calls as coaches write them -> real plays. "12 Trips Rt Mesh", "I Right Power Left",
 * "Gun Doubles 4 Verts", "4-3 Cover 3 Mike blitz". Each line of a pasted call sheet becomes the
 * library's rule-true version of that play when we know the formation and the concept; a formation
 * we know with a concept we don't becomes that formation, named, ready to draw.
 */
import type { DefenseCall, Play } from './model'
import { mirrorPlay } from './geometry'
import { COVERAGES, FRONTS, LIB_FORMATIONS, PRESSURES, buildDefense, buildOffense, formationById } from './library'

type LibPlay = Omit<Play, 'id' | 'createdAt' | 'updatedAt'>

export type ParsedCall =
  | { kind: 'play'; line: string; callNumber?: number; play: LibPlay; note?: string }
  | { kind: 'formation'; line: string; callNumber?: number; play: LibPlay; note: string }
  | { kind: 'unknown'; line: string; callNumber?: number; note: string }

/** Lower case, words only, coach shorthand expanded to the library's words. */
export function normalize(s: string): string {
  let t = ` ${s.toLowerCase().replace(/[’']/g, '').replace(/[^a-z0-9/+-]+/g, ' ')} `
  const subs: [RegExp, string][] = [
    [/\bright\b|\brt\b|\brip\b|\bram\b/g, 'rt'], [/\bleft\b|\blt\b|\bliz\b|\blou\b/g, 'lt'],
    [/\bshotgun\b/g, 'gun'], [/\b2x2\b|\bdoubles?\b|\bdbls\b/g, 'doubles'], [/\b3x1\b/g, 'trips'],
    [/\bi[- ]?form(ation)?\b/g, 'i'], [/\bwing[- ]t\b/g, 'wingt'], [/\bdouble[- ]wing\b|\bdw\b/g, 'doublewing'],
    [/\by[- ]off\b/g, 'yoff'], [/\bstrong i\b/g, 'strongi'],
    [/\b(4|four) ?(verts|verticals|vert)\b|\ball ?go(es)?\b/g, 'fourverts'], [/\by[- ]?cross\b/g, 'ycross'],
    [/\bcurl[- /]?flat\b/g, 'curlflat'], [/\binside zone\b|\biz\b/g, 'insidezone'], [/\boutside zone\b|\boz\b|\bstretch\b/g, 'outsidezone'],
    [/\bzone read\b|\bread\b/g, 'zoneread'], [/\bcounter( gt| trey| gh)?\b/g, 'counter'], [/\bbuck( sweep)?\b/g, 'buck'],
    [/\bjet( sweep)?\b/g, 'jet'], [/\bspeed( option)?\b|\bspeed opt\b/g, 'speed'], [/\bqb power\b|\bqb counter\b/g, 'qbpower'],
    [/\bbubble( screen)?\b/g, 'bubble'], [/\b(rb|back|slow) screen\b|\bscreen\b/g, 'rbscreen'], [/\b(pa |play action )?boot(leg)?\b/g, 'boot'],
    [/\bquick( game)?\b|\bhitch(es)?\b/g, 'quick'],
  ]
  for (const [re, to] of subs) t = t.replace(re, to)
  return t.replace(/\s+/g, ' ').trim()
}

/** library concept -> normalized token */
const CONCEPT_TOKENS: Record<string, string> = {
  'Inside Zone': 'insidezone', 'Zone Read': 'zoneread', 'Outside Zone': 'outsidezone', Power: 'power', 'Counter GT': 'counter',
  Trap: 'trap', Duo: 'duo', Toss: 'toss', 'Buck Sweep': 'buck', 'Jet Sweep': 'jet', 'Speed Option': 'speed', 'QB Power': 'qbpower',
  Wham: 'wham', Iso: 'iso', Quick: 'quick', 'Four Verts': 'fourverts', Mesh: 'mesh', Smash: 'smash', Flood: 'flood', Stick: 'stick',
  'Curl-Flat': 'curlflat', Dagger: 'dagger', 'Y-Cross': 'ycross', Shallow: 'shallow', 'PA Boot': 'boot', 'Bubble Screen': 'bubble', 'RB Screen': 'rbscreen',
}
const RUNS = new Set(['Inside Zone', 'Zone Read', 'Outside Zone', 'Power', 'Counter GT', 'Trap', 'Duo', 'Toss', 'Buck Sweep', 'Jet Sweep', 'Speed Option', 'QB Power', 'Wham', 'Iso'])

/** Formation words -> library formation (strength right; Lt is a mirror). Most specific first. */
const FORMATION_KEYS: { words: string[]; id: string }[] = [
  { words: ['gun', 'trips'], id: 'gun-trips-rt' }, { words: ['gun', 'trey'], id: 'gun-trey-rt' }, { words: ['gun', 'bunch'], id: 'gun-bunch-rt' },
  { words: ['gun', 'yoff'], id: 'gun-yoff-rt' }, { words: ['gun', 'doubles'], id: 'gun-doubles' }, { words: ['empty'], id: 'empty-trey' },
  { words: ['pistol', 'wing'], id: 'pistol-wing-rt' }, { words: ['pistol'], id: 'pistol-ace' }, { words: ['strongi'], id: 'strong-i-rt' },
  { words: ['pro'], id: 'pro-rt' }, { words: ['split'], id: 'pro-rt' }, { words: ['ace', 'twins'], id: 'ace-twins-rt' }, { words: ['twins'], id: 'ace-twins-rt' },
  { words: ['wingt'], id: 'wing-t-rt' }, { words: ['doublewing'], id: 'double-wing' }, { words: ['i'], id: 'i-right' },
  // gun is implied when a coach just says Trips / Trey / Bunch / Doubles
  { words: ['trips'], id: 'gun-trips-rt' }, { words: ['trey'], id: 'gun-trey-rt' }, { words: ['bunch'], id: 'gun-bunch-rt' },
  { words: ['doubles'], id: 'gun-doubles' }, { words: ['yoff'], id: 'gun-yoff-rt' }, { words: ['ace'], id: 'pistol-ace' },
]
const HANDED = new Set(['gun-trips-rt', 'gun-trey-rt', 'gun-bunch-rt', 'gun-yoff-rt', 'pistol-wing-rt', 'strong-i-rt', 'pro-rt', 'ace-twins-rt', 'wing-t-rt', 'i-right'])

const FRONT_KEYS: [RegExp, string][] = [
  [/\b4-?3 under\b|\bunder\b/, '43-under'], [/\b4-?3( over)?\b|\bover\b/, '43-over'], [/\b3-?4( okie)?\b|\bokie\b/, '34'], [/\b4-?2-?5\b/, '425'],
  [/\b3-?3( stack)?\b|\b3-?3-?5\b|\bstack\b/, '33'], [/\b5-?2\b/, '52'], [/\b46\b/, '46'], [/\bbear\b/, 'bear'],
]
const COVER_KEYS: [RegExp, string][] = [
  [/\btampa( 2)?\b/, 't2'], [/\b2[- ]?man\b/, 'c2m'], [/\bcover 1 robber\b|\brobber\b|\bcover 1\b|\bc1\b/, 'c1r'], [/\bcover 0\b|\bc0\b|\bzero\b/, 'c0'],
  [/\bcover 2\b|\bc2\b/, 'c2'], [/\bcover 3 buzz\b|\bbuzz\b/, 'c3b'], [/\bcover 3( sky)?\b|\bc3\b|\bsky\b/, 'c3s'],
  [/\bquarters\b|\bcover 4\b|\bc4\b/, 'c4'], [/\bcover 6\b|\bc6\b/, 'c6'],
]
const PRESSURE_KEYS: [RegExp, string][] = [
  [/\bfire( zone)?\b/, 'fire'], [/\bmike\b/, 'mike'], [/\bwill\b/, 'will'], [/\bcorner( blitz)?\b|\bcat\b/, 'corner'],
  [/\btwist\b|\bt-?e\b/, 'te-twist'], [/\bslant (strong|rt|weak|lt)\b|\bslant\b/, 'slant-s'],
]

const words = (t: string) => t.split(' ')

function findFormation(t: string): { id: string; rest: string } | null {
  const w = words(t)
  for (const k of FORMATION_KEYS) if (k.words.every((x) => w.includes(x))) {
    return { id: k.id, rest: w.filter((x) => !k.words.includes(x)).join(' ') }
  }
  return null
}

function findConcept(t: string): string | null {
  const w = words(t)
  // the last concept word wins ("power boot" is a boot), but a run concept beats a pass one only if it is last
  let best: { c: string; i: number } | null = null
  for (const [c, tok] of Object.entries(CONCEPT_TOKENS)) {
    const i = w.lastIndexOf(tok)
    if (i >= 0 && (!best || i > best.i)) best = { c, i }
  }
  return best?.c ?? null
}

/** Leading call number: "12 ", "12. ", "#12 ", "12) ", "12," or "12 -". */
function splitNumber(line: string): { n?: number; text: string } {
  const m = line.match(/^\s*#?(\d{1,3})\s*[.):,\-–]?\s+(.*)$/)
  if (m && !/^(-?\d|x\d)/.test(m[2])) return { n: Number(m[1]), text: m[2] }
  return { text: line }
}

export function parseCall(raw: string): ParsedCall | null {
  const line = raw.replace(/\t/g, ' ').trim()
  if (!line) return null
  const { n, text } = splitNumber(line)
  const t = normalize(text)
  const callNumber = n

  // ---- defense: a front or a coverage name
  const front = FRONT_KEYS.find(([re]) => re.test(t))?.[1]
  const cover = COVER_KEYS.find(([re]) => re.test(t))?.[1]
  const off = findFormation(t)
  const pressure = PRESSURE_KEYS.find(([re]) => re.test(t))?.[1]
  if ((front || cover || (pressure && !findConcept(t))) && !off) {
    const call: DefenseCall = {
      front: front ?? '43-over', coverage: cover ?? 'c3s',
      pressure: pressure ?? 'none',
    }
    const p = PRESSURES.find((x) => x.id === call.pressure)
    if (p?.forces && !cover) call.coverage = p.forces
    const play = { ...buildDefense(call), name: text.trim() || buildDefense(call).name }
    const filled = [!front && FRONTS.find((f) => f.id === call.front)?.name, !cover && COVERAGES.find((c) => c.id === call.coverage)?.name].filter(Boolean)
    return { kind: 'play', line, callNumber, play, ...(filled.length ? { note: `Assumed ${filled.join(' and ')}` } : {}) }
  }

  // ---- offense
  if (!off) return { kind: 'unknown', line, callNumber, note: "Couldn't find a formation in this call" }
  const w = words(off.rest)
  const dirs = w.filter((x) => x === 'rt' || x === 'lt')
  const handed = HANDED.has(off.id)
  // Handed formation: the first side word is the formation's strength, a second one is the run's direction.
  const strength: 'rt' | 'lt' = handed && dirs[0] ? dirs[0] as 'rt' | 'lt' : 'rt'
  const runDirWord = handed ? dirs[1] : dirs[0]
  const concept = findConcept(off.rest)
  const fm = formationById(off.id)!

  const named = (p: LibPlay): LibPlay => ({ ...p, name: text.trim(), tags: p.tags.filter((x) => x !== 'library') })

  if (!concept) {
    const players = fm.players()
    let play: LibPlay = {
      name: text.trim(), side: 'O', formation: fm.name, tags: [], players, ballPath: [{ from: 'C', to: 'QB', t: 0, kind: 'snap' }],
    }
    if (strength === 'lt') play = mirrorPlay(play as Play)
    return { kind: 'formation', line, callNumber, play: { ...play, name: text.trim() }, note: `${strength === 'lt' ? play.formation : fm.name} set. Concept not recognized: draw the routes` }
  }

  const isRun = RUNS.has(concept)
  // Run direction relative to the formation as built (strength right): "to the strength" unless told otherwise.
  const wantDir: 'R' | 'L' = runDirWord ? (runDirWord === 'rt' ? 'R' : 'L') : strength === 'lt' ? 'L' : 'R'
  // A left-handed call is built right-handed and flipped, so ask the builder for the mirrored direction.
  const buildDir: 'R' | 'L' = strength === 'lt' ? (wantDir === 'R' ? 'L' : 'R') : wantDir
  let play = buildOffense(off.id, concept, isRun ? buildDir : 'R')
  if (!play) return { kind: 'unknown', line, callNumber, note: `${concept} doesn't fit ${fm.name}` }
  if (strength === 'lt') play = { ...mirrorPlay({ ...play, id: '', createdAt: 0, updatedAt: 0 }) }
  const { id: _i, createdAt: _c, updatedAt: _u, ...rest } = play as Play
  return { kind: 'play', line, callNumber, play: named(rest) }
}

/** Split pasted text (one call per line; also tolerates commas or semicolons between calls when there are no line breaks). */
export function splitCalls(text: string): string[] {
  const lines = text.split(/\r?\n/).map((l) => l.trim()).filter(Boolean)
  if (lines.length === 1 && /[;|]/.test(lines[0])) return lines[0].split(/[;|]/).map((x) => x.trim()).filter(Boolean)
  return lines
}

export const KNOWN_FORMATIONS = LIB_FORMATIONS.map((f) => f.name)
export const KNOWN_CONCEPTS = Object.keys(CONCEPT_TOKENS)
