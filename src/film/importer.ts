/**
 * Drop-in import: every dropped or picked video goes straight in, with its
 * details guessed from the file, and into the breakdown queue. Nothing is
 * asked up front; the coach can rename it while it runs.
 */
import { create } from 'zustand'
import { db, uid } from '../data/db'
import type { Level } from '../data/types'
import { findDuplicate, guessDetails, precheck, shapeCheck } from './jobs'
import { useRunner } from './runner'
import { probeVideo, storeVideo } from './storage'

export interface Picked { file: File; handle?: FileSystemFileHandle }

/** A file being copied into the app (before its film row exists). */
export interface Incoming { key: string; name: string; size: number; progress: number }

/** Something that wasn't added, and why. */
export interface Skipped { name: string; error: string; hint: string; duplicateOf?: string }

interface ImportState {
  incoming: Incoming[]
  skipped: Skipped[]
  /** films added by the last import, newest first */
  added: string[]
  dismiss: () => void
}

export const useImports = create<ImportState>((set) => ({
  incoming: [],
  skipped: [],
  added: [],
  dismiss: () => set({ skipped: [], added: [] }),
}))

async function freeBytes(): Promise<number | null> {
  try {
    const e = await navigator.storage?.estimate?.()
    if (!e || e.quota === undefined) return null
    return Math.max(0, e.quota - (e.usage ?? 0))
  } catch {
    return null
  }
}

/** Store each file, create its film with guessed details, and queue the breakdown. */
export async function importFiles(picked: Picked[], level: Level): Promise<{ added: string[]; skipped: Skipped[] }> {
  const st = useImports
  const added: string[] = []
  const skipped: Skipped[] = []
  const films = await db.films.toArray()
  let free = await freeBytes()
  const keyed = picked.map((p) => ({ ...p, key: uid() }))
  st.setState((s) => ({ incoming: [...s.incoming, ...keyed.map((p) => ({ key: p.key, name: p.file.name, size: p.file.size, progress: 0 }))], skipped: [], added: [] }))
  const done = (key: string) => st.setState((s) => ({ incoming: s.incoming.filter((i) => i.key !== key) }))
  const seen = new Set<string>()

  for (const p of keyed) {
    const f = p.file
    try {
      // Same file twice in one drop, or already in the library.
      const sig = `${f.name}|${f.size}`
      const dup = findDuplicate(f, films)
      if (seen.has(sig) || dup) {
        skipped.push({ name: f.name, error: `${f.name} is already in the film room.`, hint: dup ? 'It wasn’t added twice.' : 'It was in this drop twice; one copy was added.', duplicateOf: dup ?? undefined })
        continue
      }
      seen.add(sig)
      const check = precheck({ name: f.name, size: f.size, lastModified: f.lastModified, type: f.type }, free, !p.handle)
      if (!check.ok) {
        skipped.push({ name: f.name, error: check.error, hint: check.hint })
        continue
      }
      const meta = await probeVideo(f)
      const shape = shapeCheck(meta)
      if (shape.stop) {
        skipped.push({ name: f.name, ...shape.stop })
        continue
      }
      const id = uid()
      const media = await storeVideo(id, f, p.handle, (x) => st.setState((s) => ({ incoming: s.incoming.map((i) => (i.key === p.key ? { ...i, progress: x } : i)) })))
      if (!p.handle && free !== null) free -= f.size
      const g = guessDetails(f.name, f.lastModified)
      const notes = [...(check.note ? [check.note] : []), ...shape.notes]
      // Couldn't read the metadata at all: still try (WebCodecs may read what <video> can't), but say so if it fails.
      await db.films.put({
        id, opponent: g.opponent, date: g.date, type: g.type, level, media,
        duration: meta.duration || undefined, width: meta.width || undefined, height: meta.height || undefined,
        notes: notes.length ? notes : undefined, createdAt: Date.now(),
        job: { state: 'queued', at: Date.now() },
      })
      films.push({ id, media } as (typeof films)[number])
      added.push(id)
      void useRunner.getState().enqueue([id])
    } catch (e) {
      const msg = e instanceof Error ? e.message : String(e)
      skipped.push({ name: f.name, error: `Couldn’t keep a copy of ${f.name} on this device.`, hint: /quota/i.test(msg) ? 'This device is out of storage. Free up space, then add it again.' : `Try adding it again. (${msg})` })
    } finally {
      done(p.key)
    }
  }
  st.setState({ skipped, added: [...added].reverse() })
  return { added, skipped }
}
