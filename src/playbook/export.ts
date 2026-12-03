/**
 * Print exports: call sheet PDF (grid of diagrams) and QB wristband cards with
 * a matching coach sheet. jsPDF + svg2pdf.js (both MIT) keep diagrams as
 * crisp vectors. Diagrams are drawn by the same PlayDiagram used on screen,
 * with the black-on-white PRINT palette.
 */
import { createElement } from 'react'
import { flushSync } from 'react-dom'
import { createRoot } from 'react-dom/client'
import { jsPDF } from 'jspdf'
import { svg2pdf } from 'svg2pdf.js'
import type { Play } from './model'
import { PlayDiagram, PRINT } from './PlayDiagram'
import {
  LETTER, PT, assignCallNumbers, fitCallText, fitRect, gridCells, paginate, wristbandSheet, WRISTBAND_PRESETS, type Rect, type WristbandSize,
} from './layout'

type Doc = jsPDF

function newDoc(orientation: 'portrait' | 'landscape'): Doc {
  const doc = new jsPDF({ unit: 'pt', format: 'letter', orientation, compress: true })
  doc.setLineJoin('round')
  doc.setLineCap('round')
  return doc
}

const measureWith = (doc: Doc, style: 'bold' | 'normal') => (t: string, size: number) => {
  doc.setFont('helvetica', style)
  return doc.getStringUnitWidth(t) * size
}

/** Render a play to a detached SVG element (print palette) sized for `r`. */
function diagramSvg(play: Play, aspect: number): SVGSVGElement {
  // Rendered with the client react-dom the app already ships (react-dom/server would add ~190 KB to this chunk).
  const host = document.createElement('div')
  const root = createRoot(host)
  flushSync(() => root.render(createElement(PlayDiagram, { play, palette: PRINT, view: 'fit', aspect, weight: 1.35, labels: true })))
  const svg = host.querySelector('svg')!.cloneNode(true) as SVGSVGElement
  root.unmount()
  return svg
}

async function drawDiagram(doc: Doc, play: Play, r: Rect) {
  const el = diagramSvg(play, r.w / r.h)
  // svg2pdf reads computed geometry, so mount off-screen while converting.
  const host = document.createElement('div')
  host.style.cssText = 'position:fixed;left:-10000px;top:0;width:400px;height:300px;'
  el.setAttribute('width', String(r.w))
  el.setAttribute('height', String(r.h))
  host.appendChild(el)
  document.body.appendChild(host)
  try {
    await svg2pdf(el, doc, { x: r.x, y: r.y, width: r.w, height: r.h })
  } finally {
    host.remove()
  }
}

function header(doc: Doc, title: string, subtitle: string, pageW: number, margin: number) {
  doc.setTextColor(0)
  doc.setFont('helvetica', 'bold')
  doc.setFontSize(15)
  doc.text(title.toUpperCase(), margin, margin + 12)
  doc.setFont('helvetica', 'normal')
  doc.setFontSize(9)
  doc.setTextColor(90)
  doc.text(subtitle, pageW - margin, margin + 12, { align: 'right' })
  doc.setDrawColor(0)
  doc.setLineWidth(1.2)
  doc.line(margin, margin + 20, pageW - margin, margin + 20)
  doc.setTextColor(0)
}

function footer(doc: Doc, page: number, pages: number, pageW: number, pageH: number, margin: number) {
  doc.setFont('helvetica', 'normal')
  doc.setFontSize(7.5)
  doc.setTextColor(120)
  doc.text(`Page ${page} of ${pages}`, pageW - margin, pageH - margin / 2, { align: 'right' })
  doc.text('Gridiron Coach', margin, pageH - margin / 2)
  doc.setTextColor(0)
}

function truncate(doc: Doc, text: string, maxW: number): string {
  if (doc.getTextWidth(text) <= maxW) return text
  let t = text
  while (t.length > 1 && doc.getTextWidth(t + '…') > maxW) t = t.slice(0, -1)
  return t + '…'
}

/** One play card: numbered header bar, diagram, formation/concept line. */
async function playCell(doc: Doc, play: Play, n: number, c: Rect) {
  const pad = 5
  const barH = Math.min(18, c.h * 0.14)
  doc.setDrawColor(150)
  doc.setLineWidth(0.6)
  doc.roundedRect(c.x, c.y, c.w, c.h, 5, 5, 'S')
  // number badge
  const badgeW = Math.max(barH * 1.3, 8 + String(n).length * barH * 0.5)
  doc.setFillColor("#000000")
  doc.roundedRect(c.x + pad, c.y + pad, badgeW, barH, 3, 3, 'F')
  doc.setTextColor(255)
  doc.setFont('helvetica', 'bold')
  doc.setFontSize(barH * 0.68)
  doc.text(String(n), c.x + pad + badgeW / 2, c.y + pad + barH * 0.72, { align: 'center' })
  doc.setTextColor(0)
  // Shrink a long name before cutting it: the full call is what a coach reads off this sheet.
  const nameW = c.w - badgeW - pad * 3
  let size = Math.min(11, barH * 0.62)
  doc.setFontSize(size)
  while (size > 7 && doc.getTextWidth(play.name) > nameW) doc.setFontSize((size -= 0.25))
  doc.text(truncate(doc, play.name, nameW), c.x + pad * 2 + badgeW, c.y + pad + barH * 0.7)
  const sub = [play.formation, play.concept].filter(Boolean).join(', ')
  const subH = sub ? 11 : 0
  const area = { x: c.x + pad, y: c.y + pad * 2 + barH, w: c.w - pad * 2, h: c.h - barH - pad * 3 - subH }
  await drawDiagram(doc, play, area)
  if (sub) {
    doc.setFont('helvetica', 'normal')
    doc.setFontSize(7.5)
    doc.setTextColor(80)
    doc.text(truncate(doc, sub, c.w - pad * 2), c.x + pad, c.y + c.h - pad - 1)
    doc.setTextColor(0)
  }
}

