/**
 * Film AI lab: a dev harness (not a product route) that runs the whole engine
 * on a clip in a real browser and visualises every stage.
 *   npm run dev -> http://localhost:5173/lab/film-lab.html
 * Query params: detector=blob|rfdetr, model=<onnx url>, fps=5, auto=1 (run +
 * auto-calibrate from synthetic ground truth), maxsec=<seconds per segment>.
 */
import { useEffect, useMemo, useRef, useState } from 'react'
import { createRoot } from 'react-dom/client'
import '../../index.css'
import type { Play } from '../../playbook/model'
import { FilmAI } from './client'
import { DEFAULT_MODEL_URL } from './detector'
import { FieldCalibration, HALF_WIDTH, HASH_FROM_CENTER, landmark, type Landmark } from './homography'
import type { AnalysisResult, SegmentResult } from './pipeline'
import { toFieldTracks } from './pipeline'
import { reconstructPlay, type ReconstructedPlay } from './reconstruct'
import { tendencies, type TaggedPlay } from './tendencies'
import type { FieldPoint, TeamLabel } from './types'
import videoUrl from './testdata/synth-2plays.mp4?url'
import gtUrl from './testdata/synth-2plays.json?url'
import ortWasmUrl from 'onnxruntime-web/ort-wasm-simd-threaded.asyncify.wasm?url'

interface GroundTruth {
  width: number
  height: number
  plays: { snapTime: number; end: number; formation: string; front: string; type: 'run' | 'pass'; ball: FieldPoint }[]
  samples: { t: number; players: { gtId: string; team: string; field: FieldPoint }[] }[]
  calibration: { fieldPts: FieldPoint[]; imagePts: { x: number; y: number }[]; labels: string[] }
}

const qs = new URLSearchParams(location.search)
const FONT = '"Archivo", "Inter Variable", system-ui, sans-serif'

/** Team colours come from the theme engine's CSS vars, never hard-coded. */
function teamColors() {
  const cs = getComputedStyle(document.documentElement)
  const v = (n: string, d: string) => cs.getPropertyValue(n).trim() || d
  return { A: v('--primary', 'blue'), B: v('--secondary', 'red'), REF: v('--tertiary', 'gray'), UNK: v('--muted', 'gray'), ink: v('--text', 'black'), surface: v('--surface', 'white'), line: v('--border', 'gray') }
}

declare global {
  interface Window {
    __filmLab?: Record<string, unknown>
  }
}

