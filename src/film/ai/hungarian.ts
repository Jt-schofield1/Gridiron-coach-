/**
 * Hungarian (Kuhn-Munkres) assignment, O(n^3), for rectangular cost matrices.
 * Returns for each row the assigned column index or -1.
 */
export function hungarian(cost: number[][]): number[] {
  const rows = cost.length
  if (!rows) return []
  const cols = cost[0].length
  if (!cols) return new Array(rows).fill(-1)
  const n = Math.max(rows, cols)
  // Pad to square with a large-but-finite cost so padding never beats real pairs.
  let maxC = 0
  for (const r of cost) for (const v of r) if (Number.isFinite(v)) maxC = Math.max(maxC, Math.abs(v))
  const BIG = (maxC + 1) * 1e3
  const a = (i: number, j: number) => (i < rows && j < cols && Number.isFinite(cost[i][j]) ? cost[i][j] : BIG)

  // Classic potentials implementation (1-indexed).
  const u = new Float64Array(n + 1)
  const v = new Float64Array(n + 1)
  const p = new Int32Array(n + 1)
  const way = new Int32Array(n + 1)
  for (let i = 1; i <= n; i++) {
    p[0] = i
    let j0 = 0
    const minv = new Float64Array(n + 1).fill(Infinity)
    const used = new Uint8Array(n + 1)
    do {
      used[j0] = 1
      const i0 = p[j0]
      let delta = Infinity
      let j1 = 0
      for (let j = 1; j <= n; j++) {
        if (used[j]) continue
        const cur = a(i0 - 1, j - 1) - u[i0] - v[j]
        if (cur < minv[j]) {
          minv[j] = cur
          way[j] = j0
        }
        if (minv[j] < delta) {
          delta = minv[j]
          j1 = j
        }
      }
      for (let j = 0; j <= n; j++) {
        if (used[j]) {
          u[p[j]] += delta
          v[j] -= delta
        } else minv[j] -= delta
      }
      j0 = j1
    } while (p[j0] !== 0)
    do {
      const j1 = way[j0]
      p[j0] = p[j1]
      j0 = j1
    } while (j0)
  }
  const res = new Array(rows).fill(-1)
  for (let j = 1; j <= n; j++) {
    const i = p[j] - 1
    const c = j - 1
    if (i < rows && c < cols && Number.isFinite(cost[i][c])) res[i] = c
  }
  return res
}

/**
 * Gated linear assignment (as in ByteTrack's `linear_assignment`): pairs whose
 * cost exceeds `thresh` are left unmatched.
 */
export function linearAssignment(cost: number[][], thresh: number, ncols = cost[0]?.length ?? 0) {
  if (!cost.length) return { matches: [] as [number, number][], unmatchedRows: [] as number[], unmatchedCols: Array.from({ length: ncols }, (_, j) => j) }
  const gated = cost.map((r) => r.map((c) => (c > thresh ? Infinity : c)))
  const assign = hungarian(gated)
  const matches: [number, number][] = []
  const usedCols = new Set<number>()
  assign.forEach((c, r) => {
    if (c >= 0 && cost[r][c] <= thresh) {
      matches.push([r, c])
      usedCols.add(c)
    }
  })
  const matchedRows = new Set(matches.map((m) => m[0]))
  const unmatchedRows = cost.map((_, i) => i).filter((i) => !matchedRows.has(i))
  const unmatchedCols = Array.from({ length: ncols }, (_, j) => j).filter((j) => !usedCols.has(j))
  return { matches, unmatchedRows, unmatchedCols }
}