// ---------------------------------------------------------------- call sheet

export interface CallSheetOptions { title?: string; cols?: number; rows?: number; orientation?: 'portrait' | 'landscape' }

export async function callSheetPdf(plays: Play[], opts: CallSheetOptions = {}): Promise<Blob> {
  const orientation = opts.orientation ?? 'landscape'
  const cols = opts.cols ?? 3, rows = opts.rows ?? 2
  const doc = newDoc(orientation)
  const W = orientation === 'landscape' ? LETTER.h : LETTER.w
  const Hh = orientation === 'landscape' ? LETTER.w : LETTER.h
  const margin = 0.4 * PT
  const numbered = assignCallNumbers(plays)
  const pages = paginate(numbered, cols * rows)
  const date = new Date().toLocaleDateString(undefined, { month: 'short', day: 'numeric', year: 'numeric' })
  for (let pi = 0; pi < pages.length; pi++) {
    if (pi) doc.addPage('letter', orientation)
    header(doc, opts.title ?? 'Call Sheet', `${numbered.length} plays, ${date}`, W, margin)
    const area = { x: margin, y: margin + 30, w: W - 2 * margin, h: Hh - 2 * margin - 40 }
    const cells = gridCells(area, cols, rows, 10)
    for (let i = 0; i < pages[pi].length; i++) await playCell(doc, pages[pi][i].play, pages[pi][i].n, cells[i])
    footer(doc, pi + 1, pages.length, W, Hh, margin)
  }
  return doc.output('blob')
}

// ---------------------------------------------------------------- wristband

export interface WristbandOptions {
  size?: WristbandSize
  /** copies of each card (QB + backups) */
  copies?: number
  /** print mini diagrams in each cell instead of text-only calls */
  diagrams?: boolean
  /** append coach sheet pages that match the card numbering */
  coachSheet?: boolean
  title?: string
}

function cropMarks(doc: Doc, r: Rect) {
  const L = 9, g = 3
  doc.setDrawColor(0)
  doc.setLineWidth(0.4)
  for (const [x, y, dx, dy] of [[r.x, r.y, -1, -1], [r.x + r.w, r.y, 1, -1], [r.x, r.y + r.h, -1, 1], [r.x + r.w, r.y + r.h, 1, 1]] as const) {
    doc.line(x + dx * g, y, x + dx * (g + L), y)
    doc.line(x, y + dy * g, x, y + dy * (g + L))
  }
}

async function drawCard(doc: Doc, items: { play: Play; n: number }[], size: WristbandSize, r: Rect, diagrams: boolean, label: string) {
  const cells = gridCells(r, size.cols, size.rows, 0)
  doc.setLineWidth(0.5)
  for (let i = 0; i < cells.length; i++) {
    const c = cells[i]
    const row = Math.floor(i / size.cols)
    if (row % 2 === 1) { doc.setFillColor("#e8e8e8"); doc.rect(c.x, c.y, c.w, c.h, 'F') }
    const it = items[i]
    if (!it) continue
    const numW = Math.min(c.h * 1.15, c.w * 0.3)
    doc.setFont('helvetica', 'bold')
    doc.setTextColor(0)
    const ns = String(it.n)
    const numSize = Math.min(c.h * 0.62, (numW - 3) / Math.max(1, doc.getStringUnitWidth(ns)))
    doc.setFontSize(numSize)
    doc.text(ns, c.x + numW / 2, c.y + c.h / 2 + numSize * 0.35, { align: 'center' })
    doc.setDrawColor(0)
    doc.setLineWidth(0.4)
    doc.line(c.x + numW, c.y + 2, c.x + numW, c.y + c.h - 2)
    const tx = c.x + numW + 3, tw = c.w - numW - 5
    if (diagrams) {
      await drawDiagram(doc, it.play, fitRect({ x: tx, y: c.y + 1.5, w: tw, h: c.h - 3 }, 1.6))
    } else {
      const fit = fitCallText(it.play.name, tw, c.h - 3, measureWith(doc, 'bold'), 13, 5)
      doc.setFont('helvetica', 'bold')
      doc.setFontSize(fit.size)
      const lh = fit.size * 1.05
      const y0 = c.y + c.h / 2 - ((fit.lines.length - 1) * lh) / 2 + fit.size * 0.35
      fit.lines.forEach((ln, k) => doc.text(ln, tx, y0 + k * lh))
    }
  }
  // grid lines + border
  doc.setDrawColor(0)
  doc.setLineWidth(0.5)
  for (let c = 1; c < size.cols; c++) { const x = r.x + (r.w / size.cols) * c; doc.setLineWidth(1); doc.line(x, r.y, x, r.y + r.h) }
  doc.setLineWidth(0.25)
  for (let k = 1; k < size.rows; k++) { const y = r.y + (r.h / size.rows) * k; doc.line(r.x, y, r.x + r.w, y) }
  doc.setLineWidth(1.2)
  doc.rect(r.x, r.y, r.w, r.h, 'S')
  cropMarks(doc, r)
  doc.setFont('helvetica', 'normal')
  doc.setFontSize(6)
  doc.setTextColor(110)
  doc.text(label, r.x + r.w - 16, r.y + r.h + 8, { align: 'right' })
  doc.setTextColor(0)
}

