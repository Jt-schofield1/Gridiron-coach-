/**
 * Scouting vocabulary: the extra things a coach tags on an opponent's play,
 * with the words a coach uses for them. Pure data, no React.
 */

/** Personnel group: backs then tight ends ("21" = 2 backs, 1 TE). */
export type Personnel = '10' | '11' | '12' | '13' | '20' | '21' | '22' | '23' | '00' | '01' | '02'
export const PERSONNEL: Personnel[] = ['11', '12', '10', '21', '20', '22', '13', '23', '01', '00', '02']
export const isPersonnel = (s: string): s is Personnel => (PERSONNEL as string[]).includes(s)

export type MotionKind = 'none' | 'jet' | 'orbit' | 'shift' | 'across' | 'return'
export const MOTIONS: MotionKind[] = ['none', 'jet', 'orbit', 'across', 'return', 'shift']
export const MOTION_LABEL: Record<MotionKind, string> = { none: 'None', jet: 'Jet', orbit: 'Orbit', shift: 'Shift', across: 'Across', return: 'Return' }

/** Where the backs line up. Sided values are from the offense's view. */
export type Backfield = 'gun-l' | 'gun-r' | 'pistol' | 'under' | 'i' | 'offset-l' | 'offset-r' | 'split' | 'empty'
export const BACKFIELDS: Backfield[] = ['gun-l', 'gun-r', 'pistol', 'under', 'i', 'offset-l', 'offset-r', 'split', 'empty']
export const BACKFIELD_LABEL: Record<Backfield, string> = {
  'gun-l': 'Gun, back left', 'gun-r': 'Gun, back right', pistol: 'Pistol', under: 'Under, one back', i: 'I',
  'offset-l': 'Offset I left', 'offset-r': 'Offset I right', split: 'Split backs', empty: 'Empty',
}
/** Short labels for compact controls. */
export const BACKFIELD_SHORT: Record<Backfield, string> = {
  'gun-l': 'Gun L', 'gun-r': 'Gun R', pistol: 'Pistol', under: 'Under', i: 'I', 'offset-l': 'Off I L', 'offset-r': 'Off I R', split: 'Split', empty: 'Empty',
}
/** The side a lone offset back is aligned to, if any. */
export function backSide(b: Backfield | undefined): 'L' | 'R' | null {
  if (b === 'gun-l' || b === 'offset-l') return 'L'
  if (b === 'gun-r' || b === 'offset-r') return 'R'
  return null
}

export type Concept =
  | 'inside-zone' | 'outside-zone' | 'power' | 'counter' | 'trap' | 'draw' | 'qb-run'
  | 'screen' | 'quick' | 'dropback' | 'play-action' | 'rpo' | 'option'
export const RUN_CONCEPTS: Concept[] = ['inside-zone', 'outside-zone', 'power', 'counter', 'trap', 'draw', 'qb-run', 'option']
export const PASS_CONCEPTS: Concept[] = ['quick', 'dropback', 'play-action', 'screen', 'rpo']
export const CONCEPTS: Concept[] = [...RUN_CONCEPTS, ...PASS_CONCEPTS]
export const CONCEPT_LABEL: Record<Concept, string> = {
  'inside-zone': 'Inside zone', 'outside-zone': 'Outside zone', power: 'Power', counter: 'Counter', trap: 'Trap', draw: 'Draw',
  'qb-run': 'QB run', screen: 'Screen', quick: 'Quick game', dropback: 'Dropback', 'play-action': 'Play action', rpo: 'RPO', option: 'Option',
}
/** The play type a concept implies, so picking a concept also fills run/pass. */
export const CONCEPT_TYPE: Record<Concept, 'run' | 'pass' | 'screen' | 'rpo'> = {
  'inside-zone': 'run', 'outside-zone': 'run', power: 'run', counter: 'run', trap: 'run', draw: 'run', 'qb-run': 'run', option: 'run',
  screen: 'screen', quick: 'pass', dropback: 'pass', 'play-action': 'pass', rpo: 'rpo',
}

export type FieldZone = 'backed-up' | 'own' | 'midfield' | 'plus' | 'red' | 'goal'
export const FIELD_ZONES: FieldZone[] = ['backed-up', 'own', 'midfield', 'plus', 'red', 'goal']
export const FIELD_ZONE_LABEL: Record<FieldZone, string> = {
  'backed-up': 'Backed up', own: 'Own territory', midfield: 'Midfield', plus: 'Plus territory', red: 'Red zone', goal: 'Goal line',
}
export const FIELD_ZONE_RANGE: Record<FieldZone, string> = {
  'backed-up': 'Own 1 to 10', own: 'Own 11 to 39', midfield: 'Own 40 to opp 40', plus: 'Opp 39 to 21', red: 'Opp 20 to 6', goal: 'Opp 5 to 1',
}

/** Field zone from yards-from-own-goal (1..99). */
export function fieldZone(yardLine: number | undefined): FieldZone | undefined {
  if (yardLine === undefined || !Number.isFinite(yardLine)) return undefined
  const y = Math.round(yardLine)
  if (y <= 10) return 'backed-up'
  if (y < 40) return 'own'
  if (y <= 60) return 'midfield'
  if (y < 80) return 'plus'
  if (y < 95) return 'red'
  return 'goal'
}

export type Side = 'L' | 'R'
export const SIDE_LABEL: Record<Side, string> = { L: 'Left', R: 'Right' }
