import { createBlobDetector } from './blobDetector'
import { createRfDetr } from './detector'
import { canUseWebCodecs, openVideoElement } from './frameReader'
import { analyzeVideo, type AnalysisResult, type AnalyzeOptions } from './pipeline'
import type { DetectorSpec, WorkerMessage, WorkerRequest } from './worker'

/**
 * Main-thread API. Uses the worker when the browser has WebCodecs (all current
 * targets incl. iPadOS 26); otherwise runs the same engine on the main thread
 * with frames from a <video> element (slower, blocks UI between frames).
 */
export interface AnalyzeCall {
  src: Blob | string
  detector: DetectorSpec
  options?: AnalyzeOptions
  onProgress?: (m: Extract<WorkerMessage, { type: 'progress' }>) => void
  onStatus?: (s: string) => void
  /** model download progress in bytes (instant when the model is already cached) */
  onDownload?: (loaded: number, total: number) => void
  /** force the <video> + main-thread path (testing / unsupported codecs) */
  forceVideoElement?: boolean
}

export class FilmAI {
  private worker: Worker | null = null
  private nextId = 1

  private getWorker() {
    if (!this.worker) this.worker = new Worker(new URL('./worker.ts', import.meta.url), { type: 'module' })
    return this.worker
  }

  async analyze(call: AnalyzeCall): Promise<AnalysisResult> {
    if (call.forceVideoElement || !canUseWebCodecs()) return this.analyzeMainThread(call)
    const w = this.getWorker()
    const id = this.nextId++
    return new Promise((resolve, reject) => {
      const onMsg = (ev: MessageEvent<WorkerMessage>) => {
        const m = ev.data
        if (m.id !== id) return
        if (m.type === 'progress') call.onProgress?.(m)
        else if (m.type === 'status') call.onStatus?.(m.message)
        else if (m.type === 'download') call.onDownload?.(m.loaded, m.total)
        else {
          done()
          if (m.type === 'result') resolve(m.result)
          else reject(new Error(m.message))
        }
      }
      // A worker that dies (out of memory on a long game, a crash in the decoder) must not hang the queue.
      const onErr = (ev: ErrorEvent | MessageEvent) => {
        done()
        this.worker?.terminate()
        this.worker = null
        reject(new Error(ev instanceof ErrorEvent && ev.message ? `analysis worker stopped: ${ev.message}` : 'analysis worker stopped (out of memory?)'))
      }
      const done = () => {
        w.removeEventListener('message', onMsg)
        w.removeEventListener('error', onErr)
        w.removeEventListener('messageerror', onErr)
      }
      w.addEventListener('message', onMsg)
      w.addEventListener('error', onErr)
      w.addEventListener('messageerror', onErr)
      const req: WorkerRequest = { type: 'analyze', id, src: call.src, detector: call.detector, options: call.options }
      w.postMessage(req)
    })
  }

  private async analyzeMainThread(call: AnalyzeCall): Promise<AnalysisResult> {
    call.onStatus?.('decoding with <video> + requestVideoFrameCallback on the main thread')
    let det
    try {
      det = call.detector.kind === 'rfdetr' ? await createRfDetr(call.detector.config, call.onStatus, call.onDownload) : createBlobDetector()
    } catch (e) {
      call.onStatus?.(`RF-DETR unavailable (${String(e)}); using blob detector`)
      det = createBlobDetector()
    }
    const src = await openVideoElement(call.src)
    try {
      return await analyzeVideo(src, det, call.options, (p) => call.onProgress?.({ type: 'progress', id: 0, ...p }))
    } finally {
      src.dispose()
    }
  }

  dispose() {
    this.worker?.terminate()
    this.worker = null
  }
}
