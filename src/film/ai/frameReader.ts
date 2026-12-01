import type { Pixels } from './types'

/**
 * Frame sampling at a fixed rate (default 5 fps).
 *
 *  - Primary: WebCodecs decode with Mediabunny demux (MP4/MOV/WebM/MKV; MPL-2.0,
 *    used unmodified as an npm dependency). Works inside a Web Worker.
 *    Safari 26 / iPadOS 26, Chrome, Edge, Firefox 130+ have VideoDecoder.
 *  - Fallback: <video> element seeking + requestVideoFrameCallback on the main
 *    thread (older Safari, unsupported codecs). Frames are returned as
 *    ImageBitmaps that can be transferred to the worker.
 */
export interface ReadOptions {
  fps?: number
  /** downscale so width <= maxWidth (keeps detection fast; 960 is plenty for 384-px models) */
  maxWidth?: number
  start?: number
  end?: number
}

export interface Frame {
  /** seconds from file start */
  t: number
  index: number
  width: number
  height: number
  /** drawable source: OffscreenCanvas / HTMLCanvasElement / ImageBitmap */
  image: CanvasImageSource & { width: number; height: number }
}

export function sampleTimes(duration: number, fps: number, start = 0, end = duration): number[] {
  const out: number[] = []
  const step = 1 / fps
  for (let t = Math.max(0, start); t < Math.min(end, duration) - 1e-6; t += step) out.push(Math.round(t * 1e6) / 1e6)
  return out
}

export function canUseWebCodecs(): boolean {
  return typeof (globalThis as { VideoDecoder?: unknown }).VideoDecoder === 'function'
}

/** Read pixels from any drawable (uses a shared OffscreenCanvas when available). */
let scratch: OffscreenCanvas | HTMLCanvasElement | null = null
export function getPixels(src: CanvasImageSource & { width: number; height: number }, width = src.width, height = src.height): Pixels {
  if (!scratch) scratch = typeof OffscreenCanvas !== 'undefined' ? new OffscreenCanvas(width, height) : document.createElement('canvas')
  if (scratch.width !== width) scratch.width = width
  if (scratch.height !== height) scratch.height = height
  const ctx = scratch.getContext('2d', { willReadFrequently: true }) as OffscreenCanvasRenderingContext2D | CanvasRenderingContext2D
  ctx.drawImage(src, 0, 0, width, height)
  return ctx.getImageData(0, 0, width, height)
}

export interface VideoInfo {
  duration: number
  width: number
  height: number
  codec: string | null
}

/** WebCodecs + Mediabunny reader. `src` is a File/Blob (or URL string, fetched with range requests). */
export async function openWebCodecs(src: Blob | string) {
  const mb = await import('mediabunny')
  const input = new mb.Input({ formats: mb.ALL_FORMATS, source: typeof src === 'string' ? new mb.UrlSource(src) : new mb.BlobSource(src) })
  const track = await input.getPrimaryVideoTrack()
  if (!track) throw new Error('no video track')
  if (!(await track.canDecode())) throw new Error(`codec not decodable here: ${await track.getCodecParameterString()}`)
  const duration = await input.computeDuration()
  const info: VideoInfo = { duration, width: track.displayWidth, height: track.displayHeight, codec: await track.getCodecParameterString() }

  async function* frames(o: ReadOptions = {}): AsyncGenerator<Frame> {
    const fps = o.fps ?? 5
    const scale = Math.min(1, (o.maxWidth ?? 960) / info.width)
    const width = Math.round(info.width * scale)
    const sink = new mb.CanvasSink(track!, { width, height: Math.round(info.height * scale), fit: 'fill', poolSize: 2 })
    const times = sampleTimes(duration, fps, o.start, o.end)
    let index = 0
    for await (const wc of sink.canvasesAtTimestamps(times)) {
      const t = times[index]
      if (wc) yield { t, index, width: wc.canvas.width, height: wc.canvas.height, image: wc.canvas }
      index++
    }
  }
  return { info, frames, dispose: () => input.dispose?.() }
}

/** Main-thread fallback via <video>. Seeks to each sample time and waits for the frame to be presented. */
export async function openVideoElement(src: Blob | string) {
  const url = typeof src === 'string' ? src : URL.createObjectURL(src)
  const video = document.createElement('video')
  video.muted = true
  video.playsInline = true
  video.preload = 'auto'
  video.crossOrigin = 'anonymous'
  video.src = url
  await new Promise<void>((res, rej) => {
    video.onloadedmetadata = () => res()
    video.onerror = () => rej(new Error('video element could not load the file'))
  })
  const info: VideoInfo = { duration: video.duration, width: video.videoWidth, height: video.videoHeight, codec: null }

  const presented = () =>
    new Promise<void>((res) => {
      const v = video as HTMLVideoElement & { requestVideoFrameCallback?: (cb: () => void) => number }
      if (v.requestVideoFrameCallback) v.requestVideoFrameCallback(() => res())
      else setTimeout(res, 50)
    })

  async function* frames(o: ReadOptions = {}): AsyncGenerator<Frame> {
    const fps = o.fps ?? 5
    const scale = Math.min(1, (o.maxWidth ?? 960) / info.width)
    const width = Math.round(info.width * scale)
    const height = Math.round(info.height * scale)
    const times = sampleTimes(info.duration, fps, o.start, o.end)
    for (let index = 0; index < times.length; index++) {
      const t = times[index]
      const seeked = new Promise<void>((res) => video.addEventListener('seeked', () => res(), { once: true }))
      const shown = presented()
      video.currentTime = t
      await seeked
      // rVFC only fires if a new frame gets composited; don't hang if it doesn't.
      await Promise.race([shown, new Promise((r) => setTimeout(r, 120))])
      const image = await createImageBitmap(video, { resizeWidth: width, resizeHeight: height })
      yield { t, index, width, height, image }
    }
  }
  return {
    info,
    frames,
    dispose: () => {
      if (typeof src !== 'string') URL.revokeObjectURL(url)
      video.removeAttribute('src')
      video.load()
    },
  }
}

export type FrameSource = Awaited<ReturnType<typeof openWebCodecs>>

/** Pick the best reader: WebCodecs if possible, else <video> (main thread only). */
export async function openVideo(src: Blob | string, prefer: 'auto' | 'webcodecs' | 'video' = 'auto'): Promise<FrameSource & { kind: 'webcodecs' | 'video' }> {
  if (prefer !== 'video' && canUseWebCodecs()) {
    try {
      return { ...(await openWebCodecs(src)), kind: 'webcodecs' }
    } catch (e) {
      if (prefer === 'webcodecs' || typeof document === 'undefined') throw e
    }
  }
  return { ...(await openVideoElement(src)), kind: 'video' }
}