function Lab() {
  const [status, setStatus] = useState<string[]>([])
  const [progress, setProgress] = useState('')
  const [result, setResult] = useState<AnalysisResult | null>(null)
  const [segIdx, setSegIdx] = useState(0)
  const [frameIdx, setFrameIdx] = useState(0)
  const [gt, setGt] = useState<GroundTruth | null>(null)
  const [src, setSrc] = useState<string | Blob>(videoUrl)
  const [cal, setCal] = useState<FieldCalibration | null>(null)
  const [taps, setTaps] = useState<{ img: { x: number; y: number }; field: FieldPoint }[]>([])
  const [tapYard, setTapYard] = useState(30)
  const [tapWhere, setTapWhere] = useState<Landmark>('leftHash')
  const [busy, setBusy] = useState(false)
  const ai = useMemo(() => new FilmAI(), [])
  const canvasRef = useRef<HTMLCanvasElement>(null)
  const videoRef = useRef<HTMLVideoElement>(null)
  const log = (s: string) => setStatus((p) => [...p.slice(-8), s])

  useEffect(() => {
    fetch(gtUrl).then((r) => r.json()).then(setGt)
  }, [])

  const detectorKind = (qs.get('detector') ?? 'blob') as 'blob' | 'rfdetr'
  const run = async () => {
    setBusy(true)
    setResult(null)
    const t0 = performance.now()
    try {
      const r = await ai.analyze({
        src,
        detector: detectorKind === 'rfdetr' ? { kind: 'rfdetr', config: { modelUrl: qs.get('model') ?? DEFAULT_MODEL_URL, ...(qs.get('model') ? { classMap: 'auto', expectedBytes: undefined, expectedSha256: undefined } : {}), wasmPaths: { wasm: new URL(ortWasmUrl, location.href).href }, backend: (qs.get('backend') as 'auto') ?? 'auto' } } : { kind: 'blob' },
        options: { fps: Number(qs.get('fps') ?? 5), maxSegmentSeconds: qs.get('maxsec') ? Number(qs.get('maxsec')) : undefined, wholeFile: qs.get('whole') === '1' },
        onProgress: (p) => setProgress(`${p.stage} ${p.done}/${p.total} ${p.note ?? ''}`),
        onStatus: log,
        forceVideoElement: qs.get('reader') === 'video',
      })
      setResult(r)
      setSegIdx(0)
      setFrameIdx(0)
      log(`done in ${((performance.now() - t0) / 1000).toFixed(1)} s; detection ${r.timings.detectFps.toFixed(2)} fps on ${r.timings.backend}`)
      window.__filmLab = { ...window.__filmLab, result: r, wallMs: performance.now() - t0 }
    } catch (e) {
      log(`ERROR ${String(e)}`)
      window.__filmLab = { ...window.__filmLab, error: String(e) }
    } finally {
      setBusy(false)
    }
  }

  const applyGtCalibration = () => {
    if (!gt) return
    setCal(new FieldCalibration(gt.calibration.imagePts, gt.calibration.fieldPts))
    setTaps(gt.calibration.imagePts.map((img, i) => ({ img, field: gt.calibration.fieldPts[i] })))
  }

  useEffect(() => {
    if (qs.get('auto') === '1' && gt) {
      applyGtCalibration()
      void run()
    }
  }, [gt])

  const seg: SegmentResult | undefined = result?.segments[segIdx]
  const frame = seg?.frames[frameIdx]
  const teamOf = useMemo(() => new Map<number, TeamLabel>(seg?.teams.labels ?? []), [seg])

  // Reconstruction for the selected segment.
  const recon: ReconstructedPlay | null = useMemo(() => {
    if (!seg || !cal) return null
    try {
      return reconstructPlay(toFieldTracks(seg, cal), { snapTime: seg.segment.snapTime, endTime: seg.segment.end, now: 1 })
    } catch (e) {
      console.warn(e)
      return null
    }
  }, [seg, cal])

  // Metrics vs synthetic ground truth.
  const metrics = useMemo(() => {
    if (!result || !gt || !cal) return null
    const snapErr = gt.plays.map((p) => {
      const best = result.segments.reduce((b, s) => (Math.abs(s.segment.snapTime - p.snapTime) < Math.abs(b - p.snapTime) ? s.segment.snapTime : b), Infinity)
      return Math.abs(best - p.snapTime)
    })
    // Position error: every tracked box at sample t vs the nearest GT player (field yards).
    const errs: number[] = []
    let matched = 0
    let gtCount = 0
    for (const s of result.segments)
      for (const f of s.frames) {
        const g = gt.samples.find((x) => Math.abs(x.t - f.t) < 0.02)
        if (!g) continue
        gtCount += g.players.length
        const used = new Set<string>()
        for (const tr of f.tracks) {
          if (tr.state !== 'tracked') continue
          const p = cal.boxToField(tr.box)
          let bd = Infinity
          let bid = ''
          for (const gp of g.players) {
            const d = Math.hypot(gp.field.x - p.x, gp.field.y - p.y)
            if (d < bd && !used.has(gp.gtId)) {
              bd = d
              bid = gp.gtId
            }
          }
          if (bd < 2) {
            used.add(bid)
            matched++
            errs.push(bd)
          }
        }
      }
    errs.sort((a, b) => a - b)
    const recons = result.segments.map((s) => {
      try {
        return reconstructPlay(toFieldTracks(s, cal), { snapTime: s.segment.snapTime, endTime: s.segment.end, now: 1 })
      } catch {
        return null
      }
    })
    const plays = gt.plays.map((p, i) => ({ gt: p.formation, guess: recons[i]?.formations[0]?.name, conf: recons[i]?.formations[0]?.confidence, gtType: p.type, type: recons[i]?.runPass.type, pPass: recons[i]?.runPass.pPass, front: recons[i]?.fronts[0]?.name, attack: recons[i]?.attack, los: recons[i] && +recons[i]!.los.toFixed(1), ball: recons[i] && { x: +recons[i]!.ball.x.toFixed(1), y: +recons[i]!.ball.y.toFixed(1) }, warnings: recons[i]?.warnings }))
    const m = {
      segments: result.segments.length,
      gtPlays: gt.plays.length,
      snapErrS: snapErr.map((e) => +e.toFixed(2)),
      recall: gtCount ? +(matched / gtCount).toFixed(3) : 0,
      medianPosErrYd: errs.length ? +errs[errs.length >> 1].toFixed(2) : null,
      p90PosErrYd: errs.length ? +errs[Math.floor(errs.length * 0.9)].toFixed(2) : null,
      tracks: result.segments.map((s) => s.histories.length),
      teamSeparation: result.segments.map((s) => +s.teams.separation.toFixed(1)),
      plays,
      detectFps: +result.timings.detectFps.toFixed(2),
      backend: result.timings.backend,
    }
    return m
  }, [result, gt, cal])
  useEffect(() => {
    if (metrics) window.__filmLab = { ...window.__filmLab, metrics }
  }, [metrics])

  const tend = useMemo(() => {
    if (!metrics) return null
    // Demo tags: the engine's run/pass guesses with hand-entered situation tags.
    const tags: TaggedPlay[] = metrics.plays.map((p, i) => ({ down: (i === 0 ? 3 : 1) as 1 | 3, distance: i === 0 ? 8 : 10, hash: i === 0 ? 'R' : 'M', formation: p.guess, playType: p.type ?? 'other' }))
    return tendencies(tags, 1)
  }, [metrics])

  // Draw the frame + overlays.
  useEffect(() => {
    const cv = canvasRef.current
    const v = videoRef.current
    if (!cv || !v || !seg || !frame) return
    let cancelled = false
    const draw = () => {
      if (cancelled) return
      const c = teamColors()
      const ctx = cv.getContext('2d')!
      cv.width = seg.frameSize.width
      cv.height = seg.frameSize.height
      ctx.drawImage(v, 0, 0, cv.width, cv.height)
      ctx.font = `700 12px ${FONT}`
      for (const tr of frame.tracks) {
        const team = teamOf.get(tr.id) ?? 'UNK'
        ctx.strokeStyle = c[team]
        ctx.lineWidth = tr.state === 'tracked' ? 2 : 1
        ctx.setLineDash(tr.state === 'tracked' ? [] : [4, 3])
        ctx.strokeRect(tr.box.x, tr.box.y, tr.box.w, tr.box.h)
        ctx.setLineDash([])
        const label = `${tr.id}`
        const w = ctx.measureText(label).width + 6
        ctx.fillStyle = c[team]
        ctx.fillRect(tr.box.x, tr.box.y - 15, w, 15)
        ctx.fillStyle = c.surface
        ctx.fillText(label, tr.box.x + 3, tr.box.y - 3)
      }
      for (const tp of taps) {
        ctx.strokeStyle = c.ink
        ctx.lineWidth = 2
        ctx.strokeRect(tp.img.x - 5, tp.img.y - 5, 10, 10)
      }
    }
    v.currentTime = frame.t + 0.001
    const onSeek = () => draw()
    v.addEventListener('seeked', onSeek, { once: true })
    return () => {
      cancelled = true
      v.removeEventListener('seeked', onSeek)
    }
  }, [seg, frame, teamOf, taps])

  const onCanvasClick = (e: React.PointerEvent<HTMLCanvasElement>) => {
    const cv = canvasRef.current!
    const r = cv.getBoundingClientRect()
    const img = { x: ((e.clientX - r.left) / r.width) * cv.width, y: ((e.clientY - r.top) / r.height) * cv.height }
    const next = [...taps, { img, field: landmark(tapYard, tapWhere, HASH_FROM_CENTER.hs) }].slice(-8)
    setTaps(next)
    if (next.length >= 4) {
      try {
        setCal(new FieldCalibration(next.map((t) => t.img), next.map((t) => t.field)))
      } catch (err) {
        log(String(err))
      }
    }
  }

  return (
    <div className="min-h-full bg-bg text-ink p-4" style={{ fontFamily: FONT }}>
      <header className="flex flex-wrap items-center gap-3 border-b border-line pb-3 mb-3">
        <h1 className="text-2xl font-black uppercase tracking-tight">Film AI lab</h1>
        <span className="text-muted text-sm">detector: {detectorKind}{detectorKind === 'rfdetr' ? ` (${qs.get('model') ?? 'default HF url'})` : ''}</span>
        <label className="min-h-11 px-3 flex items-center border border-line bg-surface cursor-pointer text-sm font-bold">
          Load clip
          <input type="file" accept="video/*" className="hidden" onChange={(e) => e.target.files?.[0] && setSrc(e.target.files[0])} />
        </label>
        <button className="min-h-11 px-4 bg-primary text-on-primary font-bold uppercase disabled:opacity-50" disabled={busy} onClick={run} data-testid="run">
          {busy ? 'Analysing...' : 'Analyse'}
        </button>
        <button className="min-h-11 px-4 border border-line bg-surface font-bold uppercase" onClick={applyGtCalibration} disabled={!gt}>
          Use synthetic GT taps
        </button>
        <span className="text-sm tabular-nums" data-testid="progress">{progress}</span>
      </header>

      <div className="grid gap-4" style={{ gridTemplateColumns: 'minmax(0, 3fr) minmax(280px, 2fr)' }}>
        <section>
          <video ref={videoRef} src={typeof src === 'string' ? src : URL.createObjectURL(src)} muted playsInline preload="auto" className="hidden" />
          <canvas ref={canvasRef} onPointerDown={onCanvasClick} className="w-full border border-line bg-surface-2 touch-none" style={{ aspectRatio: seg ? `${seg.frameSize.width}/${seg.frameSize.height}` : '16/9' }} data-testid="frame" />
          {seg && (
            <div className="flex items-center gap-3 mt-2">
              <input type="range" min={0} max={seg.frames.length - 1} value={frameIdx} onChange={(e) => setFrameIdx(+e.target.value)} className="flex-1 min-h-11" aria-label="frame" />
              <span className="tabular-nums text-sm w-40">
                t={frame?.t.toFixed(1)}s, {frame?.tracks.filter((t) => t.state === 'tracked').length} tracks
              </span>
            </div>
          )}
          <div className="flex flex-wrap items-center gap-2 mt-2 text-sm">
            <span className="font-bold uppercase">Calibrate:</span> tap the frame at
            <input type="number" value={tapYard} onChange={(e) => setTapYard(+e.target.value)} className="w-16 min-h-11 border border-line bg-surface px-2" aria-label="yard line" />
            yd line x
            <select value={tapWhere} onChange={(e) => setTapWhere(e.target.value as Landmark)} className="min-h-11 border border-line bg-surface px-2">
              {(['leftSideline', 'leftHash', 'center', 'rightHash', 'rightSideline'] as Landmark[]).map((l) => (
                <option key={l}>{l}</option>
              ))}
            </select>
            <span className="text-muted">{taps.length} taps{cal ? `, reprojection error ${cal.error.toFixed(3)} yd` : ' (need 4)'}</span>
            <button className="min-h-11 px-3 border border-line" onClick={() => (setTaps([]), setCal(null))}>
              Reset
            </button>
          </div>
          <EnergyChart result={result} segIdx={segIdx} gt={gt} />
          <ul className="text-xs text-muted mt-2 font-mono">{status.map((s, i) => <li key={i}>{s}</li>)}</ul>
        </section>

        <aside className="flex flex-col gap-3">
          {result && (
            <div className="flex gap-2 flex-wrap">
              {result.segments.map((s, i) => (
                <button key={i} onClick={() => (setSegIdx(i), setFrameIdx(0))} className={`min-h-11 px-3 border text-sm font-bold ${i === segIdx ? 'bg-primary text-on-primary border-primary' : 'border-line bg-surface'}`}>
                  Play {i + 1}: snap {s.segment.snapTime.toFixed(1)}s ({Math.round(s.segment.confidence * 100)}%)
                </button>
              ))}
            </div>
          )}
          <Minimap seg={seg} frameT={frame?.t} cal={cal} teamOf={teamOf} gt={gt} />
          {recon && <ReconPanel r={recon} />}
          {metrics && (
            <div className="border border-line bg-surface p-3 text-sm" data-testid="metrics">
              <h2 className="font-black uppercase mb-1">Vs ground truth</h2>
              <pre className="whitespace-pre-wrap text-xs">{JSON.stringify(metrics, null, 1)}</pre>
            </div>
          )}
          {tend && (
            <div className="border border-line bg-surface p-3 text-sm">
              <h2 className="font-black uppercase mb-1">Tendencies (demo tags)</h2>
              <table className="w-full text-xs tabular-nums">
                <tbody>
                  {tend.byDownDistance.map((d) => (
                    <tr key={d.key}>
                      <td>{d.key}</td>
                      <td>{d.split.n} plays</td>
                      <td>run {Math.round(d.split.runPct * 100)}%</td>
                      <td>pass {Math.round(d.split.passPct * 100)}%</td>
                    </tr>
                  ))}
                  {tend.byFormation.map((f) => (
                    <tr key={f.formation}>
                      <td colSpan={2}>{f.formation}</td>
                      <td colSpan={2}>{Math.round(f.pct * 100)}% of snaps</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </aside>
      </div>
    </div>
  )
}

function EnergyChart({ result, segIdx, gt }: { result: AnalysisResult | null; segIdx: number; gt: GroundTruth | null }) {
  if (!result || !result.energy.length) return null
  const W = 800
  const H = 90
  const e = result.energy
  const max = Math.max(...e, 1e-6)
  const x = (i: number) => (i / (e.length - 1)) * W
  const xt = (t: number) => (t * result.fps / (e.length - 1)) * W
  const c = teamColors()
  return (
    <svg viewBox={`0 0 ${W} ${H}`} className="w-full mt-2 border border-line bg-surface" aria-label="motion energy">
      {result.segments.map((s, i) => (
        <rect key={i} x={xt(s.segment.start)} y={0} width={xt(s.segment.end) - xt(s.segment.start)} height={H} fill={c.A} opacity={i === segIdx ? 0.18 : 0.08} />
      ))}
      <polyline fill="none" stroke={c.ink} strokeWidth={1.5} points={e.map((v, i) => `${x(i)},${H - (v / max) * (H - 10) - 2}`).join(' ')} />
      {result.segments.map((s, i) => <line key={i} x1={xt(s.segment.snapTime)} x2={xt(s.segment.snapTime)} y1={0} y2={H} stroke={c.A} strokeWidth={2} />)}
      {gt?.plays.map((p, i) => <line key={i} x1={xt(p.snapTime)} x2={xt(p.snapTime)} y1={0} y2={H} stroke={c.B} strokeDasharray="4 3" strokeWidth={2} />)}
      <text x={4} y={12} fontSize={11} fontFamily={FONT} fill={c.ink}>motion energy | solid: detected snap | dashed: true snap</text>
    </svg>
  )
}

/** Top-down field: tracked players at the current frame mapped through the homography. */
function Minimap({ seg, frameT, cal, teamOf, gt }: { seg?: SegmentResult; frameT?: number; cal: FieldCalibration | null; teamOf: Map<number, TeamLabel>; gt: GroundTruth | null }) {
  const c = teamColors()
  const y0 = 15
  const y1 = 65
  const S = 9 // px per yard
  const W = (y1 - y0) * S
  const H = HALF_WIDTH * 2 * S
  const px = (p: FieldPoint) => ({ x: (p.y - y0) * S, y: (p.x + HALF_WIDTH) * S })
  const frame = seg?.frames.find((f) => f.t === frameT)
  const g = gt?.samples.find((s) => frameT !== undefined && Math.abs(s.t - frameT) < 0.02)
  return (
    <svg viewBox={`0 0 ${W} ${H}`} className="w-full border border-line bg-surface-2" data-testid="minimap" aria-label="top-down minimap">
      {Array.from({ length: (y1 - y0) / 5 + 1 }, (_, i) => y0 + i * 5).map((yl) => (
        <g key={yl}>
          <line x1={(yl - y0) * S} x2={(yl - y0) * S} y1={0} y2={H} stroke={c.line} strokeWidth={yl % 10 === 0 ? 2 : 1} />
          {yl % 10 === 0 && <text x={(yl - y0) * S + 3} y={12} fontSize={11} fontFamily={FONT} fill={c.ink}>{yl <= 50 ? yl : 100 - yl}</text>}
        </g>
      ))}
      {[-HASH_FROM_CENTER.hs, HASH_FROM_CENTER.hs].map((h) => <line key={h} x1={0} x2={W} y1={(h + HALF_WIDTH) * S} y2={(h + HALF_WIDTH) * S} stroke={c.line} strokeDasharray="2 7" />)}
      {g?.players.map((p) => {
        const q = px(p.field)
        return <rect key={p.gtId} x={q.x - 5} y={q.y - 5} width={10} height={10} fill="none" stroke={c.ink} strokeOpacity={0.35} />
      })}
      {cal &&
        frame?.tracks.map((tr) => {
          const q = px(cal.boxToField(tr.box))
          const team = teamOf.get(tr.id) ?? 'UNK'
          return (
            <g key={tr.id} opacity={tr.state === 'tracked' ? 1 : 0.4}>
              <circle cx={q.x} cy={q.y} r={6} fill={c[team]} />
              <text x={q.x + 7} y={q.y + 4} fontSize={10} fontFamily={FONT} fontWeight={700} fill={c.ink}>{tr.id}</text>
            </g>
          )
        })}
      {!cal && <text x={10} y={H / 2} fontSize={14} fontFamily={FONT} fill={c.ink}>Calibrate (4 taps) to see the top-down view</text>}
      <text x={W - 250} y={H - 6} fontSize={10} fontFamily={FONT} fill={c.ink}>filled: tracked (team colour) | squares: truth</text>
    </svg>
  )
}

function ReconPanel({ r }: { r: ReconstructedPlay }) {
  return (
    <div className="border border-line bg-surface p-3 text-sm" data-testid="recon">
      <h2 className="font-black uppercase">Reconstructed play</h2>
      <p>
        <b>{r.formations[0]?.name}</b> vs <b>{r.fronts[0]?.name}</b>: {r.runPass.type.toUpperCase()} (p(pass)={r.runPass.pPass}, conf {Math.round(r.runPass.confidence * 100)}%)
      </p>
      <p className="text-muted text-xs">
        Alternatives: {r.formations.slice(1, 4).map((m) => `${m.name} ${Math.round(m.confidence * 100)}%`).join(', ')}
      </p>
      <PlaySketch play={r.offense} />
      {r.warnings.length > 0 && <p className="text-xs text-secondary-text">{r.warnings.join('; ')}</p>}
    </div>
  )
}

/** Minimal play diagram straight from the model.ts Play the engine produced. */
function PlaySketch({ play }: { play: Play }) {
  const c = teamColors()
  const S = 7
  const X = (x: number) => (x + 27) * S
  const Y = (y: number) => (20 - y) * S
  return (
    <svg viewBox={`0 0 ${54 * S} ${32 * S}`} className="w-full mt-2 bg-surface-2 border border-line" aria-label="reconstructed play diagram">
      <line x1={0} x2={54 * S} y1={Y(0)} y2={Y(0)} stroke={c.line} strokeWidth={2} />
      {play.players.map((p) => {
        const col = p.team === 'O' ? c.A : c.B
        return (
          <g key={p.id}>
            {p.actions.map((a, i) => (
              <polyline key={i} fill="none" stroke={col} strokeWidth={1.5} strokeDasharray={a.kind === 'block' ? '3 2' : undefined} points={[p.at, ...a.path].map((v) => `${X(v.x)},${Y(v.y)}`).join(' ')} />
            ))}
            {p.team === 'O' ? <circle cx={X(p.at.x)} cy={Y(p.at.y)} r={5} fill={col} /> : <text x={X(p.at.x) - 4} y={Y(p.at.y) + 4} fontSize={11} fontWeight={900} fill={col} fontFamily={FONT}>X</text>}
            <text x={X(p.at.x) + 6} y={Y(p.at.y) - 4} fontSize={8} fill={c.ink} fontFamily={FONT}>{p.id}</text>
          </g>
        )
      })}
    </svg>
  )
}

// No StrictMode: its double-invoked effects would start two analyses in auto mode.
createRoot(document.getElementById('root')!).render(<Lab />)
