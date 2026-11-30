/// <reference lib="webworker" />
import { createBlobDetector } from './blobDetector'
import { createRfDetr, type Detector, type DetectorConfig } from './detector'
import { openWebCodecs } from './frameReader'
import { analyzeVideo, type AnalyzeOptions } from './pipeline'

/** Web Worker entry: decode (WebCodecs) + detect + track off the main thread. */
export type DetectorSpec = { kind: 'rfdetr'; config: Partial<DetectorConfig> } | { kind: 'blob' }

export type WorkerRequest = { type: 'analyze'; id: number; src: Blob | string; detector: DetectorSpec; options?: AnalyzeOptions; fallbackToBlob?: boolean }

export type WorkerMessage =
  | { type: 'progress'; id: number; stage: string; done: number; total: number; note?: string }
  | { type: 'status'; id: number; message: string }
  | { type: 'result'; id: number; result: Awaited<ReturnType<typeof analyzeVideo>> }
  | { type: 'error'; id: number; message: string }

const cache = new Map<string, Detector>()

async function getDetector(spec: DetectorSpec, id: number, fallback: boolean): Promise<Detector> {
  const key = JSON.stringify(spec)
  const hit = cache.get(key)
  if (hit) return hit
  let d: Detector
  if (spec.kind === 'blob') d = createBlobDetector()
  else {
    try {
      d = await createRfDetr(spec.config, (message) => post({ type: 'status', id, message }))
    } catch (e) {
      if (!fallback) throw e
      post({ type: 'status', id, message: `RF-DETR unavailable (${String(e)}); using model-free blob detector` })
      d = createBlobDetector()
    }
  }
  cache.set(key, d)
  return d
}

const post = (m: WorkerMessage) => (self as unknown as DedicatedWorkerGlobalScope).postMessage(m)

self.onmessage = async (ev: MessageEvent<WorkerRequest>) => {
  const req = ev.data
  if (req.type !== 'analyze') return
  try {
    const det = await getDetector(req.detector, req.id, req.fallbackToBlob ?? true)
    post({ type: 'status', id: req.id, message: `detector: ${det.backend}` })
    const src = await openWebCodecs(req.src)
    post({ type: 'status', id: req.id, message: `video ${src.info.width}x${src.info.height}, ${src.info.duration.toFixed(1)} s, ${src.info.codec}` })
    const result = await analyzeVideo(src, det, req.options, (p) => post({ type: 'progress', id: req.id, ...p }))
    post({ type: 'result', id: req.id, result })
  } catch (e) {
    post({ type: 'error', id: req.id, message: e instanceof Error ? e.message : String(e) })
  }
}
