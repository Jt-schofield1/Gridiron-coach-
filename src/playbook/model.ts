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
  // ---- optional rule data (all optional: plays without it behave as before) ----
  /** Blocking technique for kind 'block'. The path is the footwork / landmark; the target is found by rule. */
  block?: BlockKind
  /** Play side for zone / reach / down / pull rules (the side the play goes to). */
  dir?: 'L' | 'R'
  /** Combo / double-team partner (player id). */
  partner?: string
  /** Combo: this blocker climbs to the second level (the other one keeps the down lineman). */
  climb?: boolean
  /** Pull: what the puller does at the hole. kick = kick out the end man on the line, wrap = turn up for the play-side backer. */
  finish?: 'kick' | 'wrap' | 'lead'
  /** Play-action / option: the player this one fakes to (QB) or reads (option). */
  fake?: string
  /** One-tap preset this action was made from (src/playbook/quick.ts), so its depth can be stepped. Dropped when the path is reshaped by hand. */
  preset?: { id: string; depth?: number }
}

/** Blocking techniques understood by the 3D sim (src/sim3d/blocking.ts). */
export type BlockKind = 'drive' | 'reach' | 'down' | 'pull' | 'trap' | 'kick' | 'combo' | 'double' | 'pass' | 'cut' | 'zone' | 'lead' | 'arc' | 'wham'

export type GapLetter = 'A' | 'B' | 'C' | 'D'
/** S = toward the formation strength, W = away from it. */
export type StrengthSide = 'S' | 'W'

/**
 * Where a defender lines up, relative to the offense's formation (resolved at the snap by
 * src/playbook/library/align.ts, so the same call fits any formation).
 */
export type DefAlign =
  /** defensive line technique (0 head-up C, 1 C/G shade, 2i, 2, 3, 4i, 4, 5, 6 head-up TE, 7, 9) */
  | { kind: 'tech'; tech: string; side: StrengthSide; depth?: number }
  /** second-level spot over a gap or a lineman */
  | { kind: 'box'; over: 'C' | 'G' | 'T' | 'TE' | 'A' | 'B' | 'C-gap'; side: StrengthSide | 'M'; depth: number }
  /** on a receiver counted from the outside (#1, #2, #3) to a side */
  | { kind: 'rec'; side: StrengthSide; n: 1 | 2 | 3; lev: 'in' | 'out' | 'head'; depth: number; off?: number }
  /** apex: split the difference between the end man on the line and #2 */
  | { kind: 'apex'; side: StrengthSide; depth: number }
  /** deep safety: M = middle of the field, S/W = over the hash to that side */
  | { kind: 'deep'; spot: 'M' | StrengthSide; depth: number }

/** Pass-coverage / rush job of a defender (after the snap). */
export type DefJob =
  | { kind: 'rush'; gap: GapLetter; side: StrengthSide; contain?: boolean; stunt?: { gap: GapLetter; side: StrengthSide; delay: number } }
  | { kind: 'blitz'; gap: GapLetter; side: StrengthSide; delay?: number }
  | { kind: 'zone'; zone: ZoneRule; side?: StrengthSide | 'M' }
  | { kind: 'man'; n: 1 | 2 | 3 | 'back'; side: StrengthSide; tech?: 'press' | 'off' | 'trail' }
  | { kind: 'spy' }

/** Zone rules with their pattern-match behaviour (see src/sim3d/defense.ts). */
export type ZoneRule =
  | 'deep3' | 'deepMid' | 'half' | 'quarter' | 'quarterSafety' | 'curlFlat' | 'hookCurl' | 'hole' | 'flat' | 'tampa' | 'robber'

/** Run fit: the gap a defender owns against the run, and how he plays a puller. */
export interface RunFit {
  gap: GapLetter | 'force' | 'alley' | 'cutback' | 'deep'
  side: StrengthSide
  /** vs a kick-out / pulling lineman: spill (wrong-arm, ball bounces) or squeeze (box, ball stays inside) */
  vsPull?: 'spill' | 'squeeze'
}

/** A defender's rule card. Stored on defensive library plays; editable by the coach. */
export interface DefRule {
  align: DefAlign
  job: DefJob
  fit: RunFit
  /** short role label shown in the UI, e.g. 'Mike', 'Force', 'Deep 1/3' */
  role?: string
}

/** The call a defensive library play was generated from. */
export interface DefenseCall {
  front: string
  coverage: string
  pressure: string
  /** re-align every defender by rule against the actual offense at the snap (default true) */
  autoAlign?: boolean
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
  /** Defense only: alignment / coverage / run-fit rules the sim executes (optional). */
  rule?: DefRule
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
  /** `reads` (passes only): the QB's progression, in order (ids). He looks at each in turn from the drawn
   * throw time and throws to the first one that is open; `to` is the primary. Without it he throws to `to`. */
  ballPath?: { from: string; to: string; t: number; kind: 'handoff' | 'pass' | 'pitch' | 'snap'; reads?: string[] }[]
  notes?: string
  createdAt: number
  updatedAt: number
  /** id of a linked opposing look used for 3D sims (defense vs offense). */
  vs?: string
  /** Defense only: the front / coverage / pressure this play was built from (rules on each player). */
  call?: DefenseCall
  /** Library entry this play was cloned from (src/playbook/library). */
  libraryId?: string
  /** Spin-offs: the play this one is a variation of (always the family's base play, never another variation). */
  parentId?: string
}

export const FIELD = { width: 53.333, length: 120, hash: 6.167 /* college/HS hash from center ~ */ }

export function defaultSpeed(pos: string): number {
  const p = pos.toUpperCase()
  if (['LT', 'LG', 'C', 'RG', 'RT', 'T', 'G', 'DT', 'NT', 'DE'].includes(p)) return 5.5
  if (['QB', 'TE', 'Y', 'MLB', 'LB', 'ILB', 'OLB', 'WLB', 'SLB', 'FB'].includes(p)) return 6.5
  return 7.5 // skill: WR, RB, CB, S
}
