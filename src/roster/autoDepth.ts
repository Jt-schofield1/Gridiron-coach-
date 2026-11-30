import type { DepthChart, Player } from '../data/types'

const OFF_SLOTS: [string, string[]][] = [
  ['QB', ['QB']], ['RB', ['RB', 'HB', 'TB', 'FB']], ['X', ['WR', 'X', 'SE']], ['Z', ['WR', 'Z', 'FL']], ['H', ['WR', 'H', 'SLOT', 'WB']],
  ['Y', ['TE', 'Y']], ['LT', ['OL', 'LT', 'T']], ['LG', ['OL', 'LG', 'G']], ['C', ['OL', 'C']], ['RG', ['OL', 'RG', 'G']], ['RT', ['OL', 'RT', 'T']],
]
const DEF_SLOTS: [string, string[]][] = [
  ['DE (L)', ['DE', 'DL']], ['DT (L)', ['DT', 'NT', 'DL']], ['DT (R)', ['DT', 'NT', 'DL']], ['DE (R)', ['DE', 'DL']],
  ['WLB', ['LB', 'OLB', 'WLB']], ['MLB', ['LB', 'MLB', 'ILB']], ['SLB', ['LB', 'OLB', 'SLB']],
  ['CB (L)', ['CB', 'DB']], ['CB (R)', ['CB', 'DB']], ['FS', ['FS', 'S', 'DB']], ['SS', ['SS', 'S', 'DB']],
]
const ST_SLOTS: [string, string[]][] = [['K', ['K']], ['P', ['P', 'K']], ['LS', ['LS', 'C']], ['KR', ['KR', 'RB', 'WR', 'CB']], ['PR', ['PR', 'WR', 'CB', 'RB']]]

/**
 * Fills each slot with up to 3 deep. A player's FIRST listed position counts
 * most, so a "QB/S" goes QB-first on offense but still shows at safety.
 * Each player starts at most one slot per side to avoid obvious conflicts.
 */
function fill(players: Player[], slots: [string, string[]][]) {
  const startedOn = new Set<string>()
  const used = new Map<string, number>()
  return slots.map(([slot, wants]) => {
    const ranked = players
      .map((p) => {
        const idx = p.positions.findIndex((pos) => wants.includes(pos))
        if (idx < 0) return null
        const specific = p.positions[idx] === wants[0] || p.positions[idx] === slot ? 0 : 1
        return { p, score: idx * 2 + specific + (used.get(p.id) ?? 0) * 3 + (p.status === 'active' ? 0 : 10) - (p.grade ?? 9) * 0.1 }
      })
      .filter((x): x is { p: Player; score: number } => !!x)
      .sort((a, b) => a.score - b.score)
    const ids: string[] = []
    for (const { p } of ranked) {
      if (ids.length === 0 && startedOn.has(p.id)) continue
      if (ids.length >= 3) break
      ids.push(p.id)
    }
    if (ids[0]) startedOn.add(ids[0])
    ids.forEach((id) => used.set(id, (used.get(id) ?? 0) + 1))
    return { slot, playerIds: ids }
  })
}

export function autoDepth(players: Player[], level: string): DepthChart[] {
  const pool = players.filter((p) => p.level === level || level === 'all')
  return [
    { id: `O-${level}`, name: `Offense · ${level}`, side: 'O', slots: fill(pool, OFF_SLOTS) },
    { id: `D-${level}`, name: `Defense · ${level}`, side: 'D', slots: fill(pool, DEF_SLOTS) },
    { id: `ST-${level}`, name: `Special teams · ${level}`, side: 'ST', slots: fill(pool, ST_SLOTS) },
  ]
}
