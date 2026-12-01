import type { Vec } from '../../playbook/model'
import type { Box, FieldPoint } from './types'

/**
 * Image <-> field homography.
 *
 * The coach taps >= 4 points on the frame whose field position is known
 * (e.g. where the 30 yard line crosses the near hash). We fit a 3x3
 * homography H (image px -> field yards) with the normalised DLT (Hartley &
 * Zisserman), then map each tracked player's FOOT point (bottom-centre of the
 * box, which lies on the ground plane) to field yards.
 *
 * Field frame (FieldPoint): y = yards from the LEFT goal line as filmed (0..100),
 * x = lateral yards from the middle of the field, positive to the right when
 * looking toward increasing y. Use `toPlayCoords` to get model.ts coordinates.
 */
export type H3 = [number, number, number, number, number, number, number, number, number]

/** Hash distance from the middle of the field, in yards. */
export const HASH_FROM_CENTER = {
  /** NFHS: hashes 53'4" from each sideline -> 26.667 - 17.778 */
  hs: 8.889,
  /** NCAA: 60' from each sideline */
  college: 6.667,
  /** NFL: 70'9" from each sideline */
  nfl: 3.083,
} as const
export const HALF_WIDTH = 160 / 6 // 26.667 yd

export type Landmark = 'leftSideline' | 'leftHash' | 'center' | 'rightHash' | 'rightSideline'

/** Field position of a yard line x landmark intersection. `yardLine` is 0..100 from the left goal line. */
export function landmark(yardLine: number, where: Landmark, hash: number = HASH_FROM_CENTER.hs): FieldPoint {
  const x = { leftSideline: -HALF_WIDTH, leftHash: -hash, center: 0, rightHash: hash, rightSideline: HALF_WIDTH }[where]
  return { x, y: yardLine }
}

function solve(A: number[][], b: number[]): number[] {
  const n = b.length
  const M = A.map((r, i) => [...r, b[i]])
  for (let c = 0; c < n; c++) {
    let p = c
    for (let r = c + 1; r < n; r++) if (Math.abs(M[r][c]) > Math.abs(M[p][c])) p = r
    if (Math.abs(M[p][c]) < 1e-12) throw new Error('degenerate point configuration (3 collinear points?)')
    ;[M[c], M[p]] = [M[p], M[c]]
    for (let r = c + 1; r < n; r++) {
      const f = M[r][c] / M[c][c]
      for (let j = c; j <= n; j++) M[r][j] -= f * M[c][j]
    }
  }
  const x = new Array(n).fill(0)
  for (let r = n - 1; r >= 0; r--) {
    let s = M[r][n]
    for (let j = r + 1; j < n; j++) s -= M[r][j] * x[j]
    x[r] = s / M[r][r]
  }
  return x
}

/** Similarity transform that moves points to centroid 0, mean distance sqrt(2). */
function normaliser(pts: Vec[]): H3 {
  const cx = pts.reduce((s, p) => s + p.x, 0) / pts.length
  const cy = pts.reduce((s, p) => s + p.y, 0) / pts.length
  const d = pts.reduce((s, p) => s + Math.hypot(p.x - cx, p.y - cy), 0) / pts.length || 1
  const s = Math.SQRT2 / d
  return [s, 0, -s * cx, 0, s, -s * cy, 0, 0, 1]
}

export function mulH(A: H3, B: H3): H3 {
  const o = new Array(9).fill(0)
  for (let i = 0; i < 3; i++) for (let j = 0; j < 3; j++) for (let k = 0; k < 3; k++) o[i * 3 + j] += A[i * 3 + k] * B[k * 3 + j]
  return o as H3
}

export function invertH(h: H3): H3 {
  const [a, b, c, d, e, f, g, i2, k] = h
  const A = e * k - f * i2
  const B = -(d * k - f * g)
  const C = d * i2 - e * g
  const det = a * A + b * B + c * C
  if (Math.abs(det) < 1e-15) throw new Error('singular homography')
  const inv = [A, -(b * k - c * i2), b * f - c * e, B, a * k - c * g, -(a * f - c * d), C, -(a * i2 - b * g), a * e - b * d].map((v) => v / det)
  return inv as H3
}

