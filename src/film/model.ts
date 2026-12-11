/**
 * Film room data model. Films and their plays live in Dexie (src/data/db.ts).
 * Video bytes never leave the device: a FileSystemFileHandle (Chrome/Edge),
 * a copy in the origin-private file system (iPad Safari), or, as a last
 * resort, a Blob in IndexedDB.
 */
import type { Level } from '../data/types'
import type { PlayField } from './ai/fieldreg'
import type { Play } from '../playbook/model'
import type { Hash, PlayKind } from './ai/tendencies'
import type { FieldPoint, PlaySegment, TeamLabel, TrackHistory } from './ai/types'
import type { Backfield, Concept, MotionKind, Personnel, Side } from './scout/vocab'

export type FilmType = 'game' | 'practice' | 'scout'

export type FilmMedia =
  | { kind: 'handle'; handle: FileSystemFileHandle; name: string; size: number }
  | { kind: 'opfs'; path: string; name: string; size: number }
  | { kind: 'idb'; name: string; size: number }

/**
 * Legacy film-wide field setup from four coach taps (films set up before automatic
 * registration). Still honoured for plays whose automatic fit is weak.
 * Coach taps, stored in normalised video coordinates (0..1) so they work at any frame size.
 */
export interface Calibration {
  taps: { u: number; v: number }[]
  field: FieldPoint[]
  labels: string[]
  hashSpec: 'hs' | 'college' | 'nfl'
  /** frame time the taps were made on */
  t: number
  /** mean reprojection error in yards */
  error: number
  at: number
}

export interface Film {
  id: string
  opponent: string
  /** ISO yyyy-mm-dd */
  date: string
  type: FilmType
  level: Level
  media: FilmMedia
  duration?: number
  width?: number
  height?: number
  calibration?: Calibration
  /** things worth knowing about the video itself (vertical, very long, low resolution) */
  notes?: string[]
  /** the drop-in pipeline's state for this film (queued, running, failed with a reason) */
  job?: FilmJob
  /** last breakdown run */
  analysis?: { at: number; backend: string; basic: boolean; plays: number; seconds: number; /** detector tier used (models.ts TierId) */ tier?: string; /** mean detector time per sampled frame */ msPerFrame?: number; /** plays whose field lines were found automatically */ fieldFound?: number }
  createdAt: number
}

export type JobStage = 'loading' | 'model' | 'motion' | 'detect' | 'saving'

/** Background breakdown job, persisted so it survives a reload. */
export interface FilmJob {
  state: 'queued' | 'running' | 'failed'
  stage?: JobStage
  /** 0..1 */
  progress?: number
  /** coach-readable reason, and what to do about it */
  error?: string
  hint?: string
  /** 'retry' (try again), 'replace' (add the video again), 'none' */
  fix?: 'retry' | 'replace' | 'none'
  at: number
}

/** What the coach has entered (or confirmed from a suggestion). */
export interface PlayTags {
  down?: 1 | 2 | 3 | 4
  distance?: number
  hash?: Hash
  /** yards from the offense's own goal line (1..99) */
  yardLine?: number
  formation?: string
  playType?: PlayKind
  direction?: 'L' | 'M' | 'R'
  gain?: number
  result?: FilmResult
  /** linked playbook play id */
  playbookId?: string
  note?: string
  // Scouting detail. All optional: older records and quick tagging still work without them.
  personnel?: Personnel
  /** pre-snap motion; 'none' means the coach checked and there was none */
  motion?: MotionKind
  /** side the motion man was heading at the snap (offense's view) */
  motionTo?: Side
  backfield?: Backfield
  /** formation strength (offense's view) */
  strength?: Side
  concept?: Concept
}

export type FilmResult = 'first-down' | 'touchdown' | 'incomplete' | 'turnover' | 'penalty' | 'no-gain'

/** AI output for one play. Always a suggestion; never written into tags without the coach. */
export interface Suggestion {
  formation?: { name: string; confidence: number; fit: number }
  alternatives?: { name: string; confidence: number }[]
  front?: { name: string; confidence: number }
  playType?: { type: 'run' | 'pass'; confidence: number }
  hash?: Hash
  yardLine?: number
  personnel?: { code: Personnel; confidence: number; detail: string }
  strength?: { side: Side; confidence: number }
  backfield?: { set: Backfield; confidence: number }
  motion?: { kind: MotionKind; to?: Side; confidence: number; detail: string }
  warnings: string[]
  /** rebuilt offense (both teams in players) for the playbook: clean one-tap routes where the read was confident */
  play?: Play
  /** the play's concept as a coach would call it ("Smash", "Power"), from the routes / line footwork */
  concept?: { name: string; kind: 'run' | 'pass' | 'screen'; confidence: number; why: string; dir?: 'L' | 'R' }
  /** each receiver's route read (player id = play player id) */
  routes?: { player: string; route: string; label: string; family: string; depth?: number; confidence: number }[]
  /** share of offensive assignments rebuilt from a confident read (0..1) */
  coverage?: number
}

export interface Stroke {
  id: string
  tool: 'pen' | 'arrow' | 'circle'
  /** normalised 0..1 video coords */
  pts: { x: number; y: number }[]
  color: 'primary' | 'dark' | 'light'
  /** video time the drawing belongs to */
  t: number
}

