import type { PlaySegment } from './types'

/**
 * Play segmentation from a motion-energy signal.
 *
 * Model of a football play as seen on film:
 *   [huddle / walk-up: medium motion] -> [pre-snap set: STILL >= minStill]
 *   -> [snap: sharp rise to HIGH energy] -> [play: sustained energy]
 *   -> [whistle: energy decays and stays low >= minEnd] -> next play
 *
 * Thresholds are adaptive (robust percentiles of the clip itself) so the same
 * code works on sideline, end-zone and phone footage with different noise floors.
 * Known failure modes: camera pans/zooms during the pre-snap phase hide the
 * stillness; scoreboard/crowd motion raises the floor. Hard scene cuts (edited
 * film) are detected as single-frame spikes and treated as boundaries.
 */
export interface SegmentOptions {
  /** samples per second of the energy signal */
  fps: number
  /** minimum pre-snap stillness, seconds */
  minStill?: number
  /** minimum play length, seconds */
  minPlay?: number
  /** maximum play length before we force an end, seconds */
  maxPlay?: number
  /** low-energy duration that ends a play, seconds */
  minEnd?: number
  /** seconds before the snap to include in the clip (shows the formation) */
  preRoll?: number
  /** seconds after the end to include */
  postRoll?: number
  /** single-frame jump in raw energy above which we call a hard cut (0..1 for `changed`) */
  cutThreshold?: number
}

export interface Thresholds {
  floor: number
  still: number
  high: number
}

export function percentile(xs: ArrayLike<number>, p: number): number {
  const a = Array.from(xs).sort((m, n) => m - n)
  if (!a.length) return 0
  const i = Math.min(a.length - 1, Math.max(0, (a.length - 1) * p))
  const lo = Math.floor(i)
  const hi = Math.ceil(i)
  return a[lo] + (a[hi] - a[lo]) * (i - lo)
}

/** 3-tap median filter: kills single-frame noise spikes without delaying edges. */
export function median3(xs: number[]): number[] {
  return xs.map((v, i) => {
    const a = xs[i - 1] ?? v
    const c = xs[i + 1] ?? v
    return Math.max(Math.min(a, v), Math.min(Math.max(a, v), c))
  })
}

export function adaptiveThresholds(e: number[]): Thresholds {
  const floor = percentile(e, 0.1)
  const top = percentile(e, 0.9)
  const span = Math.max(top - floor, 1e-6)
  return { floor, still: floor + 0.15 * span, high: floor + 0.45 * span }
}

/** Indices where a hard scene cut happens (energy at i is huge vs both neighbours). */
export function findCuts(e: number[], cutThreshold: number): number[] {
  const cuts: number[] = []
  for (let i = 1; i < e.length; i++) {
    const prev = e[i - 1]
    const next = e[i + 1] ?? 0
    if (e[i] >= cutThreshold && e[i] > 3 * Math.max(prev, 1e-3) && e[i] > 3 * Math.max(next, 1e-3)) cuts.push(i)
  }
  return cuts
}

/**
 * Segment one file's energy signal (one value per sampled frame, sample i at time i/fps).
 * Returns plays sorted by time. If nothing looks like a snap, the whole file is one
 * low-confidence play (pre-cut film from Hudl etc. is usually one play per file).
 */
export function segmentPlays(energy: number[], opts: SegmentOptions, fileIndex = 0): PlaySegment[] {
  const fps = opts.fps
  const minStill = Math.max(1, Math.round((opts.minStill ?? 0.6) * fps))
  const minPlay = Math.round((opts.minPlay ?? 2) * fps)
  const maxPlay = Math.round((opts.maxPlay ?? 15) * fps)
  const minEnd = Math.max(1, Math.round((opts.minEnd ?? 1) * fps))
  const preRoll = opts.preRoll ?? 1
  const postRoll = opts.postRoll ?? 0.5
  const n = energy.length
  const duration = n / fps
  if (n === 0) return []

  const cuts = new Set(findCuts(energy, opts.cutThreshold ?? 0.5))
  // Remove cut spikes before smoothing so they don't read as snaps.
  const raw = energy.map((v, i) => (cuts.has(i) ? Math.min(energy[i - 1] ?? 0, energy[i + 1] ?? 0) : v))
  const e = median3(raw)
  const th = adaptiveThresholds(e)
  const contrast = (th.high - th.floor) / Math.max(th.high, 1e-6)

  const segs: PlaySegment[] = []
  let i = 0
  let stillRun = 0
  while (i < n) {
    if (cuts.has(i)) stillRun = 0
    if (e[i] <= th.still) {
      stillRun++
      i++
      continue
    }
    // Candidate snap: we were still long enough and energy now rises fast to HIGH.
    if (stillRun >= minStill) {
      const riseWindow = Math.max(2, Math.round(0.6 * fps))
      let peakIdx = -1
      for (let k = i; k < Math.min(n, i + riseWindow); k++) {
        if (cuts.has(k)) break
        if (e[k] >= th.high) {
          peakIdx = k
          break
        }
      }
      if (peakIdx >= 0) {
        const snapIdx = i // first frame above the stillness band = snap
        // Play runs until energy stays below `still` for minEnd frames (or a cut, or maxPlay).
        let j = snapIdx
        let low = 0
        let endIdx = Math.min(n - 1, snapIdx + maxPlay)
        for (; j < Math.min(n, snapIdx + maxPlay); j++) {
          if (j > snapIdx && cuts.has(j)) {
            endIdx = j - 1
            break
          }
          if (e[j] <= th.still) {
            low++
            if (low >= minEnd) {
              endIdx = j - minEnd + 1
              break
            }
          } else low = 0
          endIdx = j
        }
        if (endIdx - snapIdx >= minPlay) {
          // Confidence: stillness length, rise sharpness, signal contrast, plausible length.
          const stillScore = Math.min(1, stillRun / (2 * minStill))
          const riseScore = 1 - (peakIdx - snapIdx) / riseWindow
          const lenS = (endIdx - snapIdx) / fps
          const lenScore = lenS >= 3 && lenS <= 12 ? 1 : 0.6
          const conf = clamp01(0.3 * stillScore + 0.25 * riseScore + 0.25 * Math.min(1, contrast * 1.5) + 0.2 * lenScore)
          const snapTime = snapIdx / fps
          segs.push({
            fileIndex,
            snapTime,
            start: Math.max(0, snapTime - preRoll),
            end: Math.min(duration, (endIdx + 1) / fps + postRoll),
            confidence: round3(conf),
            source: 'motion',
          })
          i = endIdx + 1
          stillRun = 0
          continue
        }
      }
    }
    stillRun = 0
    i++
  }

  if (!segs.length) {
    // Treat the file itself as a play; snap guess = largest energy rise.
    let best = 0
    let bestRise = -Infinity
    for (let k = 1; k < n; k++) {
      const rise = e[k] - e[k - 1]
      if (rise > bestRise) {
        bestRise = rise
        best = k
      }
    }
    segs.push({ fileIndex, start: 0, end: duration, snapTime: best / fps, confidence: 0.2, source: 'file' })
  }
  return segs
}

/** Segment several files: file boundaries are always play boundaries. */
export function segmentFiles(energies: number[][], opts: SegmentOptions): PlaySegment[] {
  return energies.flatMap((e, fi) => segmentPlays(e, opts, fi))
}

const clamp01 = (v: number) => Math.max(0, Math.min(1, v))
const round3 = (v: number) => Math.round(v * 1000) / 1000
