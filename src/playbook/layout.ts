/**
 * Pure page-layout math for printed exports. Units are PDF points (72/in)
 * unless a name says otherwise.
 */
import type { Play } from './model'

export const PT = 72
export const LETTER = { w: 8.5 * PT, h: 11 * PT }

export interface Rect { x: number; y: number; w: number; h: number }

/** rows x cols cells inside `area`, separated by `gap`, row-major order. */
export function gridCells(area: Rect, cols: number, rows: number, gap = 0): Rect[] {
  const w = (area.w - gap * (cols - 1)) / cols
  const h = (area.h - gap * (rows - 1)) / rows
  const out: Rect[] = []
  for (let r = 0; r < rows; r++) for (let c = 0; c < cols; c++) out.push({ x: area.x + c * (w + gap), y: area.y + r * (h + gap), w, h })
  return out
}

export function paginate<T>(items: T[], perPage: number): T[][] {
  if (perPage <= 0) return [items]
  const pages: T[][] = []
  for (let i = 0; i < items.length; i += perPage) pages.push(items.slice(i, i + perPage))
  return pages.length ? pages : [[]]
}

/** Largest rect of aspect `aspect` (w/h) centered inside `r`. */
export function fitRect(r: Rect, aspect: number): Rect {
  let w = r.w, h = w / aspect
  if (h > r.h) { h = r.h; w = h * aspect }
  return { x: r.x + (r.w - w) / 2, y: r.y + (r.h - h) / 2, w, h }
}

// ---------------------------------------------------------------- call numbers

/**
 * Sort by call number; plays without one get the next free numbers in their
 * existing order. Duplicates keep the first play and renumber the rest.
 */
export function assignCallNumbers<T extends Pick<Play, 'callNumber'>>(plays: T[]): { play: T; n: number }[] {
  const used = new Set<number>()
  const fixed: { play: T; n: number }[] = []
  const loose: T[] = []
  for (const p of plays) {
    const n = p.callNumber
    if (n !== undefined && Number.isFinite(n) && n > 0 && !used.has(n)) { used.add(n); fixed.push({ play: p, n }) }
    else loose.push(p)
  }
  let next = 1
  for (const p of loose) {
    while (used.has(next)) next++
    used.add(next)
    fixed.push({ play: p, n: next })
  }
  return fixed.sort((a, b) => a.n - b.n)
}

// ---------------------------------------------------------------- wristband

export interface WristbandSize { id: string; label: string; widthIn: number; heightIn: number; cols: number; rows: number }

/** Window sizes in inches (landscape) and the call grid printed in each. */
export const WRISTBAND_PRESETS: WristbandSize[] = [
  { id: '3x5', label: '3 × 5 in · 15 calls', widthIn: 5, heightIn: 3, cols: 3, rows: 5 },
  { id: '4x6', label: '4 × 6 in · 24 calls', widthIn: 6, heightIn: 4, cols: 4, rows: 6 },
  { id: 'youth', label: '2.5 × 4.5 in · 12 calls', widthIn: 4.5, heightIn: 2.5, cols: 3, rows: 4 },
]

export interface CardPlacement { x: number; y: number; w: number; h: number; card: number; copy: number }

/**
 * Tile wristband cards (each `copies` times, e.g. QB + backup) onto letter
 * pages, leaving `gutter` between cards for scissors and crop marks.
 */
export function wristbandSheet(
  size: Pick<WristbandSize, 'widthIn' | 'heightIn'>,
  cards: number,
  copies: number,
  page = LETTER,
  margin = 0.5 * PT,
  gutter = 0.3 * PT,
): { pages: CardPlacement[][]; perPage: number; cols: number; rows: number } {
  const w = size.widthIn * PT, h = size.heightIn * PT
  const cols = Math.max(1, Math.floor((page.w - 2 * margin + gutter) / (w + gutter)))
  const rows = Math.max(1, Math.floor((page.h - 2 * margin + gutter) / (h + gutter)))
  const perPage = cols * rows
  // Center the used block on the page.
  const blockW = cols * w + (cols - 1) * gutter
  const blockH = rows * h + (rows - 1) * gutter
  const ox = (page.w - blockW) / 2, oy = (page.h - blockH) / 2
  const all: { card: number; copy: number }[] = []
  for (let c = 0; c < cards; c++) for (let k = 0; k < copies; k++) all.push({ card: c, copy: k })
  const pages = paginate(all, perPage).map((items) =>
    items.map((it, i) => ({ ...it, x: ox + (i % cols) * (w + gutter), y: oy + Math.floor(i / cols) * (h + gutter), w, h })),
  )
  return { pages, perPage, cols, rows }
}

/** Shrink text until it fits a box; `measure(text, size)` returns width in pt. */
export function fitFontSize(text: string, maxW: number, maxH: number, measure: (t: string, size: number) => number, max = 14, min = 5): number {
  let size = Math.min(max, maxH)
  while (size > min && measure(text, size) > maxW) size -= 0.25
  return Math.max(min, size)
}

/** Split a call into at most two lines that fit, shrinking as needed. */
export function fitCallText(text: string, maxW: number, maxH: number, measure: (t: string, size: number) => number, max = 14, min = 5): { lines: string[]; size: number } {
  const one = fitFontSize(text, maxW, maxH, measure, max, min)
  if (measure(text, one) <= maxW && one >= max * 0.85) return { lines: [text], size: one }
  const words = text.split(/\s+/)
  if (words.length < 2) return { lines: [text], size: one }
  let best = { lines: [text], size: one }
  let bestTwo = { lines: [text], size: 0 }
  for (let i = 1; i < words.length; i++) {
    const lines = [words.slice(0, i).join(' '), words.slice(i).join(' ')]
    const longest = lines.reduce((a, b) => (measure(a, 10) >= measure(b, 10) ? a : b))
    const size = fitFontSize(longest, maxW, maxH / 2.3, measure, max, min)
    if (size > bestTwo.size) bestTwo = { lines, size }
  }
  // One line reads faster on the wrist: keep it unless two lines are clearly bigger.
  if (bestTwo.size > best.size * 1.15) best = bestTwo
  return best
}
