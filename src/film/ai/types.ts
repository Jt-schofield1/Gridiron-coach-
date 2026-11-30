/**
 * Shared types for the film analysis engine. Everything in src/film/ai is
 * framework-agnostic TypeScript: no React, no DOM requirement except where a
 * file says so (frameReader.ts, detector.ts need browser media/ORT APIs).
 */

/** Normalised detector class. Raw model ids are mapped onto these via DetectorConfig.classMap. */
export type DetClass = 'player' | 'ball' | 'referee'

/** Axis-aligned box in source-video PIXELS, top-left origin. */
export interface Box {
  x: number
  y: number
  w: number
  h: number
  score: number
  cls: DetClass
  /** Raw class id from the model (COCO id for the baseline model). */
  rawCls?: number
}

/** Minimal ImageData-compatible pixel buffer (RGBA, row-major). */
export interface Pixels {
  data: Uint8ClampedArray
  width: number
  height: number
}

/** A sampled frame. `t` is in seconds from the start of its file. */
export interface FrameSample {
  t: number
  index: number
  /** Index of the source file when several clips are analysed together. */
  fileIndex: number
}

/** Play segment produced by segmentation. Times are seconds in the file timeline. */
export interface PlaySegment {
  fileIndex: number
  start: number
  end: number
  snapTime: number
  /** 0..1. File-boundary-only segments (no snap found) get a low confidence. */
  confidence: number
  /** Why this segment exists: detected snap, or fallback to the whole file. */
  source: 'motion' | 'file'
}

export interface TrackState {
  id: number
  box: Box
  score: number
  /** frames since the track was created */
  age: number
  /** 'tracked' = matched this frame, 'lost' = coasting on Kalman prediction */
  state: 'tracked' | 'lost'
}

/** One tracked object over time: per-frame boxes keyed by sample time. */
export interface TrackHistory {
  id: number
  cls: DetClass
  points: { t: number; box: Box }[]
}

/** Field coordinates in YARDS, absolute (not relative to the ball):
 *  x = lateral from the field centre line (negative = left sideline as seen from the
 *      camera's home side / offense view after normalisation),
 *  y = yards from the LEFT goal line (0..100, endzones -10..0 and 100..110). */
export interface FieldPoint {
  x: number
  y: number
}

export type TeamLabel = 'A' | 'B' | 'REF' | 'UNK'
