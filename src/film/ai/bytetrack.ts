import { linearAssignment } from './hungarian'
import { boxToZ, kfInitiate, kfPredict, kfUpdate, type KState, zToBox } from './kalman'
import type { Box, DetClass, TrackHistory, TrackState } from './types'

/**
 * ByteTrack (Zhang et al. 2022) in TypeScript.
 *  1. Kalman-predict every track.
 *  2. Match HIGH-score detections to tracked + lost tracks (IoU, score-fused).
 *  3. Match LOW-score detections to the remaining tracked tracks (recovers
 *     occluded players whose score dropped: the "BYTE" idea).
 *  4. Match leftover high detections to unconfirmed (1-frame-old) tracks.
 *  5. Unmatched tracks -> lost; lost too long -> removed. New tracks from
 *     unmatched high detections.
 *
 * Film is sampled at ~5 fps, much lower than the 30 fps ByteTrack was tuned
 * for, so IoU is computed on boxes expanded by `bufferScale` (C-BIoU, Yang et al.
 * 2023), which keeps fast-moving players associated across frames.
 */
export interface ByteTrackOptions {
  trackThresh?: number
  lowThresh?: number
  /** new tracks need score >= trackThresh + newTrackMargin */
  newTrackMargin?: number
  /** max cost (1 - IoU) for the first association */
  matchThresh?: number
  /** frames a lost track is kept before removal */
  trackBuffer?: number
  /** box expansion ratio for buffered IoU (0 = plain IoU) */
  bufferScale?: number
  /** multiply IoU by det score in the first association (as in ByteTrack's fuse_score) */
  fuseScore?: boolean
}

interface STrack {
  id: number
  kf: KState
  score: number
  cls: DetClass
  state: 'new' | 'tracked' | 'lost' | 'removed'
  confirmed: boolean
  startFrame: number
  lastFrame: number
}

export function iou(a: { x: number; y: number; w: number; h: number }, b: { x: number; y: number; w: number; h: number }, buffer = 0): number {
  const ex = (r: typeof a) => ({ x: r.x - (r.w * buffer) / 2, y: r.y - (r.h * buffer) / 2, w: r.w * (1 + buffer), h: r.h * (1 + buffer) })
  const A = buffer ? ex(a) : a
  const B = buffer ? ex(b) : b
  const ix = Math.max(0, Math.min(A.x + A.w, B.x + B.w) - Math.max(A.x, B.x))
  const iy = Math.max(0, Math.min(A.y + A.h, B.y + B.h) - Math.max(A.y, B.y))
  const inter = ix * iy
  const uni = A.w * A.h + B.w * B.h - inter
  return uni > 0 ? inter / uni : 0
}

export class ByteTracker {
  private tracks: STrack[] = []
  private frame = 0
  private nextId = 1
  private hist = new Map<number, TrackHistory>()
  readonly o: Required<ByteTrackOptions>

  constructor(opts: ByteTrackOptions = {}) {
    this.o = {
      trackThresh: 0.5,
      lowThresh: 0.1,
      newTrackMargin: 0.1,
      matchThresh: 0.8,
      trackBuffer: 15,
      bufferScale: 0.5,
      fuseScore: true,
      ...opts,
    }
  }

  private box(t: STrack): Box {
    return { ...zToBox(t.kf.mean), score: t.score, cls: t.cls }
  }

  private cost(tracks: STrack[], dets: Box[], fuse: boolean): number[][] {
    return tracks.map((t) => {
      const tb = zToBox(t.kf.mean)
      return dets.map((d) => {
        if (d.cls !== t.cls) return 1
        const v = iou(tb, d, this.o.bufferScale)
        return 1 - (fuse ? v * d.score : v)
      })
    })
  }

  private apply(t: STrack, d: Box) {
    t.kf = kfUpdate(t.kf, boxToZ(d))
    t.score = d.score
    t.state = 'tracked'
    t.confirmed = true
    t.lastFrame = this.frame
  }

  /** Feed one frame's detections. `time` (seconds) is stored in the histories. */
  update(dets: Box[], time = this.frame): TrackState[] {
    this.frame++
    const o = this.o
    const high = dets.filter((d) => d.score >= o.trackThresh)
    const low = dets.filter((d) => d.score >= o.lowThresh && d.score < o.trackThresh)

    for (const t of this.tracks) t.kf = kfPredict(t.kf)
    const confirmedPool = this.tracks.filter((t) => t.confirmed && (t.state === 'tracked' || t.state === 'lost'))
    const unconfirmed = this.tracks.filter((t) => !t.confirmed && t.state === 'new')

    // 1st association: high dets vs confirmed tracked + lost.
    const a1 = linearAssignment(this.cost(confirmedPool, high, o.fuseScore), o.matchThresh, high.length)
    for (const [ti, di] of a1.matches) this.apply(confirmedPool[ti], high[di])
    const remainHigh = a1.unmatchedCols.map((j) => high[j])

    // 2nd association: low dets vs remaining *tracked* (not lost) tracks.
    const rTracked = a1.unmatchedRows.map((i) => confirmedPool[i]).filter((t) => t.state === 'tracked')
    const a2 = linearAssignment(this.cost(rTracked, low, false), 0.5, low.length)
    for (const [ti, di] of a2.matches) this.apply(rTracked[ti], low[di])
    for (const i of a2.unmatchedRows) rTracked[i].state = 'lost'

    // 3rd: unconfirmed tracks vs leftover high dets.
    const a3 = linearAssignment(this.cost(unconfirmed, remainHigh, o.fuseScore), 0.7, remainHigh.length)
    for (const [ti, di] of a3.matches) this.apply(unconfirmed[ti], remainHigh[di])
    for (const i of a3.unmatchedRows) unconfirmed[i].state = 'removed'

    // New tracks.
    for (const j of a3.unmatchedCols) {
      const d = remainHigh[j]
      if (d.score < o.trackThresh + o.newTrackMargin) continue
      const t: STrack = {
        id: this.nextId++,
        kf: kfInitiate(boxToZ(d)),
        score: d.score,
        cls: d.cls,
        state: 'new',
        // Like ByteTrack, tracks born on the first frame are confirmed immediately.
        confirmed: this.frame === 1,
        startFrame: this.frame,
        lastFrame: this.frame,
      }
      if (t.confirmed) t.state = 'tracked'
      this.tracks.push(t)
    }

    // Age out lost tracks.
    for (const t of this.tracks) if (t.state === 'lost' && this.frame - t.lastFrame > o.trackBuffer) t.state = 'removed'
    this.tracks = this.tracks.filter((t) => t.state !== 'removed')

    const out: TrackState[] = []
    for (const t of this.tracks) {
      if (!t.confirmed) continue
      const box = this.box(t)
      if (t.state === 'tracked') {
        let h = this.hist.get(t.id)
        if (!h) this.hist.set(t.id, (h = { id: t.id, cls: t.cls, points: [] }))
        h.points.push({ t: time, box })
      }
      out.push({ id: t.id, box, score: t.score, age: this.frame - t.startFrame, state: t.state === 'lost' ? 'lost' : 'tracked' })
    }
    return out
  }

  /** All tracks ever confirmed, with their matched (not predicted) boxes over time. */
  histories(minPoints = 1): TrackHistory[] {
    return [...this.hist.values()].filter((h) => h.points.length >= minPoints)
  }

  reset() {
    this.tracks = []
    this.frame = 0
    this.nextId = 1
    this.hist.clear()
  }
}
