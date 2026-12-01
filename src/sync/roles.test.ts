import { describe, expect, it } from 'vitest'
import { canRead, canWrite, KINDS, ROLES, writableSides, type Kind, type Role } from './roles'

/** The full expected matrix, written out by hand so a change to roles.ts has to be deliberate. */
const W = (kinds: Kind[]) => new Set(kinds)
const expected: Record<Role, { any: Set<Kind>; ownSide?: 'O' | 'D' | 'ST' }> = {
  head: { any: W(KINDS) },
  oc: { any: W(['play', 'depth', 'clip', 'film', 'practice']), ownSide: 'O' },
  dc: { any: W(['play', 'depth', 'clip', 'film', 'practice']), ownSide: 'D' },
  stc: { any: W(['play', 'depth', 'clip', 'film', 'practice']), ownSide: 'ST' },
  position: { any: W(['clip', 'film', 'player']) },
  assistant: { any: W(['player', 'film', 'clip']) },
  player: { any: W([]) },
}

describe('role matrix', () => {
  for (const role of ROLES) {
    for (const kind of KINDS) {
      for (const side of [null, 'O', 'D', 'ST'] as const) {
        const e = expected[role]
        const want = e.any.has(kind) && (!e.ownSide || side === null || side === e.ownSide)
        it(`${role} ${want ? 'can' : 'cannot'} write ${kind} (${side ?? 'no side'})`, () => {
          expect(canWrite(role, kind, side)).toBe(want)
        })
      }
    }
  }
  it('nobody without a role can write', () => {
    for (const k of KINDS) expect(canWrite(null, k)).toBe(false)
  })
  it('coordinators can only draw their own side', () => {
    expect(writableSides('oc', 'play')).toEqual(['O'])
    expect(writableSides('dc', 'depth')).toEqual(['D'])
    expect(writableSides('head', 'play')).toEqual(['O', 'D', 'ST'])
    expect(writableSides('player', 'play')).toEqual([])
    expect(writableSides('position', 'play')).toEqual([])
  })
  it('players read only the playbook, depth chart and team colors', () => {
    expect(KINDS.filter((k) => canRead('player', k))).toEqual(['team', 'play', 'depth'])
    expect(KINDS.every((k) => canRead('assistant', k))).toBe(true)
    expect(canRead(null, 'play')).toBe(false)
  })
})
