/**
 * Pure browse helpers for the Library screen: search, filter and group the offense catalog and
 * the defensive calls, and turn a library entry into a playbook Play.
 */
import type { DefenseCall, Play } from '../model'
import { COVERAGES, FRONTS, PRESSURES, buildDefense, callName } from './defense'
import { formationById, LIB_FORMATIONS } from './formations'
import { OFFENSE_CATALOG, PASS_CONCEPTS, RUN_CONCEPTS, offenseById, type OffenseEntry } from './offense'
import { cloneToPlaybook } from './index'

const words = (q: string) => q.trim().toLowerCase().split(/\s+/).filter(Boolean)
const matches = (hay: string, q: string) => { const h = hay.toLowerCase(); return words(q).every((w) => h.includes(w)) }

// ---------------------------------------------------------------- offense

export interface OffenseFilter { q: string; type: 'all' | 'run' | 'pass'; formation: string | 'all'; groupBy: 'concept' | 'formation' }
export const EMPTY_OFFENSE: OffenseFilter = { q: '', type: 'all', formation: 'all', groupBy: 'concept' }

export interface Group<T> { key: string; label: string; detail?: string; items: T[] }

/** Search text for an offense entry: name, concept, run/pass, formation, personnel, QB alignment. */
export function offenseHay(e: OffenseEntry): string {
  const f = formationById(e.formation)
  return [e.name, e.concept, e.type, f?.name ?? '', f ? `${f.personnel} personnel ${f.qb}` : '', e.dir === 'L' ? 'left' : 'right'].join(' ')
}

export function filterOffense(catalog: OffenseEntry[], f: OffenseFilter): OffenseEntry[] {
  return catalog.filter((e) => (f.type === 'all' || e.type === f.type) && (f.formation === 'all' || e.formation === f.formation) && matches(offenseHay(e), f.q))
}

/** Group by concept (catalog concept order: runs then passes) or by formation (library order). */
export function groupOffense(entries: OffenseEntry[], by: OffenseFilter['groupBy']): Group<OffenseEntry>[] {
  if (by === 'formation') {
    return LIB_FORMATIONS.map((fm) => ({ key: fm.id, label: fm.name, detail: `${fm.personnel} personnel`, items: entries.filter((e) => e.formation === fm.id) }))
      .filter((g) => g.items.length)
  }
  return [...RUN_CONCEPTS.map((c) => ['run', c] as const), ...PASS_CONCEPTS.map((c) => ['pass', c] as const)]
    .map(([type, c]) => ({ key: c, label: c, detail: type === 'run' ? 'Run' : 'Pass', items: entries.filter((e) => e.concept === c) }))
    .filter((g) => g.items.length)
}

/** Library formations that have at least one catalog play, for the formation filter. */
export function offenseFormations(catalog: OffenseEntry[] = OFFENSE_CATALOG) {
  return LIB_FORMATIONS.filter((f) => catalog.some((e) => e.formation === f.id)).map((f) => ({ id: f.id, name: f.name }))
}

// ---------------------------------------------------------------- defense

export interface DefenseFilter { q: string; front: string | 'all'; coverage: string | 'all'; pressure: string | 'all' }
export const EMPTY_DEFENSE: DefenseFilter = { q: '', front: 'all', coverage: 'all', pressure: 'none' }

export interface CallEntry { id: string; call: DefenseCall; name: string }

const MAN = new Set(['c0', 'c1r', 'c2m'])
const callId = (c: DefenseCall) => `def:${c.front}:${c.coverage}:${c.pressure}`

/**
 * Every distinct call. A pressure that forces its own coverage (fire zone, corner blitz) plays the
 * same defense behind any zone call, so those are listed once with the coverage they play
 * (man calls keep their man coverage, as callRules does).
 */
export function distinctCalls(): CallEntry[] {
  const out: CallEntry[] = []
  for (const f of FRONTS) for (const p of PRESSURES) for (const c of COVERAGES) {
    if (p.forces && !['c0', 'c1r'].includes(c.id) && c.id !== p.forces) continue
    const call = { front: f.id, coverage: c.id, pressure: p.id }
    out.push({ id: callId(call), call, name: callName(call) })
  }
  return out
}

export function defenseHay(e: CallEntry): string {
  const f = FRONTS.find((x) => x.id === e.call.front), c = COVERAGES.find((x) => x.id === e.call.coverage), p = PRESSURES.find((x) => x.id === e.call.pressure)
  return [e.name, f?.blurb, c?.blurb, p && p.id !== 'none' ? `${p.name} ${p.blurb} pressure` : 'base', c && MAN.has(c.id) ? 'man' : 'zone'].join(' ')
}

export function filterCalls(calls: CallEntry[], f: DefenseFilter): CallEntry[] {
  return calls.filter((e) => (f.front === 'all' || e.call.front === f.front) && (f.coverage === 'all' || e.call.coverage === f.coverage)
    && (f.pressure === 'all' || e.call.pressure === f.pressure) && matches(defenseHay(e), f.q))
}

export function groupCalls(calls: CallEntry[]): Group<CallEntry>[] {
  return FRONTS.map((f) => ({ key: f.id, label: f.name, detail: f.blurb, items: calls.filter((e) => e.call.front === f.id) })).filter((g) => g.items.length)
}

// ---------------------------------------------------------------- into the playbook

/** The playbook Play for a library id (off:… or def:…), or null for an unknown id. */
export function libraryPlay(id: string): Omit<Play, 'id' | 'createdAt' | 'updatedAt'> | null {
  if (id.startsWith('off:')) return offenseById(id)
  if (id.startsWith('def:')) {
    const [, front, coverage, pressure] = id.split(':')
    if (!FRONTS.some((f) => f.id === front) || !COVERAGES.some((c) => c.id === coverage) || !PRESSURES.some((p) => p.id === pressure)) return null
    return buildDefense({ front, coverage, pressure })
  }
  return null
}

/** A new playbook play from a library id, with its own id and the next free call number. */
export function addFromLibrary(libraryId: string, id: string, callNumber: number, now = Date.now()): Play | null {
  const p = libraryPlay(libraryId)
  return p ? { ...cloneToPlaybook(p, id, now), callNumber } : null
}

/** libraryId -> most recently changed playbook copy of it. */
export function libraryCopies(plays: Pick<Play, 'id' | 'libraryId' | 'updatedAt'>[]): Map<string, string> {
  const best = new Map<string, { id: string; t: number }>()
  for (const p of plays) if (p.libraryId) {
    const cur = best.get(p.libraryId)
    if (!cur || p.updatedAt > cur.t) best.set(p.libraryId, { id: p.id, t: p.updatedAt })
  }
  return new Map([...best].map(([k, v]) => [k, v.id]))
}
