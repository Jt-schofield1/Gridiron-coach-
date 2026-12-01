import 'fake-indexeddb/auto'
import { beforeEach, describe, expect, it } from 'vitest'
import { db } from '../data/db'
import type { Player } from '../data/types'
import { asRemote, enqueueAll, installOutboxHooks, onOutbox } from './outbox'

const player = (id: string, first = 'Marcus'): Player => ({ id, first, last: 'Hill', positions: ['QB'], level: 'varsity', status: 'active' })
/** The outbox is written after the edit's transaction commits; wait for that. */
const settled = () => new Promise<void>((r) => { const off = onOutbox(() => { off(); r() }) })
const flush = () => new Promise((r) => setTimeout(r, 30))

describe('outbox', () => {
  installOutboxHooks()
  // clear() runs delete hooks, so wipe as if the cloud did it.
  beforeEach(async () => {
    await asRemote(() => Promise.all([db.team, db.staff, db.players, db.plays, db.depth, db.filmPlays, db.outbox].map((t) => t.clear())))
    await db.films.clear()
  })

  it('queues local creates, updates and deletes', async () => {
    let done = settled(); await db.players.put(player('a')); await done
    expect(await db.outbox.get('player__a')).toMatchObject({ kind: 'player', id: 'a', deleted: false })

    done = settled(); await db.players.update('a', { first: 'Marc' }); await done
    expect(await db.outbox.count()).toBe(1)

    done = settled(); await db.players.delete('a'); await done
    const del = await db.outbox.get('player__a')
    expect(del?.deleted).toBe(true)
    expect((del?.data as Player).first).toBe('Marc') // kept for the server's permission check
  })

  it('maps film plays to clips and ignores films', async () => {
    const done = settled()
    await db.filmPlays.put({ id: 'fp', filmId: 'f', index: 0, segment: { fileIndex: 0, start: 0, end: 1, snapTime: 0, confidence: 1, source: 'file' }, tags: {}, drawings: [], updatedAt: 1 })
    await done
    await db.films.put({ id: 'f', opponent: 'X', date: '2026-09-01', type: 'game', level: 'varsity', media: { kind: 'idb', name: 'a.mp4', size: 1 }, createdAt: 1 })
    await flush()
    expect((await db.outbox.toArray()).map((o) => o.key)).toEqual(['clip__fp'])
  })

  it('does not queue writes that came from the cloud', async () => {
    await asRemote(async () => { await db.players.put(player('r')); await db.plays.delete('nothing') })
    await flush()
    expect(await db.outbox.count()).toBe(0)
    // ...but a local edit right after still is.
    const done = settled(); await db.players.update('r', { first: 'Local' }); await done
    expect(await db.outbox.count()).toBe(1)
  })

  it('does not queue edits from a transaction that failed', async () => {
    await db.transaction('rw', db.players, async () => { await db.players.put(player('x')); throw new Error('nope') }).catch(() => {})
    await flush()
    expect(await db.outbox.count()).toBe(0)
  })

  it('can queue everything for a first upload', async () => {
    await asRemote(async () => { await db.players.bulkPut([player('1'), player('2')]) })
    await enqueueAll()
    expect((await db.outbox.toArray()).map((o) => o.key).sort()).toEqual(['player__1', 'player__2'])
  })
})
