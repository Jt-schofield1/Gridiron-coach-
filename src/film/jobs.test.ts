import { describe, expect, it } from 'vitest'
import { explainFailure, findDuplicate, guessDetails, isVideoName, jobLabel, precheck, retryWithVideoElement, shapeCheck } from './jobs'

const oct12 = new Date(2026, 9, 12, 20, 0).getTime()

describe('details guessed from the file, so nothing is asked up front', () => {
  it('reads opponent, type and date from common file names', () => {
    expect(guessDetails('vs Central Catholic 10-12.mp4', 0, oct12)).toEqual({ opponent: 'Central Catholic', type: 'game', date: '2026-10-12' })
    expect(guessDetails('Week 6 @ Lincoln.mov', oct12)).toMatchObject({ opponent: 'Lincoln', type: 'game', date: '2026-10-12' })
    expect(guessDetails('practice tues.MOV', oct12)).toMatchObject({ opponent: '', type: 'practice' })
    expect(guessDetails('scouting_at_Lakeview_2026-09-04_sideline.mp4', oct12)).toMatchObject({ opponent: 'Lakeview', type: 'scout', date: '2026-09-04' })
    expect(guessDetails('Hawks v Eagles Oct 3 2nd half.mp4', oct12)).toMatchObject({ opponent: 'Eagles', date: '2026-10-03' })
  })

  it('falls back to the file’s own date for camera names', () => {
    expect(guessDetails('IMG_4412.MOV', oct12)).toEqual({ opponent: '', type: 'game', date: '2026-10-12' })
  })
})

describe('checks before copying', () => {
  const films = [{ id: 'a', media: { kind: 'opfs' as const, name: 'game.mp4', size: 1000, type: 'video/mp4' } }]

  it('spots the same file already in the film room', () => {
    expect(findDuplicate({ name: 'game.mp4', size: 1000, lastModified: 0 }, films as never)).toBe('a')
    expect(findDuplicate({ name: 'game.mp4', size: 999, lastModified: 0 }, films as never)).toBeNull()
  })

  it('explains files that aren’t usable video', () => {
    expect(isVideoName('clip.MOV')).toBe(true)
    expect(isVideoName('blob', 'video/quicktime')).toBe(true)
    expect(precheck({ name: 'roster.txt', size: 9, lastModified: 0 }, null, true)).toMatchObject({ ok: false, error: 'roster.txt isn’t a video.' })
    expect(precheck({ name: 'cam.mts', size: 9, lastModified: 0 }, null, true)).toMatchObject({ ok: false, hint: expect.stringMatching(/MP4/) })
    expect(precheck({ name: 'g.mp4', size: 0, lastModified: 0 }, null, true)).toMatchObject({ ok: false, error: 'g.mp4 is empty.' })
  })

  it('checks storage only when the browser keeps a copy', () => {
    const big = { name: 'g.mp4', size: 5e9, lastModified: 0 }
    expect(precheck(big, 4e9, true)).toMatchObject({ ok: false, error: expect.stringMatching(/5\.0 GB.*4\.0 GB free/) })
    expect(precheck(big, 4e9, false)).toEqual({ ok: true })
    expect(precheck(big, 7e9, true)).toMatchObject({ ok: true, note: expect.stringMatching(/most of the free space/) })
    expect(precheck(big, null, true)).toEqual({ ok: true })
  })

  it('stops clips too short to hold a play and notes awkward shapes', () => {
    expect(shapeCheck({ duration: 1.2, width: 1920, height: 1080 }).stop?.error).toMatch(/under 2 seconds/)
    expect(shapeCheck({ duration: 0, width: 0, height: 0 })).toEqual({ notes: [] })
    expect(shapeCheck({ duration: 60, width: 1080, height: 1920 }).notes[0]).toMatch(/vertically/)
    expect(shapeCheck({ duration: 4 * 3600, width: 1920, height: 1080 }).notes[0]).toMatch(/three hours/)
    expect(shapeCheck({ duration: 60, width: 426, height: 240 }).notes[0]).toMatch(/Low resolution/)
  })
})

describe('failures in plain words', () => {
  it('names HEVC and codec problems and offers a replacement', () => {
    const media = { name: 'IMG_1.MOV', kind: 'opfs' as const }
    expect(explainFailure('codec not decodable: hvc1.1.6.L120', media)).toMatchObject({ error: expect.stringMatching(/HEVC/), fix: 'replace' })
    expect(explainFailure('Unsupported format', media)).toMatchObject({ error: 'IMG_1.MOV couldn’t be read on this device.', fix: 'replace' })
    expect(explainFailure('QuotaExceededError').fix).toBe('retry')
    expect(explainFailure('Out of memory').error).toMatch(/memory/)
    expect(explainFailure('boom')).toMatchObject({ error: 'The breakdown stopped: boom', fix: 'retry' })
  })

  it('retries decode errors once with the browser’s own player', () => {
    expect(retryWithVideoElement('codec not decodable')).toBe(true)
    expect(retryWithVideoElement('QuotaExceededError')).toBe(false)
  })

  it('labels the job for the library row', () => {
    expect(jobLabel(undefined)).toBeNull()
    expect(jobLabel({ state: 'queued', at: 0 })).toBe('Waiting to break down')
    expect(jobLabel({ state: 'running', stage: 'detect', progress: 0.42, at: 0 })).toBe('Tracking players and field 42%')
    expect(jobLabel({ state: 'failed', at: 0 })).toBe('Needs attention')
  })
})
