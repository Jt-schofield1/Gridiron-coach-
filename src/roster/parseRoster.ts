import type { Level, Player } from '../data/types'

/**
 * Parses a roster pasted from Excel / Google Sheets / a CSV / Hudl export.
 * Detects a header row if present; otherwise guesses columns per value.
 */
const POS = new Set(['QB','RB','HB','FB','TB','WR','X','Y','Z','H','SE','FL','WB','TE','OL','LT','LG','C','RG','RT','T','G','DL','DE','DT','NT','LB','MLB','ILB','OLB','WLB','SLB','DB','CB','S','FS','SS','NB','K','P','LS','KR','PR','ATH'])

const HEADERS: Record<string, keyof Row> = {
  '#': 'number', no: 'number', num: 'number', number: 'number', jersey: 'number',
  first: 'first', 'first name': 'first', firstname: 'first',
  last: 'last', 'last name': 'last', lastname: 'last',
  name: 'name', player: 'name', 'player name': 'name', 'full name': 'name',
  pos: 'pos', position: 'pos', positions: 'pos',
  gr: 'grade', grade: 'grade', yr: 'grade', year: 'grade', class: 'grade',
  ht: 'height', height: 'height', wt: 'weight', weight: 'weight',
}

interface Row { number?: string; first?: string; last?: string; name?: string; pos?: string; grade?: string; height?: string; weight?: string }

function split(line: string): string[] {
  if (line.includes('\t')) return line.split('\t').map((s) => s.trim())
  // CSV with quotes
  const out: string[] = []; let cur = ''; let q = false
  for (const ch of line) {
    if (ch === '"') q = !q
    else if (ch === ',' && !q) { out.push(cur.trim()); cur = '' }
    else cur += ch
  }
  out.push(cur.trim())
  return out.length > 1 ? out : line.trim().split(/\s+/)
}

const gradeOf = (g?: string): number | undefined => {
  if (!g) return
  const n = parseInt(g, 10)
  if (!isNaN(n)) return n
  const m: Record<string, number> = { fr: 9, so: 10, jr: 11, sr: 12, freshman: 9, sophomore: 10, junior: 11, senior: 12 }
  return m[g.toLowerCase().replace('.', '')]
}

export function levelForGrade(g?: number): Level {
  if (!g) return 'varsity'
  if (g <= 8) return 'middle'
  if (g === 9) return 'freshman'
  return 'varsity'
}

export function parseRoster(text: string): Omit<Player, 'id'>[] {
  const lines = text.split(/\r?\n/).map((l) => l.trim()).filter(Boolean)
  if (!lines.length) return []
  const first = split(lines[0]).map((h) => h.toLowerCase())
  const headerMap = first.map((h) => HEADERS[h])
  const hasHeader = headerMap.filter(Boolean).length >= 2
  const body = hasHeader ? lines.slice(1) : lines

  return body.map((line) => {
    const cells = split(line)
    const row: Row = {}
    if (hasHeader) cells.forEach((c, i) => { const k = headerMap[i]; if (k && c) row[k] = c })
    else {
      const words: string[] = []
      for (const c of cells) {
        const up = c.toUpperCase()
        if (/^#?\d{1,2}$/.test(c) && row.number === undefined) row.number = c.replace('#', '')
        else if (up.split(/[/,\s]+/).every((t) => POS.has(t)) && !row.pos) row.pos = up
        else if (/^(fr|so|jr|sr|[6-9]|1[0-2])\.?$/i.test(c) && !row.grade) row.grade = c
        else if (/^\d['’]\s?\d{1,2}/.test(c) || /^\d-\d{1,2}$/.test(c)) row.height = c
        else if (/^\d{2,3}(\s?lbs?)?$/i.test(c)) row.weight = c
        else words.push(c)
      }
      row.name = words.join(' ')
    }
    let firstN = row.first ?? ''; let lastN = row.last ?? ''
    if (!firstN && !lastN && row.name) {
      if (row.name.includes(',')) { const [l, f] = row.name.split(','); lastN = l.trim(); firstN = (f ?? '').trim() }
      else { const parts = row.name.trim().split(/\s+/); firstN = parts.shift() ?? ''; lastN = parts.join(' ') }
    }
    const grade = gradeOf(row.grade)
    const num = row.number ? parseInt(row.number, 10) : undefined
    return {
      first: firstN, last: lastN,
      number: Number.isFinite(num) ? num : undefined,
      grade,
      positions: (row.pos ?? '').toUpperCase().split(/[/,\s]+/).filter(Boolean),
      level: levelForGrade(grade),
      height: row.height,
      weight: row.weight ? parseInt(row.weight, 10) : undefined,
      status: 'active' as const,
    }
  }).filter((p) => p.first || p.last)
}
