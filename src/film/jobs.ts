/**
 * Drop-in film import: the pure decisions behind "drop a video and it works".
 * No React, no Dexie. Tested in jobs.test.ts.
 */
import type { Film, FilmJob, FilmMedia, FilmType } from './model'
import { isoDate } from './model'

// ------------------------------------------------------------------ details from the file itself

const MONTHS = ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec']

/**
 * Best guess at a film's details from its file name and date, so nothing has to
 * be asked up front: "vs Central Catholic 10-12.mp4", "Week 6 @ Lincoln.mov",
 * "practice tues.MOV", "IMG_4412.MOV" (just the date).
 */
export function guessDetails(name: string, lastModified: number, now = Date.now()): { opponent: string; type: FilmType; date: string } {
  const base = name.replace(/\.[a-z0-9]{2,4}$/i, '').replace(/[_]+/g, ' ').replace(/\s+/g, ' ').trim()
  const lower = base.toLowerCase()
  const type: FilmType = /\b(practice|prac|indy|individual|7on7|7 on 7|scrimmage|walkthrough|team period)\b/.test(lower)
    ? 'practice'
    : /\b(scout|scouting)\b/.test(lower) ? 'scout' : 'game'

  // Opponent: text after "vs", "v", "@", "at", minus dates, weeks and camera words.
  let opponent = ''
  const m = /(?:^|\s)(?:vs\.?|v\.?|versus|@|at)\s+(.+)$/i.exec(base)
  if (m) opponent = m[1]
  opponent = opponent
    .replace(/\b\d{1,2}[-./]\d{1,2}(?:[-./]\d{2,4})?\b/g, '')
    .replace(new RegExp(`\\b(${MONTHS.join('|')})[a-z]*\\.?\\s*\\d{1,2}(st|nd|rd|th)?\\b`, 'gi'), '')
    .replace(/\b(19|20)\d{2}\b/g, '')
    .replace(/\b(week|wk)\s*\d+\b/gi, '')
    .replace(/\b(game|film|full|hudl|sideline|endzone|end zone|wide|tight|copy|final|edit|export|raw|cam|camera|\d+(st|nd|rd|th)? half|half|q[1-4]|part \d+|pt \d+)\b/gi, '')
    .replace(/[()[\]{}#]/g, ' ')
    .replace(/\s+/g, ' ')
    .replace(/^[-\s,]+|[-\s,]+$/g, '')
    .trim()
  if (opponent.length > 40) opponent = opponent.slice(0, 40).trim()
  if (type === 'practice' && !opponent) opponent = ''

  // Date: one written in the name wins over the file's timestamp.
  let date = isoDate(lastModified || now)
  const year = new Date(lastModified || now).getFullYear()
  const iso = /\b(20\d{2})[-_.](\d{1,2})[-_.](\d{1,2})\b/.exec(base)
  const us = /\b(\d{1,2})[-/.](\d{1,2})(?:[-/.](\d{2,4}))?\b/.exec(base)
  const named = new RegExp(`\\b(${MONTHS.join('|')})[a-z]*\\.?\\s*(\\d{1,2})\\b`, 'i').exec(base)
  const mk = (y: number, mo: number, d: number) => (mo >= 1 && mo <= 12 && d >= 1 && d <= 31 ? `${y}-${String(mo).padStart(2, '0')}-${String(d).padStart(2, '0')}` : null)
  const fromName = iso ? mk(+iso[1], +iso[2], +iso[3])
    : us && !/^\d+$/.test(base) ? mk(us[3] ? (us[3].length === 2 ? 2000 + +us[3] : +us[3]) : year, +us[1], +us[2])
    : named ? mk(year, MONTHS.indexOf(named[1].slice(0, 3).toLowerCase()) + 1, +named[2]) : null
  if (fromName) date = fromName
  return { opponent, type, date }
}

// ------------------------------------------------------------------ checks before storing

export interface Incoming { name: string; size: number; lastModified: number; type?: string }

/** A film already in the library with the same file (name + size). */
export function findDuplicate(f: Incoming, films: Pick<Film, 'id' | 'media'>[]): string | null {
  const hit = films.find((x) => x.media.name === f.name && x.media.size === f.size)
  return hit?.id ?? null
}

export const isVideoName = (name: string, type = '') => type.startsWith('video/') || /\.(mp4|mov|m4v|webm|mkv|avi|mts|m2ts|3gp)$/i.test(name)
/** Containers browsers can usually open. AVI/MTS/MKV usually can't be played by Safari or Chrome. */
export const isPlayableName = (name: string) => /\.(mp4|mov|m4v|webm)$/i.test(name)

export type Precheck = { ok: true; note?: string } | { ok: false; error: string; hint: string }

/**
 * What can be decided before copying a single byte: wrong kind of file, a
 * container browsers can't play, or not enough room to keep a copy.
 * `free` is bytes available to the app (navigator.storage.estimate), null if unknown;
 * `copies` is false when the browser keeps a link to the file instead of a copy.
 */
export function precheck(f: Incoming, free: number | null, copies: boolean): Precheck {
  if (!isVideoName(f.name, f.type)) return { ok: false, error: `${f.name} isn’t a video.`, hint: 'Pick an MP4 or MOV game film.' }
  if (!isPlayableName(f.name)) return { ok: false, error: `${f.name} is in a format browsers can’t play.`, hint: 'Export it again as an MP4 (H.264), then add it again.' }
  if (f.size === 0) return { ok: false, error: `${f.name} is empty.`, hint: 'Check the file finished copying from the camera or phone, then add it again.' }
  if (copies && free !== null && f.size > free * 0.92) {
    return { ok: false, error: `${f.name} is ${gb(f.size)}, and this device only has ${gb(free)} free for Gridiron.`, hint: 'Free up space on this device (or delete old films here), or trim the video to the game only.' }
  }
  if (copies && free !== null && f.size > free * 0.6) return { ok: true, note: `Uses most of the free space on this device (${gb(free)} left).` }
  return { ok: true }
}

const gb = (n: number) => (n >= 1e9 ? `${(n / 1e9).toFixed(1)} GB` : `${Math.max(1, Math.round(n / 1e6))} MB`)

// ------------------------------------------------------------------ after reading the video's metadata

/** Notes and stops from the video's own size and length. */
export function shapeCheck(meta: { duration: number; width: number; height: number }): { stop?: { error: string; hint: string }; notes: string[] } {
  const notes: string[] = []
  if (meta.duration > 0 && meta.duration < 2) return { stop: { error: 'This clip is under 2 seconds long.', hint: 'Add a clip that shows at least one whole play, from the huddle break to the whistle.' }, notes }
  if (meta.width && meta.height && meta.height > meta.width * 1.1) notes.push('Filmed vertically. Plays are still cut, but tracking works best from a wide, horizontal shot.')
  if (meta.duration > 3 * 3600) notes.push('Over three hours long, so the breakdown will take a while. You can keep using the app.')
  if (meta.width && meta.width < 480) notes.push('Low resolution. Players are small, so expect rougher suggestions.')
  return { notes }
}

// ------------------------------------------------------------------ failures in plain words

/** Turn an engine error into what happened and what to do. */
export function explainFailure(raw: string, media?: Pick<FilmMedia, 'name' | 'kind'>): Pick<FilmJob, 'error' | 'hint' | 'fix'> {
  const msg = raw || 'unknown error'
  const name = media?.name ?? 'This video'
  if (/hvc1|hev1|hevc|h\.?265/i.test(msg)) {
    return { error: `${name} is recorded in HEVC (High Efficiency), which this browser can’t decode.`, hint: 'Open it in Safari on a Mac or iPad, or export it again as H.264 (“Most Compatible”), then add it again.', fix: 'replace' }
  }
  if (/codec not decodable|no video track|could not load|unsupported|demux|format|decode/i.test(msg)) {
    return { error: `${name} couldn’t be read on this device.`, hint: 'Export it again as an MP4 (H.264), then add it again.', fix: 'replace' }
  }
  if (/allow access|permission/i.test(msg)) return { error: msg, hint: 'Tap Try again and allow access. The file stays on this computer.', fix: 'retry' }
  if (/no longer on this device|missing/i.test(msg)) return { error: msg, hint: 'Add the video again; your tags are kept with the new copy.', fix: 'replace' }
  if (/quota|storage|space/i.test(msg)) return { error: 'This device ran out of storage while working on the film.', hint: 'Free up space, then tap Try again.', fix: 'retry' }
  if (/memory|allocation|out of memory/i.test(msg)) return { error: 'This device ran out of memory on this film.', hint: 'Close other tabs or apps and tap Try again. A shorter video also helps.', fix: 'retry' }
  return { error: `The breakdown stopped: ${msg}`, hint: 'Tap Try again. If it keeps stopping, export the video again as an MP4 and add it again.', fix: 'retry' }
}

/** Errors worth one more try with the browser's own video player (another decoder). */
export const retryWithVideoElement = (msg: string) => /codec not decodable|hvc1|hev1|hevc|no video track|demux|decode|VideoDecoder|mediabunny/i.test(msg)

// ------------------------------------------------------------------ summary line for the library

export function jobLabel(job: FilmJob | undefined): string | null {
  if (!job) return null
  if (job.state === 'queued') return 'Waiting to break down'
  if (job.state === 'failed') return 'Needs attention'
  const pct = job.progress !== undefined ? ` ${Math.round(job.progress * 100)}%` : ''
  switch (job.stage) {
    case 'loading': return `Opening the video${pct}`
    case 'model': return `Loading the player detector${pct}`
    case 'motion': return `Finding the snaps${pct}`
    case 'detect': return `Tracking players and field${pct}`
    case 'saving': return 'Cutting plays'
    default: return `Breaking down${pct}`
  }
}
