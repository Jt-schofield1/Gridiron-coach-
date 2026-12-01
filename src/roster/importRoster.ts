import type { Level, Player } from '../data/types'
import { defaultLevel, levelFor } from '../data/level'
import { parseRoster } from './parseRoster'

export type ImportRow =
  | { kind: 'new'; player: Player }
  | { kind: 'update'; player: Player; before: Player; changes: string[] }
  | { kind: 'same'; player: Player }

const nameKey = (p: { first: string; last: string }) => `${p.first} ${p.last}`.trim().toLowerCase().replace(/\s+/g, ' ')

/**
 * Plans a roster import: each pasted row is matched to an existing player by name + number
 * (a missing number on either side still matches the name). Matches are merged field by field:
 * only values the paste actually has overwrite; status, level, notes and the id are kept.
 * Nothing else (depth chart, plays) is touched.
 */
export function planImport(text: string, existing: Player[], levels: Level[], newId: () => string): ImportRow[] {
  const parsed = parseRoster(text)
  const taken = new Set<string>()
  // A grade only picks the level when the team actually runs that level.
  const fallback = defaultLevel(levels)
  const level = (g: number | undefined, guess: Level): Level => levelFor({ grade: g, level: guess }, levels, fallback)
  return parsed.map((r): ImportRow => {
    const match = existing.find((p) => !taken.has(p.id) && nameKey(p) === nameKey(r) && (p.number === undefined || r.number === undefined || p.number === r.number))
    if (!match) return { kind: 'new', player: { ...r, id: newId(), level: level(r.grade, r.level) } }
    taken.add(match.id)
    const merged: Player = { ...match }
    const changes: string[] = []
    if (r.number !== undefined && r.number !== match.number) { merged.number = r.number; changes.push('number') }
    if (r.grade !== undefined && r.grade !== match.grade) { merged.grade = r.grade; changes.push('grade') }
    if (r.positions.length && r.positions.join('/') !== match.positions.join('/')) { merged.positions = r.positions; changes.push('positions') }
    if (r.height && r.height !== match.height) { merged.height = r.height; changes.push('height') }
    if (r.weight !== undefined && r.weight !== match.weight) { merged.weight = r.weight; changes.push('weight') }
    return changes.length ? { kind: 'update', player: merged, before: match, changes } : { kind: 'same', player: match }
  })
}
