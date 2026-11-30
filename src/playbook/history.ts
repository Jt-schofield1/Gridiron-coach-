/**
 * Undo/redo as a pure value. Drags call `begin` once, `replace` on every move
 * and `end` on release so a whole drag is one undo step (and a drag that
 * changed nothing leaves no step at all).
 */
export interface History<T> {
  past: T[]
  present: T
  future: T[]
  /** snapshot taken at `begin`, pending until `end` */
  pending: T | null
}

export const LIMIT = 200

export const initHistory = <T>(present: T): History<T> => ({ past: [], present, future: [], pending: null })

export function commit<T>(h: History<T>, next: T): History<T> {
  if (next === h.present) return h
  return { past: [...h.past, h.present].slice(-LIMIT), present: next, future: [], pending: null }
}

export function begin<T>(h: History<T>): History<T> {
  return { ...h, pending: h.present }
}

export function replace<T>(h: History<T>, next: T): History<T> {
  return { ...h, present: next }
}

export function end<T>(h: History<T>): History<T> {
  if (h.pending === null) return h
  if (h.pending === h.present) return { ...h, pending: null }
  return { past: [...h.past, h.pending].slice(-LIMIT), present: h.present, future: [], pending: null }
}

export function undo<T>(h: History<T>): History<T> {
  const h2 = end(h)
  if (!h2.past.length) return h2
  return { past: h2.past.slice(0, -1), present: h2.past[h2.past.length - 1], future: [h2.present, ...h2.future], pending: null }
}

export function redo<T>(h: History<T>): History<T> {
  if (!h.future.length) return h
  return { past: [...h.past, h.present], present: h.future[0], future: h.future.slice(1), pending: null }
}

export const canUndo = (h: History<unknown>) => h.past.length > 0 || (h.pending !== null && h.pending !== h.present)
export const canRedo = (h: History<unknown>) => h.future.length > 0
