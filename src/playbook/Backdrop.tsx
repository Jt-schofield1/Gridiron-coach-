/**
 * Trace a photo: a picture of a play (whiteboard, notebook, old playbook page, a PDF screenshot)
 * sits under the field so the coach can trace it with one-tap routes. It stays on this device
 * (photos are big and the coach's own; they never sync) and is not printed.
 */
import { useLiveQuery } from 'dexie-react-hooks'
import { ImagePlus, Move, Trash2 } from 'lucide-react'
import { useEffect, useMemo, useRef, useState } from 'react'
import { db, type Backdrop } from '../data/db'
import { Button, Field, HashRule } from '../ui/kit'
import { FIELD } from './model'

const MAX_PX = 1800

/** Downscale (and un-rotate: EXIF orientation is applied) a picked photo to a JPEG we can keep. */
export async function photoToBackdrop(file: Blob, id: string): Promise<Backdrop> {
  const bmp = await createImageBitmap(file, { imageOrientation: 'from-image' })
  const k = Math.min(1, MAX_PX / Math.max(bmp.width, bmp.height))
  const w = Math.round(bmp.width * k), h = Math.round(bmp.height * k)
  const canvas = document.createElement('canvas')
  canvas.width = w; canvas.height = h
  canvas.getContext('2d')!.drawImage(bmp, 0, 0, w, h)
  bmp.close?.()
  const blob = await new Promise<Blob>((res, rej) => canvas.toBlob((b) => (b ? res(b) : rej(new Error('encode failed'))), 'image/jpeg', 0.85))
  // Start as wide as the field, centred a little downfield of the ball: most play drawings span the field.
  const width = FIELD.width
  const height = (width * h) / w
  return { id, blob, w, h, cx: 0, cy: Math.max(height / 2 - 12, 4), width, opacity: 0.55, updatedAt: Date.now() }
}

export function useBackdrop(playId: string) {
  const row = useLiveQuery(() => db.backdrops.get(playId), [playId])
  const url = useMemo(() => (row ? URL.createObjectURL(row.blob) : null), [row?.blob]) // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => () => { if (url) URL.revokeObjectURL(url) }, [url])
  const [adjusting, setAdjusting] = useState(false)
  const [busy, setBusy] = useState(false)
  return {
    row: row ?? null, url, adjusting: adjusting && !!row, setAdjusting, busy,
    async pick(file: File) {
      setBusy(true)
      try { await db.backdrops.put(await photoToBackdrop(file, playId)); setAdjusting(true) } finally { setBusy(false) }
    },
    update(patch: Partial<Omit<Backdrop, 'id' | 'blob'>>) {
      if (row) void db.backdrops.update(playId, { ...patch, updatedAt: Date.now() })
    },
    remove() { void db.backdrops.delete(playId) },
  }
}
export type BackdropState = ReturnType<typeof useBackdrop>

/** The photo, in field yards (rendered under the players). */
export function BackdropImage({ row, url, adjusting }: { row: Backdrop; url: string; adjusting: boolean }) {
  const height = (row.width * row.h) / row.w
  return (
    <g data-testid="backdrop" pointerEvents="none">
      <image href={url} x={row.cx - row.width / 2} y={-row.cy - height / 2} width={row.width} height={height} opacity={row.opacity} preserveAspectRatio="none" />
      {adjusting && <rect x={row.cx - row.width / 2} y={-row.cy - height / 2} width={row.width} height={height} fill="none" strokeWidth={0.25} strokeDasharray="0.8 0.5" style={{ stroke: 'var(--primary-ui)' }} />}
    </g>
  )
}

export function TracePanel({ backdrop }: { backdrop: BackdropState }) {
  const input = useRef<HTMLInputElement>(null)
  const { row } = backdrop
  return (
    <section className="mb-5" data-testid="trace-panel">
      <HashRule className="mb-3" />
      <h3 className="font-display mb-1 text-2xl">Trace a photo</h3>
      <p className="mb-3 text-sm text-muted">Put a picture of a drawn play under the field, then tap each player and pick his route. Stays on this device.</p>
      <input ref={input} type="file" accept="image/*" className="sr-only" aria-label="Choose a photo to trace" data-testid="trace-input"
        onChange={(e) => { const f = e.target.files?.[0]; e.target.value = ''; if (f) void backdrop.pick(f) }} />
      {!row ? (
        <Button variant="line" className="w-full" disabled={backdrop.busy} onClick={() => input.current?.click()}><ImagePlus className="size-5" />{backdrop.busy ? 'Loading photo' : 'Add a photo'}</Button>
      ) : (
        <div className="space-y-3">
          <Button variant={backdrop.adjusting ? 'soft' : 'line'} className="w-full" onClick={() => backdrop.setAdjusting(!backdrop.adjusting)} aria-pressed={backdrop.adjusting} data-testid="adjust-photo">
            <Move className="size-5" />{backdrop.adjusting ? 'Done lining it up' : 'Line up the photo'}
          </Button>
          {backdrop.adjusting && <p className="text-sm text-muted">Drag the photo so its line of scrimmage sits on the red line, and size it so the players land on the dots.</p>}
          <Field label="Photo size">
            <input type="range" className="h-11 w-full accent-[var(--primary)]" min={10} max={110} step={0.5} value={row.width} aria-label="Photo size"
              onChange={(e) => backdrop.update({ width: Number(e.target.value) })} />
          </Field>
          <Field label="Photo strength">
            <input type="range" className="h-11 w-full accent-[var(--primary)]" min={0.1} max={1} step={0.05} value={row.opacity} aria-label="Photo strength"
              onChange={(e) => backdrop.update({ opacity: Number(e.target.value) })} />
          </Field>
          <div className="flex gap-2">
            <Button variant="ghost" className="flex-1 text-sm" onClick={() => input.current?.click()}><ImagePlus className="size-4" />Replace</Button>
            <Button variant="ghost" className="flex-1 text-sm text-secondary-text" onClick={backdrop.remove}><Trash2 className="size-4" />Remove photo</Button>
          </div>
        </div>
      )}
    </section>
  )
}

/** Field-yard rectangle check for the "drag the photo" gesture. */
export const FIELD_HALF = FIELD.width / 2
