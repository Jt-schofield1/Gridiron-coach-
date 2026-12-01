/**
 * Constant-velocity Kalman filter over (cx, cy, aspect, height), the same
 * parametrisation and noise model as SORT/DeepSORT/ByteTrack.
 * State x = [cx, cy, a, h, vcx, vcy, va, vh].
 */
type Mat = number[][]

const zeros = (r: number, c: number): Mat => Array.from({ length: r }, () => new Array(c).fill(0))
const eye = (n: number): Mat => Array.from({ length: n }, (_, i) => Array.from({ length: n }, (_, j) => (i === j ? 1 : 0)))
function mul(A: Mat, B: Mat): Mat {
  const r = A.length
  const k = B.length
  const c = B[0].length
  const out = zeros(r, c)
  for (let i = 0; i < r; i++)
    for (let t = 0; t < k; t++) {
      const a = A[i][t]
      if (a === 0) continue
      for (let j = 0; j < c; j++) out[i][j] += a * B[t][j]
    }
  return out
}
const T = (A: Mat): Mat => A[0].map((_, j) => A.map((r) => r[j]))
const add = (A: Mat, B: Mat): Mat => A.map((r, i) => r.map((v, j) => v + B[i][j]))
const sub = (A: Mat, B: Mat): Mat => A.map((r, i) => r.map((v, j) => v - B[i][j]))
const diag = (d: number[]): Mat => d.map((v, i) => d.map((_, j) => (i === j ? v : 0)))

/** Gauss-Jordan inverse for small SPD matrices. */
export function inv(A: Mat): Mat {
  const n = A.length
  const M = A.map((r, i) => [...r, ...eye(n)[i]])
  for (let c = 0; c < n; c++) {
    let p = c
    for (let r = c + 1; r < n; r++) if (Math.abs(M[r][c]) > Math.abs(M[p][c])) p = r
    if (Math.abs(M[p][c]) < 1e-12) throw new Error('singular matrix')
    ;[M[c], M[p]] = [M[p], M[c]]
    const d = M[c][c]
    for (let j = 0; j < 2 * n; j++) M[c][j] /= d
    for (let r = 0; r < n; r++) {
      if (r === c) continue
      const f = M[r][c]
      if (f) for (let j = 0; j < 2 * n; j++) M[r][j] -= f * M[c][j]
    }
  }
  return M.map((r) => r.slice(n))
}

const STD_POS = 1 / 20
const STD_VEL = 1 / 160
const F: Mat = (() => {
  const m = eye(8)
  for (let i = 0; i < 4; i++) m[i][i + 4] = 1
  return m
})()
const H: Mat = eye(8).slice(0, 4)

export interface KState {
  mean: number[]
  cov: Mat
}

export function kfInitiate(z: number[]): KState {
  const h = z[3]
  const std = [2 * STD_POS * h, 2 * STD_POS * h, 1e-2, 2 * STD_POS * h, 10 * STD_VEL * h, 10 * STD_VEL * h, 1e-5, 10 * STD_VEL * h]
  return { mean: [...z, 0, 0, 0, 0], cov: diag(std.map((s) => s * s)) }
}

export function kfPredict(s: KState): KState {
  const h = s.mean[3]
  const std = [STD_POS * h, STD_POS * h, 1e-2, STD_POS * h, STD_VEL * h, STD_VEL * h, 1e-5, STD_VEL * h]
  const Q = diag(std.map((v) => v * v))
  const mean = mul(F, s.mean.map((v) => [v])).map((r) => r[0])
  const cov = add(mul(mul(F, s.cov), T(F)), Q)
  return { mean, cov }
}

export function kfUpdate(s: KState, z: number[]): KState {
  const h = s.mean[3]
  const std = [STD_POS * h, STD_POS * h, 1e-1, STD_POS * h]
  const R = diag(std.map((v) => v * v))
  const PHt = mul(s.cov, T(H))
  const S = add(mul(H, PHt), R)
  const K = mul(PHt, inv(S))
  const y = z.map((v, i) => v - s.mean[i])
  const mean = s.mean.map((v, i) => v + K[i].reduce((acc, k, j) => acc + k * y[j], 0))
  const cov = sub(s.cov, mul(mul(K, S), T(K)))
  return { mean, cov }
}

/** Box (x,y,w,h top-left) <-> measurement (cx, cy, a, h). */
export const boxToZ = (b: { x: number; y: number; w: number; h: number }) => [b.x + b.w / 2, b.y + b.h / 2, b.w / Math.max(b.h, 1e-6), b.h]
export const zToBox = (z: number[]) => {
  const w = z[2] * z[3]
  return { x: z[0] - w / 2, y: z[1] - z[3] / 2, w, h: z[3] }
}
