import { describe, expect, it } from 'vitest'
import { coalesce, keyOf, latest, shouldApplyRemote, sideOf } from './merge'

describe('sync merge rules', () => {
  const r = (ts: string) => ({ kind: 'play' as const, id: 'a', data: {}, deleted: false, updatedAt: Date.parse(ts) })
  it('applies remote when nothing is pending locally', () => {
    expect(shouldApplyRemote(r('2026-12-01T10:00:00Z'), new Map())).toBe(true)
  })
  it('keeps a newer unsent local edit', () => {
    const pending = new Map([['play__a', Date.parse('2026-12-01T10:05:00Z')]])
    expect(shouldApplyRemote(r('2026-12-01T10:00:00Z'), pending)).toBe(false)
  })
  it('takes a newer remote edit over an older local one', () => {
    const pending = new Map([['play__a', Date.parse('2026-12-01T09:00:00Z')]])
    expect(shouldApplyRemote(r('2026-12-01T10:00:00Z'), pending)).toBe(true)
  })
  it('only compares against edits to the same document', () => {
    const pending = new Map([['depth__a', Date.parse('2026-12-01T11:00:00Z')]])
    expect(shouldApplyRemote(r('2026-12-01T10:00:00Z'), pending)).toBe(true)
  })
  it('coalesces repeated edits to the newest', () => {
    const out = coalesce([{ key: 'play__a', ts: 1, v: 1 }, { key: 'play__a', ts: 3, v: 3 }, { key: 'play__b', ts: 2, v: 2 }])
    expect(out.find((o) => o.key === 'play__a')!.v).toBe(3)
    expect(out).toHaveLength(2)
  })
  it('reads side for plays and depth charts only', () => {
    expect(sideOf('play', { side: 'D' })).toBe('D')
    expect(sideOf('depth', { side: 'ST' })).toBe('ST')
    expect(sideOf('play', { side: 'X' })).toBeNull()
    expect(sideOf('player', { side: 'D' })).toBeNull()
    expect(sideOf('play', null)).toBeNull()
  })
  it('uses the record kind and id as the document id', () => {
    expect(keyOf('play', 'abc')).toBe('play__abc')
  })
  it('advances the pull cursor to the newest server time', () => {
    expect(latest([{ updatedAt: 5 }, { updatedAt: 9 }, { updatedAt: 7 }], 3)).toBe(9)
    expect(latest([], 3)).toBe(3)
  })
})
