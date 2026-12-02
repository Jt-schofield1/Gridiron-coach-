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

const SLOTS: Record<DepthChart['side'], [string, string[]][]> = { O: OFF_SLOTS, D: DEF_SLOTS, ST: ST_SLOTS }

/** Positions that fill a depth-chart slot (QB -> ['QB'], DE (L) -> ['DE', 'DL']); empty for a slot the app doesn't know. */
export function slotPositions(side: DepthChart['side'], slot: string): string[] {
  return SLOTS[side].find(([s]) => s === slot)?.[1] ?? []
}

/**
 * Put players who aren't on their level's depth chart yet at the bottom of the slot that fits them,
 * without touching anyone else's order: a new or imported player shows up right away, and the
 * coach's hand-made order stays. One slot per side, picked by the earliest position they list.
 * Returns only the charts that changed.
 */
export function placeNewPlayers(charts: DepthChart[], players: Player[]): DepthChart[] {
  const changed: DepthChart[] = []
  for (const chart of charts) {
    const level = chart.id.slice(chart.id.indexOf('-') + 1)
    const listed = new Set(chart.slots.flatMap((s) => s.playerIds))
    const fresh = players.filter((p) => p.level === level && !listed.has(p.id))
    if (!fresh.length) continue
    const slots = chart.slots.map((s) => ({ ...s, playerIds: [...s.playerIds] }))
    let touched = false
    for (const p of fresh) {
      let best: { slot: string; idx: number; depth: number } | null = null
      for (const [slot, wants] of SLOTS[chart.side]) {
        const idx = p.positions.findIndex((pos) => wants.includes(pos) || pos === slot)
        const target = slots.find((s) => s.slot === slot)
        if (idx < 0 || !target) continue
        // earliest listed position wins; among equals, the slot with the fewest players
        if (!best || idx < best.idx || (idx === best.idx && target.playerIds.length < best.depth)) best = { slot, idx, depth: target.playerIds.length }
      }
      if (!best) continue
      slots.find((s) => s.slot === best.slot)!.playerIds.push(p.id)
      touched = true
    }
    if (touched) changed.push({ ...chart, slots })
  }
  return changed
}
