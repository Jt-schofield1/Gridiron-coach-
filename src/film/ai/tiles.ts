import { nms } from './preprocess.ts'
import type { Box, Pixels } from './types'

/**
 * Sliced ("tiled") inference for small, distant players.
 *
 * The detector squashes the whole frame into a 384-576 px square, so on a wide all-22 shot a
 * player 20 px tall in the source shrinks to ~8 px and is often missed or boxed loosely.
 * Tiling runs the same detector on overlapping square crops (each crop is shrunk far less)
 * plus once on the full frame, then merges the boxes. Same idea as SAHI (Akyon et al. 2022,
 * MIT); this is an independent, dependency-free implementation.
 *
 * Everything here is pure and deterministic: the same frame size always gives the same tiles.
 */

export interface Rect { x: number; y: number; w: number; h: number }

export interface TileOptions {
  /** rows of tiles. 1 = square tiles as tall as the frame (2-3 across a 16:9 frame). */
  rows: number
  /** minimum overlap between neighbouring tiles as a share of the tile side */
  overlap: number
  /** also run on the full frame (keeps large, close-up players whole). Default true. */
  fullFrame: boolean
  /** IoU above which two same-class boxes are the same player when merging */
  mergeIou: number
  /**
   * Body-part fragments: an upscaled tile often boxes a player's torso or legs as well as the
   * whole player. A box at least `fragmentInside` inside a same-class box and no bigger than
   * `fragmentArea` of it is dropped. Off by default (fragmentInside > 1): measured, it removed
   * real players inside loose boxes (large-player recall 100% -> 65%) for little precision gain.
   */
  fragmentInside: number
  fragmentArea: number
}

export const DEFAULT_TILES: TileOptions = { rows: 1, overlap: 0.2, fullFrame: true, mergeIou: 0.55, fragmentInside: 1.01, fragmentArea: 0.6 }

/**
 * Square tiles covering a W x H frame: `rows` rows, as many columns as needed to keep at
 * least `overlap` between neighbours, spread evenly so the first and last touch the edges.
 */
export function tileLayout(W: number, H: number, rows = 1, overlap = 0.2): Rect[] {
  const side = Math.min(W, Math.round(H / (rows - (rows - 1) * overlap)))
  const along = (len: number) => {
    if (side >= len) return [0]
    const n = Math.ceil((len - side * overlap) / (side * (1 - overlap)))
    const step = (len - side) / (n - 1)
    return Array.from({ length: n }, (_, i) => Math.round(i * step))
  }
  const xs = along(W)
  const ys = along(H)
  return ys.flatMap((y) => xs.map((x) => ({ x, y, w: Math.min(side, W - x), h: Math.min(side, H - y) })))
}

/** Copy a rectangle out of an RGBA frame. */
export function crop(px: Pixels, r: Rect): Pixels {
  const out = new Uint8ClampedArray(r.w * r.h * 4)
  for (let y = 0; y < r.h; y++) {
    const s = ((r.y + y) * px.width + r.x) * 4
    out.set(px.data.subarray(s, s + r.w * 4), y * r.w * 4)
  }
  return { data: out, width: r.w, height: r.h }
}

/**
 * Merge per-tile detections into frame coordinates.
 * A tile box that touches a tile edge which is not also a frame edge is a player cut in half;
 * it is dropped, because the overlap guarantees a neighbouring tile (or the full frame) sees
 * that player whole. Then class-wise NMS removes the duplicates the overlaps create.
 */
export function mergeTiles(perTile: { rect: Rect; boxes: Box[] }[], W: number, H: number, opts: Partial<TileOptions> = {}, edge = 2): Box[] {
  const o = { ...DEFAULT_TILES, ...opts }
  const all: Box[] = []
  for (const { rect: r, boxes } of perTile) {
    const isFull = r.x === 0 && r.y === 0 && r.w === W && r.h === H
    for (const b of boxes) {
      const g = { ...b, x: b.x + r.x, y: b.y + r.y }
      if (!isFull) {
        const cutL = r.x > 0 && b.x <= edge
        const cutT = r.y > 0 && b.y <= edge
        const cutR = r.x + r.w < W && b.x + b.w >= r.w - edge
        const cutB = r.y + r.h < H && b.y + b.h >= r.h - edge
        if (cutL || cutT || cutR || cutB) continue
      }
      all.push(g)
    }
  }
  return dropFragments(nms(all, o.mergeIou), o.fragmentInside, o.fragmentArea)
}

/** Remove boxes that sit inside a much bigger same-class box (see TileOptions.fragmentInside). */
export function dropFragments(boxes: Box[], inside: number, maxArea: number): Box[] {
  const area = (b: Box) => b.w * b.h
  return boxes.filter((b) => !boxes.some((k) => {
    if (k === b || k.cls !== b.cls || area(b) > maxArea * area(k)) return false
    const ix = Math.max(0, Math.min(b.x + b.w, k.x + k.w) - Math.max(b.x, k.x))
    const iy = Math.max(0, Math.min(b.y + b.h, k.y + k.h) - Math.max(b.y, k.y))
    return (ix * iy) / (area(b) || 1) >= inside
  }))
}

/** Run `detect` on the full frame and on each tile, and merge. */
export async function detectTiled(px: Pixels, detect: (p: Pixels) => Promise<Box[]>, opts: Partial<TileOptions> = {}): Promise<Box[]> {
  const o = { ...DEFAULT_TILES, ...opts }
  const rects = tileLayout(px.width, px.height, o.rows, o.overlap)
  const perTile: { rect: Rect; boxes: Box[] }[] = []
  if (o.fullFrame || rects.length === 1) perTile.push({ rect: { x: 0, y: 0, w: px.width, h: px.height }, boxes: await detect(px) })
  if (rects.length > 1) {
    for (const rect of rects) perTile.push({ rect, boxes: await detect(crop(px, rect)) })
  }
  return mergeTiles(perTile, px.width, px.height, o)
}

/** Detector passes per frame for a layout (for estimating cost before running). */
export const tilePasses = (W: number, H: number, opts: Partial<TileOptions> = {}) => {
  const o = { ...DEFAULT_TILES, ...opts }
  const n = tileLayout(W, H, o.rows, o.overlap).length
  return n === 1 ? 1 : n + (o.fullFrame ? 1 : 0)
}
