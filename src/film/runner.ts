/**
 * Breakdown runner: a queue of films, one analysis at a time, kept outside
 * React so it survives navigating around the app. Each film's job state is
 * written to Dexie, so a reload picks the queue back up (resume()). Talks to
 * the engine only through FilmAI.
 */
import { create } from 'zustand'
import ortWasmUrl from 'onnxruntime-web/ort-wasm-simd-threaded.asyncify.wasm?url'
import { db, uid } from '../data/db'
import { FilmAI } from './ai/client'
import { probeDevice, tierConfig, TIERS, type TierId } from './ai/models'
import type { DetectorSpec } from './ai/worker'
import { effectiveTier, pickAvailableTier, useDetectorChoice } from './detectorChoice'
import { FIELD_OK, playsFromAnalysis, suggest } from './analysis'
import { explainFailure, retryWithVideoElement } from './jobs'
import type { Film, FilmJob, FilmPlay, JobStage } from './model'
import { loadVideo } from './storage'

export type Stage = JobStage

export interface RunState {
  /** film being broken down now */
  filmId: string | null
  stage: Stage | null
  /** 0..1 overall */
  progress: number
  /** detector in use: 'model' (RF-DETR) or 'basic' (model-free blob detector) */
  detector: 'model' | 'basic' | null
  basicReason: string | null
  /** model tier in use when detector === 'model' */
  tier: TierId | null
  /** the model's name (the tier's own, or the stock Nano standing in for Fast offline) */
  modelName: string | null
  /** set when the chosen tier wasn't available offline and a stored one stands in */
  tierNote: string | null
  /** model bytes loaded / total while the detector loads */
  download: { loaded: number; total: number } | null
  startedAt: number
  /** last failure of the film that just ran (also stored on the film's job) */
  error: string | null
  /** films waiting, in order */
  queue: string[]
  /** add films to the queue (marks them queued in the database) and start */
  enqueue: (ids: string[]) => Promise<void>
  /** break down one film now (front of the queue) */
  run: (film: Film) => Promise<void>
  /** stop a film: the running one, or take it out of the queue */
  cancel: (filmId?: string) => void
  /** after a reload: queue every film whose job was waiting or running */
  resume: () => Promise<void>
}

let ai: FilmAI | null = null
let runToken = 0
let resumed = false

/** Can the model host be reached? Short timeout so a bad network doesn't stall the breakdown. */
async function hostReachable(url: string): Promise<boolean> {
  if (typeof navigator !== 'undefined' && navigator.onLine === false) return false
  const ctl = new AbortController()
  const t = setTimeout(() => ctl.abort(), 5000)
  try {
    const r = await fetch(url, { method: 'HEAD', signal: ctl.signal })
    return r.ok
  } catch {
    return false
  } finally {
    clearTimeout(t)
  }
}

/** Persist a film's job (undefined clears it). Never throws: the film may have been deleted. */
async function saveJob(filmId: string, job: FilmJob | undefined) {
  await db.films.update(filmId, { job }).catch(() => 0)
}

