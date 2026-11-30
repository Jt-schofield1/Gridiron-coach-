/**
 * The single source of truth for a play. The 2D editor, 3D simulation,
 * wristband/PDF export, film tagging and depth chart assignments all read this.
 *
 * Coordinates are in YARDS, relative to the ball at the snap:
 *   x: lateral, -26.67 (left sideline, offense's view) .. +26.67 (right sideline)
 *   y: downfield for the offense. Line of scrimmage = 0, offense backfield is negative.
 */
export type Vec = { x: number; y: number }

export type Side = 'O' | 'D' | 'ST'

export type ActionKind = 'route' | 'block' | 'motion' | 'run' | 'pass' | 'handoff' | 'blitz' | 'zone' | 'man'

export interface Action {
  kind: ActionKind
  /** Path points AFTER the start position, in absolute field yards. */
  path: Vec[]
  /** 'sharp' = cuts at each point, 'curve' = smooth Catmull-Rom. */
  style?: 'sharp' | 'curve'
  /** seconds after snap the action starts (motion uses negative = pre-snap) */
  t0?: number
  /** yards per second; defaults by position */
  speed?: number
  /** For man coverage: id of the player covered. For handoff/pass: target id. */
  target?: string
  /** For zone: zone label like 'deep 1/3', 'flat', 'hook'. */
  label?: string
}

export interface PlayPlayer {
  id: string
  /** Position slot like QB, RB, X, Z, Y, LT, LG, C, RG, RT, DE, DT, MLB, CB, FS... */
  pos: string
  team: 'O' | 'D'
  at: Vec
  actions: Action[]
  /** Optional: assigned key/read notes shown in quizzes. */
  note?: string
}

export interface Play {
  id: string
  name: string // e.g. "Gun Trips Rt Jet 34 Power"
  side: Side
  formation: string // e.g. "Gun Trips Rt"
  concept?: string // e.g. "Power", "Mesh", "Cover 3"
  type?: 'run' | 'pass' | 'rpo' | 'screen' | 'coverage' | 'pressure' | 'kick'
  tags: string[]
  /** wristband number / call number */
  callNumber?: number
  players: PlayPlayer[]
  /** Ball carrier / pass target id for sim. */
  ballPath?: { from: string; to: string; t: number; kind: 'handoff' | 'pass' | 'pitch' | 'snap' }[]
  notes?: string
  createdAt: number
  updatedAt: number
  /** id of a linked opposing look used for 3D sims (defense vs offense). */
  vs?: string
}

export const FIELD = { width: 53.333, length: 120, hash: 6.167 /* college/HS hash from center ~ */ }

export function defaultSpeed(pos: string): number {
  const p = pos.toUpperCase()
  if (['LT', 'LG', 'C', 'RG', 'RT', 'T', 'G', 'DT', 'NT', 'DE'].includes(p)) return 5.5
  if (['QB', 'TE', 'Y', 'MLB', 'LB', 'ILB', 'OLB', 'WLB', 'SLB', 'FB'].includes(p)) return 6.5
  return 7.5 // skill: WR, RB, CB, S
}