/** Split numbered plays into cards of rows*cols calls. */
export function wristbandCards(plays: Play[], size: WristbandSize) {
  return paginate(assignCallNumbers(plays), size.cols * size.rows)
}

export async function wristbandPdf(plays: Play[], opts: WristbandOptions = {}): Promise<Blob> {
  const size = opts.size ?? WRISTBAND_PRESETS[0]
  const copies = Math.max(1, opts.copies ?? 3)
  const cards = wristbandCards(plays, size)
  const doc = newDoc('portrait')
  const sheet = wristbandSheet(size, cards.length, copies)
  const margin = 0.4 * PT
  for (let pi = 0; pi < sheet.pages.length; pi++) {
    if (pi) doc.addPage('letter', 'portrait')
    doc.setFont('helvetica', 'bold')
    doc.setFontSize(10)
    doc.text(`${(opts.title ?? 'Wristband').toUpperCase()}, ${size.widthIn}" × ${size.heightIn}" window`, margin, margin)
    doc.setFont('helvetica', 'normal')
    doc.setFontSize(7.5)
    doc.setTextColor(90)
    doc.text('Cut on the crop marks. Print at 100% / "Actual size".', LETTER.w - margin, margin, { align: 'right' })
    doc.setTextColor(0)
    for (const pl of sheet.pages[pi]) {
      const items = cards[pl.card]
      const first = items[0]?.n ?? 0, last = items[items.length - 1]?.n ?? 0
      await drawCard(doc, items, size, pl, !!opts.diagrams, `Card ${pl.card + 1}, calls ${first}–${last}`)
    }
  }
  if (opts.coachSheet !== false) await coachSheetPages(doc, cards, size, opts.title ?? 'Wristband')
  return doc.output('blob')
}

/** Coach sheet: the same numbers as the wristband, with full diagrams. */
async function coachSheetPages(doc: Doc, cards: { play: Play; n: number }[][], size: WristbandSize, title: string) {
  const margin = 0.4 * PT
  // Same grid as the wristband window, so the coach finds a call where the QB does.
  const cols = size.cols
  const rows = size.rows
  const pages = cards.flatMap((items, ci) => paginate(items, cols * rows).map((chunk, k, all) => ({ ci, chunk, k, of: all.length })))
  for (const pg of pages) {
    doc.addPage('letter', 'portrait')
    const first = pg.chunk[0]?.n ?? 0, last = pg.chunk[pg.chunk.length - 1]?.n ?? 0
    header(doc, `Coach sheet, card ${pg.ci + 1}`, `${title}, calls ${first}–${last}${pg.of > 1 ? `, part ${pg.k + 1}/${pg.of}` : ''}`, LETTER.w, margin)
    const cells = gridCells({ x: margin, y: margin + 30, w: LETTER.w - 2 * margin, h: LETTER.h - 2 * margin - 40 }, cols, rows, 8)
    for (let i = 0; i < pg.chunk.length; i++) await playCell(doc, pg.chunk[i].play, pg.chunk[i].n, cells[i])
  }
}

export async function coachSheetPdf(plays: Play[], size: WristbandSize = WRISTBAND_PRESETS[0], title = 'Wristband'): Promise<Blob> {
  const doc = newDoc('portrait')
  await coachSheetPages(doc, wristbandCards(plays, size), size, title)
  doc.deletePage(1) // the blank first page jsPDF starts with
  return doc.output('blob')
}

export function downloadBlob(blob: Blob, filename: string) {
  const url = URL.createObjectURL(blob)
  const a = document.createElement('a')
  a.href = url
  a.download = filename
  document.body.appendChild(a)
  a.click()
  a.remove()
  setTimeout(() => URL.revokeObjectURL(url), 4000)
}
