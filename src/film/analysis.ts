/**
 * Glue between the engine (src/film/ai) and the film room's stored records.
 * Pure functions: no React, no Dexie. Tested in analysis.test.ts.
 */
import type { Play } from '../playbook/model'
import { FieldCalibration, HASH_FROM_CENTER, landmark, toPlayCoords, type Landmark } from './ai/homography'
import { toFieldTracks, type AnalysisResult, type SegmentResult } from './ai/pipeline'
import { reconstructPlay } from './ai/reconstruct'
import { bucketOf, type TaggedPlay } from './ai/tendencies'
import type { FieldPoint } from './ai/types'
import { inferAlignment, inferMotion } from './scout/infer'
import { hashFromBall, PLAYTYPE_LABEL, yardLineFromBall, type Calibration, type Film, type FilmPlay, type Suggestion } from './model'

// ------------------------------------------------------------------ calibration

export interface CalPoint {
  key: string
  yard: number
  where: Landmark
  /** what the coach is told to tap */
  label: string
}

/** Yard line (0..100 from the left goal line as filmed) -> what's painted on the field. */
export function yardName(y: number): string {
  if (y === 50) return '50'
  if (y === 0 || y === 100) return 'goal line'
  return `${y < 50 ? 'left' : 'right'} ${y < 50 ? y : 100 - y}`
}

/**
 * The four taps we ask for: two yard lines x both hashes. Far hash is the one
 * away from the camera (field x < 0), near hash is closer (x > 0).
 */
export function calibrationPlan(leftYard: number, rightYard: number): CalPoint[] {
  const num = (y: number) => (y === 50 ? '50' : `${y < 50 ? y : 100 - y}`)
  return [
    { key: 'lf', yard: leftYard, where: 'leftHash', label: `${num(leftYard)} yard line at the far hash` },
    { key: 'ln', yard: leftYard, where: 'rightHash', label: `${num(leftYard)} yard line at the near hash` },
    { key: 'rf', yard: rightYard, where: 'leftHash', label: `${num(rightYard)} yard line at the far hash` },
    { key: 'rn', yard: rightYard, where: 'rightHash', label: `${num(rightYard)} yard line at the near hash` },
  ]
}

export function fieldPointsFor(plan: CalPoint[], spec: Calibration['hashSpec']): FieldPoint[] {
  return plan.map((p) => landmark(p.yard, p.where, HASH_FROM_CENTER[spec]))
}

/** Taps (0..1) -> engine calibration in a given pixel space. Throws on degenerate taps. */
export function toFieldCalibration(c: Pick<Calibration, 'taps' | 'field'>, size: { width: number; height: number }): FieldCalibration {
  return new FieldCalibration(c.taps.map((t) => ({ x: t.u * size.width, y: t.v * size.height })), c.field)
}

/**
 * Sanity check taps before saving: the homography must fit, the four points
 * must not be collinear, and every tap must map back near where it was placed.
 * Returns a coach-readable problem, or null if fine.
 */
export function checkTaps(taps: { u: number; v: number }[], field: FieldPoint[]): string | null {
  if (taps.length < 4) return 'Tap all four points.'
  // A painted rectangle seen in perspective is still a convex quad; a crossed one means two taps are swapped.
  if (!convex([taps[0], taps[1], taps[3], taps[2]])) return 'Two of the points look swapped. Check the far and near hash on each yard line.'
  const area = Math.abs(polyArea(taps))
  if (area < 0.002) return 'The points are too close together or in a line. Use two yard lines that are far apart.'
  try {
    const cal = new FieldCalibration(taps.map((t) => ({ x: t.u * 1000, y: t.v * 1000 })), field)
    if (!Number.isFinite(cal.error) || cal.error > 1.5) return 'Those taps don’t line up with a flat field. Check that each point is on the right yard line and hash.'
    return null
  } catch {
    return 'Those taps can’t be turned into a field map. Try two yard lines farther apart.'
  }
}

function convex(q: { u: number; v: number }[]): boolean {
  let sign = 0
  for (let i = 0; i < q.length; i++) {
    const a = q[i]
    const b = q[(i + 1) % q.length]
    const c = q[(i + 2) % q.length]
    const z = (b.u - a.u) * (c.v - b.v) - (b.v - a.v) * (c.u - b.u)
    if (Math.abs(z) < 1e-9) continue
    if (sign === 0) sign = Math.sign(z)
    else if (Math.sign(z) !== sign) return false
  }
  return true
}

function polyArea(p: { u: number; v: number }[]): number {
  // quad in tap order lf, ln, rn, rf (a simple loop)
  const q = [p[0], p[1], p[3], p[2]]
  let s = 0
  for (let i = 0; i < q.length; i++) {
    const a = q[i]
    const b = q[(i + 1) % q.length]
    s += a.u * b.v - b.u * a.v
  }
  return s / 2
}

// ------------------------------------------------------------------ breakdown -> records

export function playsFromAnalysis(filmId: string, r: AnalysisResult, now = Date.now(), id: () => string = () => crypto.randomUUID()): FilmPlay[] {
  return r.segments.map((s, index) => ({
    id: id(),
    filmId,
    index,
    segment: s.segment,
    trace: { frameSize: s.frameSize, teams: s.teams.labels, histories: s.histories },
    tags: {},
    drawings: [],
    updatedAt: now,
  }))
}

