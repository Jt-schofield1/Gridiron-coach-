export type Level = 'middle' | 'freshman' | 'jv' | 'varsity'
export type StaffRole = 'head' | 'oc' | 'dc' | 'stc' | 'position' | 'assistant' | 'player'
export type Side = 'O' | 'D' | 'ST'

export interface Team {
  id: string
  school: string
  mascot: string
  levels: Level[]
  state?: string
  colors: string[] // up to 3 hex
  mode: 'light' | 'dark'
  offense: string // scheme id
  defense: string
  terminology: 'numbers' | 'words'
  coachName: string
  coachRole: StaffRole
  goals: string[]
  createdAt: number
  /** Cached buildTeamTheme output for `colors` + `mode`, so startup can skip the color math. */
  theme?: { key: string; vars: Record<string, string> }
}

export interface Staff {
  id: string
  name: string
  email?: string
  role: StaffRole
  positions?: string[]
  invited: boolean
}

export interface Player {
  id: string
  first: string
  last: string
  number?: number
  grade?: number
  positions: string[] // e.g. ['QB','S']
  level: Level
  height?: string
  weight?: number
  status: 'active' | 'injured' | 'out' | 'limited'
  note?: string
}

/** depth[side][slot] = ordered player ids */
export interface DepthChart {
  id: string
  name: string
  side: Side
  slots: { slot: string; playerIds: string[] }[]
  /**
   * Names for the listed players, filled in by cloud sync so that devices that can't
   * read the roster (players) can still show the depth chart.
   */
  names?: Record<string, { first: string; last: string; number?: number }>
}

export const LEVEL_ORDER: Level[] = ['middle', 'freshman', 'jv', 'varsity']
/** The top level a coach runs; used as the default view. */
export const topLevel = (levels: Level[]): Level => [...levels].sort((a, b) => LEVEL_ORDER.indexOf(b) - LEVEL_ORDER.indexOf(a))[0] ?? 'varsity'
