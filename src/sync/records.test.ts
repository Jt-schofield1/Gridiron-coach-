import { describe, expect, it } from 'vitest'
import type { Player } from '../data/types'
import { decode, encode, kindOfTable } from './records'

describe('record codec', () => {
  it('maps tables to kinds and leaves films local', () => {
    expect(kindOfTable('plays')).toBe('play')
    expect(kindOfTable('filmPlays')).toBe('clip')
    expect(kindOfTable('films')).toBeUndefined()
    expect(kindOfTable('filmBlobs')).toBeUndefined()
  })
  it('sends only the coach-entered parts of a film play', () => {
    const out = encode('clip', { id: 'c', filmId: 'f', index: 2, tags: { down: 3 }, drawings: [], trace: { histories: [[1, 2]] }, suggestion: { warnings: [] }, updatedAt: 9 })
    expect(out).toEqual({ id: 'c', filmId: 'f', index: 2, tags: { down: 3 }, drawings: [], updatedAt: 9 })
  })
  it('keeps local tracking data when a clip comes back from the cloud', () => {
    const local = { id: 'c', trace: { x: 1 }, suggestion: { warnings: ['a'] }, tags: {} }
    expect(decode('clip', { id: 'c', tags: { down: 1 } }, local)).toEqual({ id: 'c', trace: { x: 1 }, suggestion: { warnings: ['a'] }, tags: { down: 1 } })
  })
  it('drops undefined fields Firestore would reject', () => {
    expect(encode('player', { id: 'p', number: undefined, first: 'A' })).toEqual({ id: 'p', first: 'A' })
  })
  it('adds player names to depth charts so players can read them without the roster', () => {
    const players = new Map<string, Player>([['p1', { id: 'p1', first: 'Marcus', last: 'Hill', number: 7, positions: ['QB'], level: 'varsity', status: 'injured', note: 'private' }]])
    const out = encode('depth', { id: 'd', side: 'O', name: 'O', slots: [{ slot: 'QB', playerIds: ['p1', 'gone'] }] }, players)
    expect(out.names).toEqual({ p1: { first: 'Marcus', last: 'Hill', number: 7 } })
  })
  it('keeps this device’s own coach name on the team record for non-head staff', () => {
    expect(decode('team', { id: 't', coachName: 'Dan Kowalski', coachRole: 'head', school: 'X' }, undefined, { coach: { coachName: 'Sam Ortiz', coachRole: 'oc' } }))
      .toEqual({ id: 't', coachName: 'Sam Ortiz', coachRole: 'oc', school: 'X' })
  })
})
