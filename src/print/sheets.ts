/**
 * What goes on the printed game-day sheets (depth chart, roster, call list). Pure, so the content
 * rules are tested without a browser; PrintPage only lays it out.
 */
import type { DepthChart, Level, Player, Side } from '../data/types'
import type { Play } from '../playbook/model'
import { assignCallNumbers } from '../playbook/layout'

// ---------------------------------------------------------------- names

/** "M. Hill": first initial + last name, what fits a sideline sheet. A one-word name prints whole. */
export function shortName(p: Pick<Player, 'first' | 'last'>): string {
  const first = p.first.trim(), last = p.last.trim()
  if (!last) return first
  if (!first) return last
  return `${first[0].toUpperCase()}. ${last}`
}

/** Availability in print: no color on a black-and-white printer, so a word. Empty when he's fine. */
export const STATUS_MARK: Record<Player['status'], string> = { active: '', limited: 'Limited', injured: 'Injured', out: 'Out' }

// ---------------------------------------------------------------- depth chart

export interface DepthCell { number?: number; name: string; status: Player['status'] }
export interface DepthLine { slot: string; players: DepthCell[] }
export interface DepthSection { side: Side; title: string; lines: DepthLine[]; deepest: number }

const SIDE_TITLE: Record<Side, string> = { O: 'Offense', D: 'Defense', ST: 'Special teams' }

/**
 * The level's charts as printable rows. Players who left the level or the roster drop off (as on
 * screen); `names` from cloud sync covers devices that can't read the roster. At least three deep
 * columns, so a coach can pencil in a third string.
 */
export function depthSections(charts: DepthChart[], players: Player[], level: Level): DepthSection[] {
  const byId = new Map(players.map((p) => [p.id, p]))
  return (['O', 'D', 'ST'] as Side[]).flatMap((side) => {
    const chart = charts.find((c) => c.side === side && c.id === `${side}-${level}`)
    if (!chart) return []
    const lines = chart.slots.map((s) => ({
      slot: s.slot,
      players: s.playerIds.flatMap((id): DepthCell[] => {
        const p = byId.get(id)
        if (p) return p.level === level ? [{ number: p.number, name: shortName(p), status: p.status }] : []
        const n = chart.names?.[id]
        return n ? [{ number: n.number, name: shortName(n), status: 'active' }] : []
      }),
    }))
    return [{ side, title: SIDE_TITLE[side], lines, deepest: Math.max(3, ...lines.map((l) => l.players.length)) }]
  })
}

// ---------------------------------------------------------------- roster

export type RosterSort = 'number' | 'name' | 'position'
export function rosterRows(players: Player[], level: Level | 'all', sort: RosterSort = 'number'): Player[] {
  const rows = players.filter((p) => level === 'all' || p.level === level)
  const byNum = (a: Player, b: Player) => (a.number ?? 999) - (b.number ?? 999)
  const byName = (a: Player, b: Player) => a.last.localeCompare(b.last) || a.first.localeCompare(b.first)
  return [...rows].sort(sort === 'name' ? byName : sort === 'position' ? (a, b) => (a.positions[0] ?? 'zz').localeCompare(b.positions[0] ?? 'zz') || byNum(a, b) : (a, b) => byNum(a, b) || byName(a, b))
}

// ---------------------------------------------------------------- call list

export interface CallGroup { key: string; title: string; calls: { n: number; name: string; formation: string }[] }

const GROUPS: { key: string; title: string; side: Side; types: (Play['type'] | 'other')[] }[] = [
  { key: 'run', title: 'Runs', side: 'O', types: ['run'] },
  { key: 'pass', title: 'Passes', side: 'O', types: ['pass', 'rpo'] },
  { key: 'screen', title: 'Screens', side: 'O', types: ['screen'] },
  { key: 'o-other', title: 'Other offense', side: 'O', types: ['other', 'coverage', 'pressure', 'kick'] },
  { key: 'coverage', title: 'Coverages', side: 'D', types: ['coverage', 'other', 'run', 'pass', 'rpo', 'screen', 'kick'] },
  { key: 'pressure', title: 'Pressures', side: 'D', types: ['pressure'] },
  { key: 'st', title: 'Special teams', side: 'ST', types: ['kick', 'other', 'run', 'pass', 'rpo', 'screen', 'coverage', 'pressure'] },
]

/**
 * Plays grouped the way a play-caller scans them (runs, passes, screens, then defense), each group
 * in call-number order. Numbers are the same ones the wristband prints (assignCallNumbers), so the
 * call list, wristband and coach sheet always agree.
 */
export function callGroups(plays: Play[]): CallGroup[] {
  const numbered = assignCallNumbers(plays)
  return GROUPS.map((g) => ({
    key: g.key, title: g.title,
    calls: numbered.filter(({ play }) => play.side === g.side && g.types.includes(play.type ?? 'other'))
      .map(({ play, n }) => ({ n, name: play.name.trim() || 'Untitled play', formation: play.formation })),
  })).filter((g) => g.calls.length)
}