export const useRunner = create<RunState>((set, get) => {
  let lastSaved = { stage: '' as string, progress: -1, at: 0 }
  /** Write the running job to the database: on stage changes and every few percent. */
  const persist = (filmId: string, stage: Stage, progress: number) => {
    const now = Date.now()
    if (stage === lastSaved.stage && Math.abs(progress - lastSaved.progress) < 0.04 && now - lastSaved.at < 4000) return
    lastSaved = { stage, progress, at: now }
    void saveJob(filmId, { state: 'running', stage, progress: Math.round(progress * 100) / 100, at: now })
  }
  const setStage = (filmId: string, stage: Stage, progress: number) => {
    set({ stage, progress })
    persist(filmId, stage, progress)
  }

  async function pump() {
    if (get().filmId) return
    const next = get().queue[0]
    if (!next) return
    set({ queue: get().queue.slice(1) })
    const film = await db.films.get(next)
    if (!film) return pump()
    await process(film)
    void pump()
  }

  async function process(film: Film) {
    const token = ++runToken
    const live = () => token === runToken
    lastSaved = { stage: '', progress: -1, at: 0 }
    set({ filmId: film.id, stage: 'loading', progress: 0, detector: null, basicReason: null, tier: null, modelName: null, tierNote: null, download: null, error: null, startedAt: Date.now() })
    setStage(film.id, 'loading', 0)
    try {
      const loaded = await loadVideo(film.id, film.media, true)
      if (!loaded.ok) throw new Error(loaded.message)
      setStage(film.id, 'model', 0.02)
      const caps = await probeDevice()
      const want = effectiveTier(useDetectorChoice.getState().choice, caps)
      const pick = new URLSearchParams(location.search).get('detector') === 'basic' ? { tier: null, model: null, substituted: false } : await pickAvailableTier(want, hostReachable)
      if (!live()) return
      const tier = pick.model ? pick.tier : null
      const detector: DetectorSpec = pick.model
        ? { kind: 'rfdetr', config: { ...tierConfig(pick.model), wasmPaths: { wasm: new URL(ortWasmUrl, location.href).href } } }
        : { kind: 'blob' }
      set({
        detector: tier ? 'model' : 'basic',
        tier,
        modelName: pick.model?.model ?? null,
        tierNote: pick.substituted && pick.model ? `${TIERS[want].label} isn’t downloaded and the model host can’t be reached, so the stored ${pick.model.label} model is running instead.` : null,
        basicReason: tier ? null : 'The AI player detector couldn’t be downloaded (offline, or the model host is blocked on this network).',
      })
      // Tablets and phones register the field on fewer frames after the snap: same reads, less heat.
      const options = { fps: 5, maxSegmentSeconds: 25, field: { hashSpec: 'hs' as const, every: caps.mobile ? 3 : 2 } }
      const call = (forceVideoElement: boolean) => {
        ai ??= new FilmAI()
        return ai.analyze({
          src: loaded.file,
          detector,
          options,
          forceVideoElement,
          onStatus: (s) => {
            if (live() && /unavailable|blob detector/i.test(s)) {
              set({ detector: 'basic', tier: null, modelName: null, download: null, basicReason: 'The AI player detector couldn’t be loaded on this device.' })
            }
          },
          onDownload: (l, total) => {
            if (live()) set({ download: { loaded: l, total } })
          },
          onProgress: (p) => {
            if (!live()) return
            const frac = p.total ? Math.min(1, p.done / p.total) : 0
            if (p.stage === 'motion') { set({ download: null }); setStage(film.id, 'motion', 0.05 + 0.3 * frac) }
            else if (p.stage === 'detect') setStage(film.id, 'detect', 0.35 + 0.6 * frac)
          },
        })
      }
      let result
      try {
        result = await call(false)
      } catch (e) {
        // A codec the decoder in the worker can't handle may still play in the browser's own video player.
        const msg = e instanceof Error ? e.message : String(e)
        if (!live() || !retryWithVideoElement(msg)) throw e
        ai?.dispose()
        ai = null
        result = await call(true)
      }
      if (!live()) return
      setStage(film.id, 'saving', 0.97)
      const basic = /blob/i.test(result.timings.backend)
      const usedTier = basic ? null : get().tier
      void useDetectorChoice.getState().refresh()
      if (basic && get().detector !== 'basic') set({ detector: 'basic', basicReason: get().basicReason ?? 'The AI player detector couldn’t be loaded on this device.' })

      const fresh = await db.films.get(film.id)
      if (!fresh) return // deleted while it ran
      const cal = fresh.calibration
      const playbook = await db.plays.toArray()
      const old = await db.filmPlays.where('filmId').equals(film.id).toArray()
      const plays: FilmPlay[] = playsFromAnalysis(film.id, result, Date.now(), uid).map((p) => {
        // Keep the coach's work when re-running: carry tags/drawings (and a hand-fitted field) from the play with the same snap.
        const prev = old.find((o) => Math.abs(o.segment.snapTime - p.segment.snapTime) < 1.5)
        const withPrev = prev ? { ...p, id: prev.id, tags: prev.tags, drawings: prev.drawings, savedPlayId: prev.savedPlayId, field: prev.field?.manual ? prev.field : p.field } : p
        return { ...withPrev, suggestion: suggest(withPrev, cal, playbook) }
      })
      const fieldFound = plays.filter((p) => p.field && (p.field.manual || p.field.confidence >= FIELD_OK)).length
      await db.transaction('rw', db.films, db.filmPlays, async () => {
        await db.filmPlays.where('filmId').equals(film.id).delete()
        await db.filmPlays.bulkPut(plays)
        await db.films.update(film.id, {
          job: undefined,
          duration: result.info.duration || film.duration,
          width: fresh.width || result.info.width || undefined,
          height: fresh.height || result.info.height || undefined,
          analysis: { at: Date.now(), backend: usedTier ? `${get().modelName ?? TIERS[usedTier].model}, ${result.timings.backend}` : result.timings.backend, basic, tier: usedTier ?? undefined, msPerFrame: result.timings.detectFrames ? Math.round(result.timings.detectMs / result.timings.detectFrames) : undefined, plays: plays.length, seconds: Math.round((Date.now() - get().startedAt) / 1000), fieldFound },
        })
      })
      set({ stage: null, progress: 1, filmId: null })
    } catch (e) {
      if (!live()) return
      const msg = e instanceof Error ? e.message : String(e)
      const why = explainFailure(msg, film.media)
      await saveJob(film.id, { state: 'failed', ...why, at: Date.now() })
      set({ stage: null, filmId: null, error: why.error ?? msg })
    }
  }

  return {
    filmId: null,
    stage: null,
    progress: 0,
    detector: null,
    basicReason: null,
    tier: null,
    modelName: null,
    tierNote: null,
    download: null,
    startedAt: 0,
    error: null,
    queue: [],

    enqueue: async (ids) => {
      const add = ids.filter((id) => id !== get().filmId && !get().queue.includes(id))
      if (!add.length) return
      const at = Date.now()
      await Promise.all(add.map((id) => saveJob(id, { state: 'queued', at })))
      set({ queue: [...get().queue, ...add], error: null })
      void pump()
    },

    run: async (film) => {
      if (get().filmId === film.id) return
      const rest = get().queue.filter((id) => id !== film.id)
      await saveJob(film.id, { state: 'queued', at: Date.now() })
      set({ queue: [film.id, ...rest], error: null })
      void pump()
    },

    cancel: (filmId) => {
      const id = filmId ?? get().filmId
      if (!id) return
      if (id === get().filmId) {
        runToken++
        ai?.dispose()
        ai = null
        set({ filmId: null, stage: null, progress: 0, error: null })
        void saveJob(id, undefined).then(() => pump())
      } else {
        set({ queue: get().queue.filter((q) => q !== id) })
        void saveJob(id, undefined)
      }
    },

    resume: async () => {
      if (resumed) return
      resumed = true
      const waiting = (await db.films.toArray())
        .filter((f) => f.job && (f.job.state === 'queued' || f.job.state === 'running'))
        .sort((a, b) => (a.job!.state === 'running' ? -1 : 0) - (b.job!.state === 'running' ? -1 : 0) || a.createdAt - b.createdAt)
      if (waiting.length) await get().enqueue(waiting.map((f) => f.id))
    },
  }
})

/** Recompute suggestions for every play of a film (after a field adjustment). */
export async function refreshSuggestions(filmId: string) {
  const film = await db.films.get(filmId)
  if (!film) return
  const playbook = await db.plays.toArray()
  const plays = await db.filmPlays.where('filmId').equals(filmId).toArray()
  await db.filmPlays.bulkPut(plays.map((p) => ({ ...p, suggestion: suggest(p, film.calibration, playbook) })))
}
