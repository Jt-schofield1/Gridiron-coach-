import { describe, expect, it } from 'vitest'
import { coalesce, shouldApplyRemote, sideOf } from './merge'

describe('sync merge rules', () => {
  const r = (ts: string) => ({ kind: 'play' as const, id: 'a', data: {}, deleted: false, updated_at: ts })
  it('applies remote when nothing is pending locally', () => {
    expect(shouldApplyRemote(r('2026-12-01T10:00:00Z'), new Map())).toBe(true)
  })
  it('keeps a newer unsent local edit', () => {
    const pending = new Map([['play:a', Date.parse('2026-12-01T10:05:00Z')]])
    expect(shouldApplyRemote(r('2026-12-01T10:00:00Z'), pending)).toBe(false)
  })
  it('takes a newer remote edit over an older local one', () => {
    const pending = new Map([['play:a', Date.parse('2026-12-01T09:00:00Z')]])
    expect(shouldApplyRemote(r('2026-12-01T10:00:00Z'), pending)).toBe(true)
  })
  it('coalesces repeated edits to the newest', () => {
    const out = coalesce([{ key: 'play:a', ts: 1, v: 1 }, { key: 'play:a', ts: 3, v: 3 }, { key: 'play:b', ts: 2, v: 2 }])
    expect(out.find((o) => o.key === 'play:a')!.v).toBe(3)
    expect(out).toHaveLength(2)
  })
  it('reads side for plays and depth charts only', () => {
    expect(sideOf('play', { side: 'D' })).toBe('D')
    expect(sideOf('player', { side: 'D' })).toBeNull()
  })
})
