import { ByteTracker, type ByteTrackOptions } from './bytetrack'
import type { Detector } from './detector'
import { type Frame, getPixels, type ReadOptions, type VideoInfo } from './frameReader'
import type { FieldCalibration } from './homography'
import { MotionMeter, toGray } from './motion'
import type { FieldTrack } from './reconstruct'
import { segmentPlays, type SegmentOptions } from './segment'
import { jerseySample, type JerseySample, type Lab, splitTeams } from './teams'
import type { Box, PlaySegment, TeamLabel, TrackHistory } from './types'

/**
 * Orchestrates one file: motion pass -> segmentation -> detection + tracking +
 * team split per segment. Pure engine code: give it a frame source and a
 * detector; it runs equally in a Web Worker (WebCodecs) or on the main thread.
 */
export interface FrameSourceLike {
  info: VideoInfo
  frames(o?: ReadOptions): AsyncGenerator<Frame>
}

export interface AnalyzeOptions {
  fps?: number
  /** width of frames for the motion pass */
  motionWidth?: number
  /** width of frames for detection */
  detectWidth?: number
  segment?: Omit<SegmentOptions, 'fps'>
  tracker?: ByteTrackOptions
  /** skip segmentation and analyse the whole file as one play window */
  wholeFile?: boolean
  /** cap detection to the first N seconds of each segment (speed) */
  maxSegmentSeconds?: number
  fileIndex?: number
}

export interface FrameResult {
  t: number
  detections: number
  tracks: { id: number; box: Box; state: 'tracked' | 'lost' }[]
  detectMs: number
}

export interface SegmentResult {
  segment: PlaySegment
  frames: FrameResult[]
  histories: TrackHistory[]
  teams: { labels: [number, TeamLabel][]; centers: Lab[]; separation: number }
  frameSize: { width: number; height: number }
}

export interface AnalysisResult {
  info: VideoInfo
  energy: number[]
  fps: number
  segments: SegmentResult[]
  timings: { motionMs: number; detectMs: number; detectFrames: number; detectFps: number; backend: string }
}

export type Progress = (p: { stage: 'motion' | 'detect' | 'done'; done: number; total: number; note?: string }) => void

export async function analyzeVideo(src: FrameSourceLike, detector: Detector, o: AnalyzeOptions = {}, onProgress?: Progress): Promise<AnalysisResult> {
  const fps = o.fps ?? 5
  const info = src.info
  const totalSamples = Math.ceil(info.duration * fps)
  const nowMs = () => (typeof performance !== 'undefined' ? performance.now() : Date.now())

  // ---- pass 1: motion energy
  const t0 = nowMs()
  const energy: number[] = []
  let segments: PlaySegment[]
  if (o.wholeFile) {
    segments = [{ fileIndex: o.fileIndex ?? 0, start: 0, end: info.duration, snapTime: 0, confidence: 0.2, source: 'file' }]
  } else {
    const meter = new MotionMeter()
    for await (const f of src.frames({ fps, maxWidth: o.motionWidth ?? 160 })) {
      const px = getPixels(f.image, f.width, f.height)
      energy.push(meter.push(toGray(px).data).changed)
      if (f.index % 10 === 0) onProgress?.({ stage: 'motion', done: f.index, total: totalSamples })
    }
    segments = segmentPlays(energy, { fps, ...o.segment }, o.fileIndex ?? 0)
  }
  const motionMs = nowMs() - t0

  // ---- pass 2: detection + tracking per segment
  let detectMs = 0
  let detectFrames = 0
  const results: SegmentResult[] = []
  const detTotal = segments.reduce((s, g) => s + Math.ceil((Math.min(g.end, g.start + (o.maxSegmentSeconds ?? Infinity)) - g.start) * fps), 0)
  for (const seg of segments) {
    const tracker = new ByteTracker(o.tracker)
    const jerseys = new Map<number, JerseySample[]>()
    const frames: FrameResult[] = []
    let frameSize = { width: 0, height: 0 }
    const end = Math.min(seg.end, seg.start + (o.maxSegmentSeconds ?? Infinity))
    for await (const f of src.frames({ fps, maxWidth: o.detectWidth ?? 960, start: seg.start, end })) {
      const px = getPixels(f.image, f.width, f.height)
      frameSize = { width: f.width, height: f.height }
      const s = nowMs()
      const dets = await detector.detect(px)
      const dms = nowMs() - s
      detectMs += dms
      detectFrames++
      const players = dets.filter((d) => d.cls === 'player' || d.cls === 'referee')
      const tracks = tracker.update(players, f.t)
      for (const tr of tracks) {
        if (tr.state !== 'tracked') continue
        const arr = jerseys.get(tr.id) ?? []
        if (arr.length < 12) {
          const js = jerseySample(px, tr.box, 2)
          if (js) arr.push(js)
        }
        jerseys.set(tr.id, arr)
      }
      frames.push({ t: f.t, detections: dets.length, tracks: tracks.map((t) => ({ id: t.id, box: t.box, state: t.state })), detectMs: dms })
      onProgress?.({ stage: 'detect', done: detectFrames, total: detTotal, note: `${dets.length} dets, ${dms.toFixed(0)} ms` })
    }
    const histories = tracker.histories(2)
    const keep = new Map([...jerseys].filter(([id]) => histories.some((h) => h.id === id)))
    const teams = splitTeams(keep)
    results.push({ segment: seg, frames, histories, teams: { labels: [...teams.labels], centers: teams.centers, separation: teams.separation }, frameSize })
  }
  onProgress?.({ stage: 'done', done: 1, total: 1 })
  return {
    info,
    energy,
    fps,
    segments: results,
    timings: { motionMs, detectMs, detectFrames, detectFps: detectFrames ? 1000 / (detectMs / detectFrames) : 0, backend: detector.backend },
  }
}

/**
 * Map a segment's tracks to the field. Box coordinates are in the analysed
 * frame size; the calibration must be in the same pixel space (scale clicks
 * from the display size before building it).
 */
export function toFieldTracks(seg: SegmentResult, cal: FieldCalibration): FieldTrack[] {
  const labels = new Map(seg.teams.labels)
  return seg.histories.map((h) => ({
    id: h.id,
    team: labels.get(h.id) ?? 'UNK',
    pts: h.points.map((p) => ({ t: p.t, p: cal.boxToField(p.box) })),
  }))
}