/**
 * Engine suggestion for one play. Needs a calibration (field map); without
 * one there is nothing to measure formations against.
 */
export function suggest(play: Pick<FilmPlay, 'segment' | 'trace'>, cal: Calibration | undefined, playbook: Pick<Play, 'id' | 'formation' | 'side' | 'players' | 'tags'>[] = []): Suggestion | undefined {
  if (!cal || !play.trace || !play.trace.histories.length) return undefined
  const fc = toFieldCalibration(cal, play.trace.frameSize)
  const seg: SegmentResult = {
    segment: play.segment,
    frames: [],
    histories: play.trace.histories,
    teams: { labels: play.trace.teams, centers: [], separation: 0 },
    frameSize: play.trace.frameSize,
  }
  try {
    const tracks = toFieldTracks(seg, fc)
    const rec = reconstructPlay(tracks, {
      snapTime: play.segment.snapTime,
      endTime: play.segment.end,
      playbook: playbook.filter((p) => !p.tags.includes('from-film')),
    })
    const f = rec.formations[0]
    const d = rec.fronts[0]
    // Pre-snap reads: from the offense's spots at the snap and its tracks before it.
    const offense = rec.offense.players.filter((p) => p.team === 'O')
    const center = offense.find((p) => p.id === 'C')?.at
    const align = inferAlignment(offense.map((p) => p.at), center)
    const cx = center?.x ?? 0
    const motion = inferMotion(
      tracks.filter((t) => t.team === rec.offenseTeam).map((t) => t.pts.map((s) => {
        const v = toPlayCoords(s.p, rec.ball, rec.attack)
        return { t: s.t, p: { x: v.x - cx, y: v.y } }
      })),
      play.segment.snapTime,
    )
    return {
      formation: f ? { name: f.name, confidence: f.confidence, fit: f.fit } : undefined,
      alternatives: rec.formations.slice(1, 4).map((m) => ({ name: m.name, confidence: m.confidence })),
      front: d ? { name: d.name, confidence: d.confidence } : undefined,
      playType: { type: rec.runPass.type, confidence: rec.runPass.confidence },
      hash: hashFromBall(rec.ball.x, rec.attack, HASH_FROM_CENTER[cal.hashSpec]),
      yardLine: yardLineFromBall(rec.ball.y, rec.attack),
      personnel: align.personnel,
      strength: align.strength,
      backfield: align.backfield,
      motion: motion ?? undefined,
      warnings: rec.warnings,
      play: rec.offense,
    }
  } catch (e) {
    return { warnings: [e instanceof Error ? e.message : String(e)] }
  }
}

// ------------------------------------------------------------------ outputs

/** Coach-tagged plays only (AI suggestions never count until confirmed). */
export function toTagged(plays: Pick<FilmPlay, 'tags'>[]): TaggedPlay[] {
  const out: TaggedPlay[] = []
  for (const { tags: t } of plays) {
    if (!t.down || t.distance === undefined || !t.playType) continue
    out.push({ down: t.down, distance: t.distance, hash: t.hash, formation: t.formation, playType: t.playType, direction: t.direction, gain: t.gain, result: t.result })
  }
  return out
}

/** Reconstructed play -> a playbook play the coach can animate and edit. */
export function toPlaybookPlay(fp: FilmPlay, film: Pick<Film, 'opponent' | 'date'>, newId: string, now = Date.now()): Play | null {
  const src = fp.suggestion?.play
  if (!src) return null
  const formation = fp.tags.formation ?? src.formation
  const type = fp.tags.playType ?? src.type
  const kind = type && type in PLAYTYPE_LABEL ? PLAYTYPE_LABEL[type as keyof typeof PLAYTYPE_LABEL] : ''
  const who = film.opponent.trim() || 'Film'
  return {
    ...src,
    id: newId,
    name: `${who} ${formation}${kind ? ` ${kind}` : ''} (play ${fp.index + 1})`,
    formation,
    type: type === 'run' || type === 'pass' || type === 'rpo' || type === 'screen' ? type : src.type,
    tags: [...new Set(['from-film', ...(film.opponent.trim() ? [film.opponent.trim()] : [])])],
    notes: `Rebuilt from film (${film.date}, play ${fp.index + 1}). Player spots and paths come from tracking: check them before teaching from it.`,
    vs: undefined,
    createdAt: now,
    updatedAt: now,
  }
}

const ORD = ['', '1st', '2nd', '3rd', '4th']
/** Most-used formation in each down & distance group, keyed like tendencies() ("3rd & long"). */
export function topFormationBySituation(plays: TaggedPlay[]): Map<string, string> {
  const counts = new Map<string, Map<string, number>>()
  for (const p of plays) {
    if (!p.formation) continue
    const k = `${ORD[p.down]} & ${bucketOf(p.distance)}`
    const m = counts.get(k) ?? new Map<string, number>()
    m.set(p.formation, (m.get(p.formation) ?? 0) + 1)
    counts.set(k, m)
  }
  const out = new Map<string, string>()
  for (const [k, m] of counts) out.set(k, [...m].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))[0][0])
  return out
}
