/**
 * Breakdown runner: one analysis at a time, kept outside React so it survives
 * navigating around the film room. Talks to the engine only through FilmAI.
 */
import { create } from 'zustand'
import ortWasmUrl from 'onnxruntime-web/ort-wasm-simd-threaded.asyncify.wasm?url'
import { db, uid } from '../data/db'
import { FilmAI } from './ai/client'
import { probeDevice, tierConfig, TIERS, type TierId } from './ai/models'
import type { DetectorSpec } from './ai/worker'
import { effectiveTier, pickAvailableTier, useDetectorChoice } from './detectorChoice'
import { playsFromAnalysis, suggest } from './analysis'
import type { Film, FilmPlay } from './model'
import { loadVideo } from './storage'

export type Stage = 'loading' | 'model' | 'motion' | 'detect' | 'saving'

export interface RunState {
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
  error: string | null
  run: (film: Film) => Promise<void>
  cancel: () => void
}

let ai: FilmAI | null = null
let runToken = 0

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

export const useRunner = create<RunState>((set, get) => ({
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

  cancel: () => {
    runToken++
    ai?.dispose()
    ai = null
    set({ filmId: null, stage: null, progress: 0, error: null })
  },

  run: async (film) => {
    if (get().stage) return
    const token = ++runToken
    const live = () => token === runToken
    set({ filmId: film.id, stage: 'loading', progress: 0, detector: null, basicReason: null, tier: null, modelName: null, tierNote: null, download: null, error: null, startedAt: Date.now() })
    try {
      const loaded = await loadVideo(film.id, film.media, true)
      if (!loaded.ok) throw new Error(loaded.message)
      set({ stage: 'model' })
      const want = effectiveTier(useDetectorChoice.getState().choice, await probeDevice())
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
      ai ??= new FilmAI()
      const result = await ai.analyze({
        src: loaded.file,
        detector,
        options: { fps: 5 },
        onStatus: (s) => {
          if (live() && /unavailable|blob detector/i.test(s)) {
            set({ detector: 'basic', tier: null, modelName: null, download: null, basicReason: 'The AI player detector couldn’t be loaded on this device.' })
          }
        },
        onDownload: (loaded, total) => {
          if (live()) set({ download: { loaded, total } })
        },
        onProgress: (p) => {
          if (!live()) return
          const frac = p.total ? Math.min(1, p.done / p.total) : 0
          if (p.stage === 'motion') set({ stage: 'motion', download: null, progress: 0.05 + 0.3 * frac })
          else if (p.stage === 'detect') set({ stage: 'detect', progress: 0.35 + 0.6 * frac })
        },
      })
      if (!live()) return
      set({ stage: 'saving', progress: 0.97 })
      const basic = /blob/i.test(result.timings.backend)
      const usedTier = basic ? null : get().tier
      void useDetectorChoice.getState().refresh()
      if (basic && get().detector !== 'basic') set({ detector: 'basic', basicReason: get().basicReason ?? 'The AI player detector couldn’t be loaded on this device.' })

      const fresh = await db.films.get(film.id)
      const cal = fresh?.calibration
      const playbook = await db.plays.toArray()
      const old = await db.filmPlays.where('filmId').equals(film.id).toArray()
      const plays: FilmPlay[] = playsFromAnalysis(film.id, result, Date.now(), uid).map((p) => {
        // Keep the coach's work when re-running: carry tags/drawings from the play with the same snap.
        const prev = old.find((o) => Math.abs(o.segment.snapTime - p.segment.snapTime) < 1.5)
        const withPrev = prev ? { ...p, id: prev.id, tags: prev.tags, drawings: prev.drawings, savedPlayId: prev.savedPlayId } : p
        return { ...withPrev, suggestion: suggest(withPrev, cal, playbook) }
      })
      await db.transaction('rw', db.films, db.filmPlays, async () => {
        await db.filmPlays.where('filmId').equals(film.id).delete()
        await db.filmPlays.bulkPut(plays)
        await db.films.update(film.id, {
          duration: result.info.duration || film.duration,
          analysis: { at: Date.now(), backend: usedTier ? `${get().modelName ?? TIERS[usedTier].model}, ${result.timings.backend}` : result.timings.backend, basic, tier: usedTier ?? undefined, msPerFrame: result.timings.detectFrames ? Math.round(result.timings.detectMs / result.timings.detectFrames) : undefined, plays: plays.length, seconds: Math.round((Date.now() - get().startedAt) / 1000) },
        })
      })
      set({ stage: null, progress: 1, filmId: null })
    } catch (e) {
      if (!live()) return
      set({ stage: null, filmId: film.id, error: e instanceof Error ? e.message : String(e) })
    }
  },
}))

/** Recompute suggestions for every play of a film (after calibrating). */
export async function refreshSuggestions(filmId: string) {
  const film = await db.films.get(filmId)
  if (!film) return
  const playbook = await db.plays.toArray()
  const plays = await db.filmPlays.where('filmId').equals(filmId).toArray()
  await db.filmPlays.bulkPut(plays.map((p) => ({ ...p, suggestion: suggest(p, film.calibration, playbook) })))
}