export function applyH(h: H3, p: Vec): Vec {
  const w = h[6] * p.x + h[7] * p.y + h[8]
  return { x: (h[0] * p.x + h[1] * p.y + h[2]) / w, y: (h[3] * p.x + h[4] * p.y + h[5]) / w }
}

/**
 * Fit H with src -> dst for >= 4 correspondences (least squares when > 4).
 * Fixes h33 = 1 and solves the 8 unknowns via the normal equations on
 * Hartley-normalised coordinates (well conditioned for pixel/yard scales).
 */
export function fitHomography(src: Vec[], dst: Vec[]): H3 {
  if (src.length !== dst.length || src.length < 4) throw new Error('need >= 4 point pairs')
  const Ts = normaliser(src)
  const Td = normaliser(dst)
  const s = src.map((p) => applyH(Ts, p))
  const d = dst.map((p) => applyH(Td, p))
  const rows: number[][] = []
  const rhs: number[] = []
  for (let i = 0; i < s.length; i++) {
    const { x, y } = s[i]
    const { x: u, y: v } = d[i]
    rows.push([x, y, 1, 0, 0, 0, -u * x, -u * y])
    rhs.push(u)
    rows.push([0, 0, 0, x, y, 1, -v * x, -v * y])
    rhs.push(v)
  }
  let h8: number[]
  if (rows.length === 8) h8 = solve(rows, rhs)
  else {
    const AtA = Array.from({ length: 8 }, (_, i) => Array.from({ length: 8 }, (_, j) => rows.reduce((acc, r) => acc + r[i] * r[j], 0)))
    const Atb = Array.from({ length: 8 }, (_, i) => rows.reduce((acc, r, k) => acc + r[i] * rhs[k], 0))
    h8 = solve(AtA, Atb)
  }
  const Hn = [...h8, 1] as H3
  const H = mulH(mulH(invertH(Td), Hn), Ts)
  return H.map((v) => v / H[8]) as H3
}

/** Mean reprojection error (in dst units) of a fitted homography. */
export function reprojectionError(h: H3, src: Vec[], dst: Vec[]): number {
  return src.reduce((acc, p, i) => {
    const q = applyH(h, p)
    return acc + Math.hypot(q.x - dst[i].x, q.y - dst[i].y)
  }, 0) / src.length
}

/** Bottom-centre of a detection box: the player's feet on the ground plane. */
export const footPoint = (b: Pick<Box, 'x' | 'y' | 'w' | 'h'>): Vec => ({ x: b.x + b.w / 2, y: b.y + b.h })

export class FieldCalibration {
  readonly imageToField: H3
  readonly fieldToImage: H3
  readonly error: number
  constructor(imagePts: Vec[], fieldPts: FieldPoint[]) {
    this.imageToField = fitHomography(imagePts, fieldPts)
    this.fieldToImage = invertH(this.imageToField)
    this.error = reprojectionError(this.imageToField, imagePts, fieldPts)
  }
  toField(px: Vec): FieldPoint {
    return applyH(this.imageToField, px)
  }
  toImage(f: FieldPoint): Vec {
    return applyH(this.fieldToImage, f)
  }
  boxToField(b: Pick<Box, 'x' | 'y' | 'w' | 'h'>): FieldPoint {
    return this.toField(footPoint(b))
  }
}

/**
 * Field yards -> model.ts play coordinates (yards relative to the ball,
 * +y downfield for the offense, +x to the offense's right).
 * `attack` = +1 if the offense moves toward increasing field y, else -1.
 */
export function toPlayCoords(p: FieldPoint, ball: FieldPoint, attack: 1 | -1): Vec {
  return { x: attack * (p.x - ball.x), y: attack * (p.y - ball.y) }
}
export function fromPlayCoords(v: Vec, ball: FieldPoint, attack: 1 | -1): FieldPoint {
  return { x: ball.x + attack * v.x, y: ball.y + attack * v.y }
}