export interface FilmPlay {
  id: string
  filmId: string
  index: number
  segment: PlaySegment
  /** raw tracking (analysed frame pixels) so suggestions can be recomputed after (re)calibration */
  trace?: { frameSize: { width: number; height: number }; teams: [number, TeamLabel][]; histories: TrackHistory[] }
  /** automatic field registration (or the coach's adjustment) in the trace's pixel space */
  field?: PlayField
  suggestion?: Suggestion
  tags: PlayTags
  drawings: Stroke[]
  savedPlayId?: string
  updatedAt: number
}

// ------------------------------------------------------------------ labels

const ORD = ['', '1st', '2nd', '3rd', '4th']
export function downDistance(t: Pick<PlayTags, 'down' | 'distance'>): string | null {
  if (!t.down) return null
  if (t.distance === undefined) return ORD[t.down]
  return `${ORD[t.down]} & ${t.distance === 0 ? 'goal' : t.distance}`
}

export function fieldPosLabel(yardLine?: number): string | null {
  if (yardLine === undefined) return null
  const y = Math.round(yardLine)
  if (y === 50) return 'Midfield'
  return y < 50 ? `Own ${y}` : `Opp ${100 - y}`
}

export const HASH_LABEL: Record<Hash, string> = { L: 'Left hash', M: 'Middle', R: 'Right hash' }

export function gainLabel(g?: number): string | null {
  if (g === undefined) return null
  return g > 0 ? `+${g}` : `${g}`
}

export const RESULT_LABEL: Record<FilmResult, string> = {
  'first-down': 'First down', touchdown: 'Touchdown', incomplete: 'Incomplete', turnover: 'Turnover', penalty: 'Penalty', 'no-gain': 'No gain',
}

export const PLAYTYPE_LABEL: Record<PlayKind, string> = { run: 'Run', pass: 'Pass', rpo: 'RPO', screen: 'Screen', kick: 'Kick', other: 'Other' }

export const TYPE_LABEL: Record<FilmType, string> = { game: 'Game', practice: 'Practice', scout: 'Scout' }

export function confidenceWord(c: number): string {
  return c >= 0.6 ? 'strong match' : c >= 0.35 ? 'likely' : 'rough guess'
}

/**
 * Words for a play / concept read. Deliberately modest: on film-like tracking a read at 0.6+ is right
 * about 3 times in 4 (src/film/ai/concepts.test.ts), so nothing here says "strong".
 */
export function readWord(c: number): string {
  return c >= 0.6 ? 'likely' : c >= 0.4 ? 'possible' : 'check it'
}

/** "Hawks", "Practice 11/24": what to call a film in lists. */
export function filmTitle(f: Pick<Film, 'opponent' | 'type' | 'date'>): string {
  if (f.opponent.trim()) return f.type === 'practice' ? f.opponent : `vs ${f.opponent}`
  return `${f.type === 'practice' ? 'Practice' : 'Film'} ${shortDate(f.date)}`
}

export function shortDate(iso: string): string {
  const [y, m, d] = iso.split('-').map(Number)
  if (!y || !m || !d) return iso
  return new Date(y, m - 1, d).toLocaleDateString(undefined, { month: 'short', day: 'numeric', year: 'numeric' })
}

export const isoDate = (ms: number) => {
  const d = new Date(ms)
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
}

export function clock(s: number): string {
  if (!Number.isFinite(s)) return '0:00'
  const m = Math.floor(s / 60)
  return `${m}:${String(Math.floor(s % 60)).padStart(2, '0')}`
}

// ------------------------------------------------------------------ situation logic

/**
 * Next play's down & distance from this play's tags (coach-entered, not AI).
 * Returns null when there isn't enough information or the drive ended.
 */
export function nextSituation(t: PlayTags): Pick<PlayTags, 'down' | 'distance' | 'yardLine'> | null {
  if (!t.down || t.distance === undefined) return null
  if (t.result === 'touchdown' || t.result === 'turnover' || t.result === 'penalty') return null
  const gain = t.result === 'incomplete' ? 0 : t.gain
  if (gain === undefined) return null
  const yardLine = t.yardLine !== undefined ? clamp(t.yardLine + gain, 1, 99) : undefined
  const toGoal = yardLine !== undefined ? 100 - yardLine : Infinity
  if (gain >= t.distance || t.result === 'first-down') {
    return { down: 1, distance: toGoal <= 10 ? 0 : 10, yardLine }
  }
  if (t.down === 4) return null
  return { down: (t.down + 1) as 2 | 3 | 4, distance: t.distance - gain, yardLine }
}

/** Hash from the offense's point of view, from the ball's lateral field x. */
export function hashFromBall(ballX: number, attack: 1 | -1, hashYd: number): Hash {
  const x = attack * ballX
  if (x > hashYd * 0.5) return 'R'
  if (x < -hashYd * 0.5) return 'L'
  return 'M'
}

/** Field y (0..100 from the left goal line as filmed) -> yards from the offense's own goal line. */
export function yardLineFromBall(ballY: number, attack: 1 | -1): number {
  return clamp(Math.round(attack === 1 ? ballY : 100 - ballY), 1, 99)
}

export const clamp = (v: number, a: number, b: number) => Math.min(b, Math.max(a, v))

/** How complete a play's tagging is: the four things tendencies need. */
export function isTagged(t: PlayTags): boolean {
  return !!t.down && t.distance !== undefined && !!t.playType
}
