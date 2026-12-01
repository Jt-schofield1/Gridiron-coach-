/** 1 -> "1st", 2 -> "2nd", 11 -> "11th". */
export const ordinal = (n: number) => {
  const s = n % 100 >= 11 && n % 100 <= 13 ? 'th' : ({ 1: 'st', 2: 'nd', 3: 'rd' } as Record<number, string>)[n % 10] ?? 'th'
  return `${n}${s}`
}

/** Moves the item at `from` one step up (-1) or down (+1). Null when it can't move. */
export function moveId(ids: string[], from: number, dir: -1 | 1): string[] | null {
  const to = from + dir
  if (from < 0 || to < 0 || to >= ids.length) return null
  const next = [...ids]
  ;[next[from], next[to]] = [next[to], next[from]]
  return next
}
