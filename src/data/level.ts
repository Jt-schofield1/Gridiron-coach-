import { LEVEL_ORDER, topLevel, type Level, type Player } from './types'

const KEY = 'gc.viewLevel'

/**
 * The level a screen opens on: the one the coach last looked at on this device, if the program
 * still runs it, else the top level. A middle-school-only program always opens on middle school.
 */
export function defaultLevel(levels: Level[]): Level {
  try {
    const saved = localStorage.getItem(KEY) as Level | null
    if (saved && levels.includes(saved)) return saved
  } catch { /* storage blocked */ }
  return topLevel(levels)
}

export function rememberLevel(level: Level) {
  try { localStorage.setItem(KEY, level) } catch { /* storage blocked */ }
}

/** The closest level the program still runs: the next level up, else the next one down. */
export function nearestLevel(from: Level, levels: Level[]): Level {
  const i = LEVEL_ORDER.indexOf(from)
  const byDistance = [...levels].sort((a, b) => {
    const da = LEVEL_ORDER.indexOf(a) - i, db = LEVEL_ORDER.indexOf(b) - i
    return Math.abs(da) - Math.abs(db) || db - da
  })
  return byDistance[0] ?? topLevel(levels)
}

/** A grade only decides the level when the program runs that level; otherwise players land on `fallback`. */
export function levelFor(p: Pick<Player, 'level'> & { grade?: number }, levels: Level[], fallback: Level): Level {
  return p.grade !== undefined && levels.includes(p.level) ? p.level : fallback
}

const GRADES: Record<Level, number[]> = { middle: [7, 8], freshman: [9], jv: [10], varsity: [11, 12] }
/** Grades a sample roster should use so its players land on the levels the coach picked. */
export function sampleGrades(levels: Level[]): number[] {
  const g = LEVEL_ORDER.filter((l) => levels.includes(l)).flatMap((l) => GRADES[l])
  return g.length ? g : GRADES.varsity
}
