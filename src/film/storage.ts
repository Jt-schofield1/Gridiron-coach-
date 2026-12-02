/**
 * Local video storage. Nothing is uploaded.
 *  1. Chrome/Edge: keep the FileSystemFileHandle the coach picked (no copy; persisted in IndexedDB).
 *  2. Otherwise (iPad Safari, plain <input type=file>): copy into the origin-private file system.
 *  3. Last resort: a Blob in IndexedDB.
 */
import { db } from '../data/db'
import type { FilmMedia } from './model'

type PickerWindow = Window & {
  showOpenFilePicker?: (o?: unknown) => Promise<FileSystemFileHandle[]>
}
type PermHandle = FileSystemFileHandle & {
  queryPermission?: (o: { mode: 'read' }) => Promise<PermissionState>
  requestPermission?: (o: { mode: 'read' }) => Promise<PermissionState>
}
type DTItem = DataTransferItem & { getAsFileSystemHandle?: () => Promise<FileSystemHandle | null> }

export const VIDEO_ACCEPT = 'video/*,.mp4,.mov,.m4v,.webm'
export const canPickHandles = () => typeof (window as PickerWindow).showOpenFilePicker === 'function'

/** Native picker that returns handles (Chrome/Edge). Returns null if unsupported or cancelled. */
export async function pickVideoHandles(): Promise<FileSystemFileHandle[] | null> {
  const w = window as PickerWindow
  if (!w.showOpenFilePicker) return null
  try {
    return await w.showOpenFilePicker({
      multiple: true,
      types: [{ description: 'Game film', accept: { 'video/*': ['.mp4', '.mov', '.m4v', '.webm'] } }],
    })
  } catch {
    return []
  }
}

/** Handles from a drop, when the browser offers them; else plain Files. Every file comes back: the importer explains what it can't use. */
export async function fromDrop(dt: DataTransfer): Promise<{ handle?: FileSystemFileHandle; file: File }[]> {
  const out: { handle?: FileSystemFileHandle; file: File }[] = []
  const items = [...dt.items].filter((i) => i.kind === 'file') as DTItem[]
  // Collect synchronously: DataTransfer is emptied after the event handler yields.
  const pending = items.map((it) => ({ h: it.getAsFileSystemHandle?.(), f: it.getAsFile() }))
  for (const p of pending) {
    const h = await p.h?.catch(() => null)
    if (h && h.kind === 'file') {
      const fh = h as FileSystemFileHandle
      out.push({ handle: fh, file: await fh.getFile() })
    } else if (p.f) out.push({ file: p.f })
  }
  return out
}

export const isVideo = (f: File) => f.type.startsWith('video/') || /\.(mp4|mov|m4v|webm)$/i.test(f.name)

async function opfsDir(): Promise<FileSystemDirectoryHandle | null> {
  try {
    const root = await navigator.storage?.getDirectory?.()
    return root ? await root.getDirectoryHandle('film', { create: true }) : null
  } catch {
    return null
  }
}

/** Store a picked file; returns how it was stored. `onProgress` gets 0..1 while copying. */
export async function storeVideo(id: string, file: File, handle?: FileSystemFileHandle, onProgress?: (p: number) => void): Promise<FilmMedia> {
  if (handle) return { kind: 'handle', handle, name: file.name, size: file.size }
  void navigator.storage?.persist?.().catch(() => false)
  const dir = await opfsDir()
  const path = `${id}${/\.\w+$/.exec(file.name)?.[0] ?? '.mp4'}`
  if (dir) {
    try {
      const fh = await dir.getFileHandle(path, { create: true })
      const w = await (fh as FileSystemFileHandle & { createWritable?: () => Promise<FileSystemWritableFileStream> }).createWritable?.()
      if (w) {
        let done = 0
        const counter = new TransformStream<Uint8Array, Uint8Array>({
          transform(chunk, c) {
            done += chunk.byteLength
            onProgress?.(file.size ? done / file.size : 1)
            c.enqueue(chunk)
          },
        })
        await file.stream().pipeThrough(counter).pipeTo(w as unknown as WritableStream<Uint8Array>)
        return { kind: 'opfs', path, name: file.name, size: file.size }
      }
      await dir.removeEntry(path).catch(() => undefined)
    } catch {
      /* fall through to IndexedDB */
    }
  }
  await db.filmBlobs.put({ id, blob: file })
  onProgress?.(1)
  return { kind: 'idb', name: file.name, size: file.size }
}

export type LoadResult = { ok: true; file: Blob } | { ok: false; reason: 'permission' | 'missing'; message: string }

/** Read the stored video. For handles, `interactive` may prompt for permission (needs a user gesture). */
export async function loadVideo(filmId: string, media: FilmMedia, interactive = false): Promise<LoadResult> {
  try {
    if (media.kind === 'handle') {
      const h = media.handle as PermHandle
      let perm: PermissionState = (await h.queryPermission?.({ mode: 'read' })) ?? 'granted'
      if (perm !== 'granted' && interactive) perm = (await h.requestPermission?.({ mode: 'read' })) ?? 'denied'
      if (perm !== 'granted') return { ok: false, reason: 'permission', message: `Allow access to ${media.name} to keep watching. The file stays on this computer.` }
      return { ok: true, file: await h.getFile() }
    }
    if (media.kind === 'opfs') {
      const dir = await opfsDir()
      if (!dir) throw new Error('no OPFS')
      return { ok: true, file: await (await dir.getFileHandle(media.path)).getFile() }
    }
    const row = await db.filmBlobs.get(filmId)
    if (!row) throw new Error('missing')
    return { ok: true, file: row.blob }
  } catch {
    return { ok: false, reason: 'missing', message: `${media.name} is no longer on this device. Add it again to keep your tags with the new copy.` }
  }
}

export async function removeVideo(filmId: string, media: FilmMedia) {
  if (media.kind === 'opfs') {
    const dir = await opfsDir()
    await dir?.removeEntry(media.path).catch(() => undefined)
  }
  if (media.kind === 'idb') await db.filmBlobs.delete(filmId)
}

/** Duration and size, read from the file's metadata via a <video> element. */
export function probeVideo(file: Blob): Promise<{ duration: number; width: number; height: number }> {
  return new Promise((resolve) => {
    const v = document.createElement('video')
    const url = URL.createObjectURL(file)
    const done = (r: { duration: number; width: number; height: number }) => {
      URL.revokeObjectURL(url)
      v.removeAttribute('src')
      resolve(r)
    }
    v.preload = 'metadata'
    v.muted = true
    v.onloadedmetadata = () => done({ duration: v.duration, width: v.videoWidth, height: v.videoHeight })
    v.onerror = () => done({ duration: 0, width: 0, height: 0 })
    setTimeout(() => done({ duration: 0, width: 0, height: 0 }), 8000)
    v.src = url
  })
}

export function bytes(n: number): string {
  if (n >= 1e9) return `${(n / 1e9).toFixed(1)} GB`
  if (n >= 1e6) return `${Math.round(n / 1e6)} MB`
  return `${Math.max(1, Math.round(n / 1e3))} KB`
}
