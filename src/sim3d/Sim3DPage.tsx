/**
 * 3D play simulation route. Takes a Play (and optionally the opposing Play), bakes a deterministic
 * simulation (./sim.ts) and plays it back on a procedural stadium with instanced athletes,
 * Rapier tackles, camera presets (incl. first-person "player eyes"), tap-to-inspect assignments
 * and a "where do you go?" quiz.
 */
import { PerformanceMonitor } from '@react-three/drei'
import { Canvas, useFrame, useThree, type ThreeEvent } from '@react-three/fiber'
import { Physics } from '@react-three/rapier'
import { useReducedMotion } from 'motion/react'
import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import * as THREE from 'three'
import { RoomEnvironment } from 'three/examples/jsm/environments/RoomEnvironment.js'
import { useApp } from '../app/store'
import { buildDefense } from '../playbook/library'
import type { DefenseCall, Play, Vec } from '../playbook/model'
import { Button, Chip, Jersey, Panel, Segmented, Slab } from '../ui/kit'
import { ReadsLayer, readCaption } from './reads'
import { describeAssignment, quizScore, quizTarget } from './assign'
import { Athletes } from './athletes'
import { Ball } from './ball'
import { baseCall, DefensePicker } from './DefensePicker'
import { CAMERA_PRESETS, CameraRig, type CameraPreset, type CustomCam } from './camera'
import { SceneCtx, type Playback, type RigOut, type RootOverride, type SceneShared } from './context'
import { hex, readTeamColors, type TeamColors } from './kit'
import { TacklePhysics } from './physics'
import { QuizMarkers, Routes } from './routes'
import { sampleBall, simulate, type SimResult } from './sim'
import { Sky, Stadium } from './stadium'

export interface Sim3DApi {
  setTime(t: number): void
  play(): void
  pause(): void
  setPreset(p: CameraPreset): void
  /** fixed camera in sim yards (x, y downfield, height); switches to the 'custom' preset */
  setCamera(c: CustomCam): void
  select(i: number): void
  findPlayer(key: string): number
  sim: SimResult
  fps(): number
  three?: unknown
}

export interface Sim3DPageProps {
  play: Play
  /** the other side of the ball (defense for an offensive play, or vice versa) */
  opposing?: Play | null
  teamName?: string
  initialCamera?: CameraPreset
  autoPlay?: boolean
  onClose?: () => void
  /** test / embedding hook */
  apiRef?: React.RefObject<Sim3DApi | null>
  showFps?: boolean
  /** defense to run an offensive play against: a library call, or null for `opposing`. Default: the team's base defense. */
  initialDefense?: DefenseCall | null
}

const SPEEDS = ['0.25', '0.5', '1', '1.5', '2'] as const
type SpeedId = (typeof SPEEDS)[number]

type Quiz =
  | { phase: 'armed'; player: number }
  | { phase: 'ask'; player: number; guess: Vec | null }
  | { phase: 'reveal'; player: number; guess: Vec; answer: Vec; score: number }

// ------------------------------------------------------------------ in-canvas helpers

function Driver({ pb, sim, onTick, onEnd, onSnapPause, quizArmed, fpsRef }: {
  pb: Playback; sim: SimResult; onTick: (t: number) => void; onEnd: () => void; onSnapPause: () => void; quizArmed: boolean
  fpsRef: React.RefObject<number>
}) {
  const acc = useRef(0)
  const fpsAcc = useRef({ n: 0, t: 0 })
  useFrame((_, delta) => {
    const d = Math.min(delta, 0.1)
    if (pb.playing) {
      const before = pb.t
      pb.t = Math.min(sim.tEnd, pb.t + d * pb.speed)
      if (quizArmed && before < 0 && pb.t >= 0) {
        pb.t = 0
        pb.playing = false
        onSnapPause()
      }
      if (pb.t >= sim.tEnd) { pb.playing = false; onEnd() }
    }
    acc.current += delta
    if (acc.current > 0.08) { acc.current = 0; onTick(pb.t) }
    const f = fpsAcc.current
    f.n++; f.t += delta
    if (f.t > 0.5) { fpsRef.current = f.n / f.t; f.n = 0; f.t = 0 }
  }, -10)
  // clear the "jumped" flag after everyone has seen it
  useFrame(() => { pb.jumped = false }, 0)
  return null
}

function Lights({ pb, sim }: { pb: Playback; sim: SimResult }) {
  const key = useRef<THREE.DirectionalLight>(null)
  const ball = useMemo(() => ({ x: 0, y: 0, z: 0, holder: -1, spin: 0 }), [])
  const { gl, scene } = useThree()
  useEffect(() => {
    const pm = new THREE.PMREMGenerator(gl)
    const env = pm.fromScene(new RoomEnvironment(), 0.04).texture
    scene.environment = env
    scene.environmentIntensity = 0.45
    return () => { env.dispose(); pm.dispose(); scene.environment = null }
  }, [gl, scene])
  useFrame(() => {
    const l = key.current
    if (!l) return
    const b = sampleBall(sim, pb.t, ball)
    const z = THREE.MathUtils.clamp(-b.y, -40, 40)
    // stadium lights: shadows follow the action so the shadow map stays sharp
    l.position.set(-28, 55, z + 22)
    l.target.position.set(0, 0, z - 2)
    l.target.updateMatrixWorld()
  })
  return (
    <>
      <hemisphereLight args={['#a9b8ee', '#1a2614', 0.55]} />
      <directionalLight ref={key} intensity={2.6} color="#fff6e8" castShadow
        shadow-mapSize={[2048, 2048]} shadow-bias={-0.0004} shadow-normalBias={0.03}
        shadow-camera-left={-38} shadow-camera-right={38} shadow-camera-top={38} shadow-camera-bottom={-38} shadow-camera-near={10} shadow-camera-far={140} />
      <directionalLight position={[40, 45, -30]} intensity={0.9} color="#dfe8ff" />
      <directionalLight position={[10, 30, 60]} intensity={0.5} color="#fff0dc" />
    </>
  )
}

/** Lets tests / embedders reach the three.js state (camera, renderer info). */
function ExposeState({ apiRef }: { apiRef?: React.RefObject<Sim3DApi | null> }) {
  const state = useThree()
  useEffect(() => {
    if (apiRef?.current) apiRef.current.three = state
  })
  return null
}

function QuizGround({ onPoint }: { onPoint: (v: Vec) => void }) {
  const dragging = useRef(false)
  const pick = (e: ThreeEvent<PointerEvent>) => onPoint({ x: e.point.x, y: -e.point.z })
  return (
    <mesh rotation={[-Math.PI / 2, 0, 0]} position={[0, 0.02, 0]}
      onPointerDown={(e) => { e.stopPropagation(); dragging.current = true; pick(e) }}
      onPointerMove={(e) => { if (dragging.current) pick(e) }}
      onPointerUp={() => { dragging.current = false }}
      onPointerLeave={() => { dragging.current = false }}>
      <planeGeometry args={[70, 130]} />
      <meshBasicMaterial transparent opacity={0} depthWrite={false} colorWrite={false} />
    </mesh>
  )
}

// ------------------------------------------------------------------ overlay bits

function ScoreBug({ play, opp, t, result }: { play: Play; opp: Play; t: number; result: string | null }) {
  const clock = t < 0 ? `Pre-snap ${Math.abs(t).toFixed(1)}` : `+${t.toFixed(1)}s`
  return (
    <div className="pointer-events-auto flex items-stretch shadow-[0_6px_18px_-8px_rgb(0_0_0/.6)]">
      {play.callNumber !== undefined && (
        <div className="relative grid min-w-12 place-items-center px-3 font-jersey text-2xl text-on-primary">
          <span aria-hidden className="absolute inset-0 bg-primary" />
          <span className="relative">{play.callNumber}</span>
        </div>
      )}
      <div className="flex flex-col justify-center bg-ink px-4 py-1.5 text-bg">
        <span className="font-display text-2xl leading-none">{play.name}</span>
        <span className="mt-0.5 text-sm opacity-75">vs {opp.name}</span>
      </div>
      <div className="relative flex min-w-28 items-center justify-center px-4 font-jersey text-lg text-on-secondary">
        <span aria-hidden className="absolute inset-0 -skew-x-12 bg-secondary" />
        <span className="relative tabular-nums">{result ?? clock}</span>
      </div>
    </div>
  )
}

function Timeline({ sim, t, onScrub }: { sim: SimResult; t: number; onScrub: (t: number) => void }) {
  const span = sim.tEnd - sim.tStart
  const pct = (v: number) => `${((v - sim.tStart) / span) * 100}%`
  const broken = sim.events.some((e) => e.kind === 'breakup')
  const marks = sim.events.filter((e) => ['snap', 'handoff', 'pitch', 'pass', 'catch', 'tackle', 'touchdown', 'incomplete', 'breakup', 'interception'].includes(e.kind) && !(broken && e.kind === 'incomplete'))
  const label = (k: string) => k === 'touchdown' ? 'TD' : k === 'interception' ? 'INT' : k === 'breakup' ? 'Broken up' : k[0].toUpperCase() + k.slice(1)
  return (
    <div className="relative min-w-[18rem] flex-1">
      <div className="pointer-events-none absolute inset-x-0 top-0 h-4">
        {marks.map((e, i) => (
          <span key={i} className="absolute -translate-x-1/2 text-xs font-semibold text-muted" style={{ left: pct(e.t) }}>
            {label(e.kind)}
          </span>
        ))}
      </div>
      <div className="relative mt-4 h-11">
        <div className="absolute inset-x-0 top-1/2 h-2 -translate-y-1/2 bg-surface-2" />
        <div className="absolute left-0 top-1/2 h-2 -translate-y-1/2 bg-primary" style={{ width: pct(t) }} />
        {marks.map((e, i) => <span key={i} className="absolute top-1/2 h-4 w-0.5 -translate-y-1/2 bg-ink/60" style={{ left: pct(e.t) }} />)}
        <span className="absolute top-1/2 h-7 w-3 -translate-x-1/2 -translate-y-1/2 -skew-x-12 bg-ink" style={{ left: pct(t) }} />
        <input aria-label="Timeline" type="range" min={sim.tStart} max={sim.tEnd} step={0.01} value={t}
          onChange={(e) => onScrub(Number(e.target.value))}
          className="absolute inset-0 h-full w-full cursor-pointer opacity-0" />
      </div>
    </div>
  )
}

/**
 * While paused the canvas renders on demand, so an idle sim doesn't drain an iPad battery.
 * Any UI change (camera preset, scrub, selection) keeps it drawing for 1.5 s so camera moves settle.
 */
function KeepAwake({ token }: { token: number }) {
  const invalidate = useThree((s) => s.invalidate)
  // A time budget, not a frame count: on a slow GPU 120 frames could mean minutes of busy main thread.
  const until = useRef(0)
  useEffect(() => { until.current = performance.now() + 1500; invalidate() }, [token, invalidate])
  useFrame(() => { if (performance.now() < until.current) invalidate() })
  return null
}

function IconPlay({ playing }: { playing: boolean }) {
  return playing
    ? <svg width="18" height="18" viewBox="0 0 18 18" aria-hidden><rect x="3" y="2" width="4" height="14" fill="currentColor" /><rect x="11" y="2" width="4" height="14" fill="currentColor" /></svg>
    : <svg width="18" height="18" viewBox="0 0 18 18" aria-hidden><path d="M4 2l12 7-12 7z" fill="currentColor" /></svg>
}

function Overlay({ children }: { children: ReactNode }) {
  return <div className="pointer-events-none absolute inset-0 flex flex-col justify-between p-3 sm:p-4">{children}</div>
}

// ------------------------------------------------------------------ page

export default function Sim3DPage({ play, opposing, teamName, initialCamera = 'coach', autoPlay = true, onClose, apiRef, showFps, initialDefense }: Sim3DPageProps) {
  const scheme = useApp((s) => s.team?.defense)
  const isOffense = play.side === 'O'
  // "Run it against": offensive plays default to the team's base defense from onboarding
  const [vsCall, setVsCall] = useState<DefenseCall | null>(() => (initialDefense !== undefined ? initialDefense : isOffense ? baseCall(scheme) : null))
  const [pickerOpen, setPickerOpen] = useState(false)
  const against = useMemo<Play | null | undefined>(() => {
    if (!isOffense || !vsCall) return opposing
    return { ...buildDefense(vsCall, play), id: 'library-defense', createdAt: 0, updatedAt: 0 }
  }, [isOffense, vsCall, opposing, play])
  const sim = useMemo(() => simulate(play, against), [play, against])
  const homeTeam: 'O' | 'D' = play.side === 'D' ? 'D' : 'O'
  const reducedMotion = !!useReducedMotion()
  const [colors, setColors] = useState<TeamColors>(() => readTeamColors())
  const [fontReady, setFontReady] = useState(false)
  const [preset, setPreset] = useState<CameraPreset>(initialCamera)
  const [selected, setSelected] = useState(-1)
  const [playing, setPlaying] = useState(autoPlay)
  const renders = useRef(0)
  const [speed, setSpeed] = useState<SpeedId>('1')
  const [uiT, setUiT] = useState(sim.tStart)
  const [allRoutes, setAllRoutes] = useState(false)
  const [showReads, setShowReads] = useState(true)
  const [showCoverage, setShowCoverage] = useState<boolean | null>(null)
  const [quiz, setQuiz] = useState<Quiz | null>(null)
  const [dpr, setDpr] = useState<[number, number]>([1, 2])
  // Lite mode for devices that can't keep up (software WebGL, weak GPUs): no crowd, no shadows, 1x pixels.
  // The ~900k-triangle crowd dominates the frame; the players and the play itself are unchanged.
  const [lite, setLite] = useState(false)
  const fpsRef = useRef(0)
  const customCam = useRef<CustomCam | null>(null)
  const [, setCamTick] = useState(0)
  const [fpsShown, setFpsShown] = useState(0)

  const pb = useRef<Playback>({ t: sim.tStart, playing: autoPlay, speed: 1, jumped: true }).current
  const rig = useMemo<RigOut[]>(() => sim.players.map(() => ({ head: new THREE.Vector3(), forward: new THREE.Vector3(0, 0, -1), chest: new THREE.Vector3(), ball: new THREE.Matrix4(), root: new THREE.Vector3() })), [sim])
  const overrides = useMemo(() => new Map<number, RootOverride>(), [])
  const ballPose = useMemo(() => ({ on: false, m: new THREE.Matrix4() }), [])
  const shared = useMemo<SceneShared>(() => ({ sim, pb, rig, overrides, reducedMotion, ballPose }), [sim, pb, rig, overrides, reducedMotion, ballPose])

  useEffect(() => { pb.t = sim.tStart; pb.jumped = true; setUiT(sim.tStart); setSelected(-1); setQuiz(null) }, [sim, pb])
  useEffect(() => { pb.playing = playing }, [playing, pb])
  useEffect(() => { pb.speed = Number(speed) }, [speed, pb])

  // fonts for canvas-painted numbers / end zones
  useEffect(() => {
    let live = true
    const f = document.fonts
    if (!f?.load) { setFontReady(true); return }
    Promise.all([f.load('800 extra-condensed 100px "Archivo Variable"'), f.load('400 80px Graduate')]).catch(() => {}).finally(() => { if (live) setFontReady(true) })
    return () => { live = false }
  }, [])
  // follow live theme changes (team colours)
  useEffect(() => {
    const mo = new MutationObserver(() => setColors(readTeamColors()))
    mo.observe(document.documentElement, { attributes: true, attributeFilter: ['style', 'class', 'data-theme'] })
    return () => mo.disconnect()
  }, [])
  useEffect(() => {
    if (!showFps) return
    const id = setInterval(() => setFpsShown(fpsRef.current), 500)
    return () => clearInterval(id)
  }, [showFps])

  const qbIdx = useMemo(() => sim.players.findIndex((p) => p.team === 'O' && p.pos.toUpperCase() === 'QB'), [sim])
  const subject = selected >= 0 ? selected : Math.max(0, qbIdx)

  const seek = useCallback((t: number) => { pb.t = t; pb.jumped = true; setUiT(t) }, [pb])
  const restart = () => { seek(sim.tStart); setPlaying(true) }
  const togglePlay = () => {
    if (!playing && pb.t >= sim.tEnd - 0.01) seek(sim.tStart)
    setPlaying((p) => !p)
  }

  useEffect(() => {
    if (!apiRef) return
    apiRef.current = {
      setTime: (t) => { setPlaying(false); seek(t) },
      play: () => setPlaying(true),
      pause: () => setPlaying(false),
      setPreset,
      setCamera: (c) => { customCam.current = c; setPreset('custom'); setCamTick((k) => k + 1) },
      select: setSelected,
      findPlayer: (key) => sim.players.findIndex((p) => p.key === key),
      sim,
      fps: () => fpsRef.current,
    }
  }, [apiRef, seek, sim])

  // ---- quiz
  const startQuiz = () => {
    const player = subject
    setQuiz({ phase: 'armed', player })
    setSelected(player)
    if (preset === 'eyes' || preset === 'free') setPreset('all22')
    seek(sim.tStart)
    setPlaying(true)
  }
  const lockIn = () => {
    if (!quiz || quiz.phase !== 'ask' || !quiz.guess) return
    const answer = quizTarget(sim, quiz.player)
    setQuiz({ phase: 'reveal', player: quiz.player, guess: quiz.guess, answer, score: quizScore(quiz.guess, answer) })
    setPlaying(true)
  }

  const resultText = useMemo(() => {
    const r = sim.result
    const y = Math.round(r.yards)
    if (r.kind === 'touchdown') return 'Touchdown'
    if (r.kind === 'interception') return 'Intercepted'
    if (r.kind === 'incomplete') return sim.events.some((e) => e.kind === 'breakup') ? 'Pass broken up' : 'Incomplete'
    if (r.kind === 'out') return `Out of bounds, ${y >= 0 ? '+' : ''}${y}`
    if (r.kind === 'tackle') return `Tackle, ${y >= 0 ? '+' : ''}${y} yds`
    return null
  }, [sim])
  const done = uiT >= sim.tEnd - 0.02

  const selPlayer = selected >= 0 ? sim.players[selected] : null
  const assignment = useMemo(() => (selected >= 0 ? describeAssignment(sim, selected) : []), [sim, selected])
  const routePlayers = useMemo(() => {
    if (quiz?.phase === 'reveal') return [quiz.player]
    if (quiz) return []
    if (allRoutes) return sim.players.map((_, i) => i)
    return selected >= 0 ? [selected] : []
  }, [quiz, allRoutes, selected, sim])
  const opp = homeTeam === 'O' ? sim.defense : sim.offense
  // coverage layer: on by default when you're looking at it from the defense's side
  const coverageOn = showCoverage ?? homeTeam === 'D'
  const caption = useMemo(() => readCaption(sim, uiT), [sim, uiT])

  return (
    <div className="relative h-full min-h-[560px] w-full touch-none select-none overflow-hidden bg-ink">
      <Canvas
        frameloop={playing ? 'always' : 'demand'}
        shadows={lite ? false : { type: THREE.PCFSoftShadowMap }}
        dpr={dpr}
        gl={{ antialias: true, powerPreference: 'high-performance', preserveDrawingBuffer: false }}
        camera={{ fov: 45, near: 0.5, far: 1500, position: [60, 30, 10] }}
        onCreated={({ gl }) => {
          gl.toneMapping = THREE.ACESFilmicToneMapping; gl.toneMappingExposure = 1.05
          if (isSoftwareRenderer(gl)) { setLite(true); setDpr([1, 1]) }
        }}
        onPointerMissed={() => { if (!quiz) setSelected(-1) }}
      >
        <KeepAwake token={++renders.current} />
        <PerformanceMonitor onDecline={() => setDpr([1, 1.25])} onIncline={() => { if (!lite) setDpr([1, 2]) }}
          flipflops={3} onFallback={() => { setLite(true); setDpr([1, 1]) }} />
        <fog attach="fog" args={['#1a1d2a', 140, 520]} />
        <SceneCtx.Provider value={shared}>
          <Driver pb={pb} sim={sim} fpsRef={fpsRef} quizArmed={quiz?.phase === 'armed'}
            onTick={setUiT} onEnd={() => setPlaying(false)}
            onSnapPause={() => { setPlaying(false); setQuiz((q) => (q && q.phase === 'armed' ? { phase: 'ask', player: q.player, guess: null } : q)) }} />
          <Lights pb={pb} sim={sim} />
          <Sky />
          <group position={[0, 0, sim.los - 50]}>
            <Stadium colors={colors} teamName={teamName} fontReady={fontReady} crowd={!lite} />
          </group>
          <Physics paused timeStep={1 / 60} gravity={[0, -10.73, 0]}>
            <TacklePhysics />
          </Physics>
          <Athletes colors={colors} homeTeam={homeTeam} selected={selected} fontReady={fontReady}
            hidden={preset === 'eyes' ? subject : -1}
            onPick={quiz ? undefined : (i) => setSelected((s) => (s === i ? -1 : i))} />
          <Ball />
          <Routes sim={sim} players={routePlayers} emphasis={selected} />
          {!quiz && <ReadsLayer t={uiT} reads={showReads} coverage={coverageOn} />}
          {quiz?.phase === 'ask' && <QuizGround onPoint={(v) => setQuiz((q) => (q && q.phase === 'ask' ? { ...q, guess: v } : q))} />}
          {quiz && quiz.phase !== 'armed' && <QuizMarkers guess={quiz.guess} answer={quiz.phase === 'reveal' ? quiz.answer : null} color={hex(colors.raw1)} />}
          <CameraRig preset={preset} subject={subject} custom={customCam} />
          <ExposeState apiRef={apiRef} />
        </SceneCtx.Provider>
      </Canvas>

      <Overlay>
        {/* top: score bug + camera presets */}
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div className="flex items-start gap-2">
            {onClose && (
              <Button variant="soft" className="pointer-events-auto" onClick={onClose} aria-label="Close simulation">Close</Button>
            )}
            <ScoreBug play={homeTeam === 'O' ? sim.offense : sim.defense} opp={opp} t={uiT} result={done ? resultText : null} />
            {isOffense && (
              <div className="pointer-events-auto"><Chip on={pickerOpen} onClick={() => setPickerOpen((v) => !v)}>Run it against</Chip></div>
            )}
          </div>
          {/* One row that scrolls sideways instead of wrapping a chip down over the field (iPad portrait). */}
          <div className="pointer-events-auto max-w-full overflow-x-auto overscroll-x-contain bg-surface/95 px-2 pt-1 shadow-lg [scrollbar-width:thin] [&>[role=radiogroup]]:flex-nowrap [&_[role=radio]]:shrink-0 [&_[role=radio]]:whitespace-nowrap">
            <Segmented label="Camera" value={preset === 'custom' ? 'free' : preset} onChange={setPreset} options={CAMERA_PRESETS.map((c) => ({ id: c.id, label: c.label }))} />
          </div>
        </div>

        {/* middle-left: selected player / quiz */}
        <div className="flex flex-1 items-center py-3">
          {pickerOpen && isOffense ? (
            <DefensePicker call={vsCall} onChange={setVsCall} baseScheme={scheme}
              savedName={opposing?.side === 'D' ? opposing.name : undefined} onSaved={() => setVsCall(null)} />
          ) : quiz && quiz.phase !== 'armed' ? (
            <Panel cut className="pointer-events-auto w-80 max-w-full p-4 shadow-xl">
              <div className="flex items-center gap-3">
                <Jersey n={sim.players[quiz.player].number} />
                <div>
                  <div className="font-display text-2xl">Where do you go?</div>
                  <div className="text-muted">You're the {sim.players[quiz.player].pos}.</div>
                </div>
              </div>
              {quiz.phase === 'ask' ? (
                <>
                  <p className="mt-3">Tap or drag on the field to mark where your assignment takes you.</p>
                  <div className="mt-4 flex gap-2">
                    <Slab onClick={lockIn} disabled={!quiz.guess}>Lock it in</Slab>
                    <Button onClick={() => { setQuiz(null); setPlaying(true) }}>Skip</Button>
                  </div>
                </>
              ) : (
                <>
                  <div className="mt-3 flex items-baseline gap-2">
                    <span className="font-jersey text-5xl text-primary-text">{quiz.score}</span>
                    <span className="text-muted">out of 100</span>
                  </div>
                  <p className="mt-1">{quiz.score >= 85 ? 'Right on it.' : quiz.score >= 50 ? 'Close. Check the green ring.' : 'Not quite. The green ring is your spot.'}</p>
                  <ul className="mt-2 space-y-1 text-sm">{describeAssignment(sim, quiz.player).map((l, i) => <li key={i}>{l}</li>)}</ul>
                  <div className="mt-4 flex gap-2">
                    <Slab onClick={startQuiz}>Again</Slab>
                    <Button onClick={() => setQuiz(null)}>Done</Button>
                  </div>
                </>
              )}
            </Panel>
          ) : selPlayer ? (
            <Panel cut className="pointer-events-auto w-80 max-w-full p-4 shadow-xl">
              <div className="flex items-center gap-3">
                <Jersey n={selPlayer.number} tone={selPlayer.team === homeTeam ? 'primary' : 'quiet'} />
                <div className="min-w-0">
                  <div className="font-display text-2xl">{selPlayer.pos}</div>
                  <div className="text-muted">{selPlayer.team === 'O' ? 'Offense' : 'Defense'}, {selPlayer.id}</div>
                </div>
              </div>
              <ul className="mt-3 space-y-1.5">{assignment.map((l, i) => <li key={i}>{l}</li>)}</ul>
              <div className="mt-4 flex flex-wrap gap-2">
                <Slab onClick={startQuiz}>Quiz me</Slab>
                {preset !== 'eyes' && <Button variant="line" onClick={() => setPreset('eyes')}>His eyes</Button>}
              </div>
            </Panel>
          ) : quiz?.phase === 'armed' ? (
            <Panel className="pointer-events-auto p-3 shadow-xl">Watch the alignment. The quiz starts at the snap.</Panel>
          ) : null}
        </div>

        {/* reads, in plain words, as the play unfolds */}
        {showReads && !quiz && caption.length > 0 && (
          <Panel className="pointer-events-none mb-2 max-w-md self-start p-2 text-sm shadow-xl" aria-live="polite">
            {caption.map((l, i) => <div key={i} className={i === caption.length - 1 ? 'font-semibold' : 'text-muted'}>{l}</div>)}
          </Panel>
        )}
        {/* bottom: transport */}
        <Panel className="pointer-events-auto flex flex-wrap items-center gap-x-4 gap-y-2 p-2 shadow-xl sm:p-3">
          <Slab onClick={togglePlay} aria-label={playing ? 'Pause' : 'Play'} className="min-w-16 px-5">
            <IconPlay playing={playing} />
          </Slab>
          <Button onClick={restart} aria-label="Restart">Restart</Button>
          <Timeline sim={sim} t={uiT} onScrub={(t) => { setPlaying(false); seek(t) }} />
          <Segmented label="Speed" value={speed} onChange={setSpeed} options={SPEEDS.map((s) => ({ id: s, label: `${s}×` }))} />
          <Chip on={allRoutes} onClick={() => setAllRoutes((v) => !v)}>All routes</Chip>
          <Chip on={showReads} onClick={() => setShowReads((v) => !v)}>Reads</Chip>
          <Chip on={coverageOn} onClick={() => setShowCoverage(!coverageOn)}>Coverage</Chip>
          {showFps && <span className="font-jersey text-sm text-muted tabular-nums">{Math.round(fpsShown)} fps</span>}
        </Panel>
      </Overlay>
    </div>
  )
}

/** Software rasterisers (SwiftShader, llvmpipe) can't draw the full stadium at a usable frame rate. */
function isSoftwareRenderer(gl: THREE.WebGLRenderer): boolean {
  const ctx = gl.getContext()
  const ext = ctx.getExtension('WEBGL_debug_renderer_info')
  const name = String(ext ? ctx.getParameter(ext.UNMASKED_RENDERER_WEBGL) : ctx.getParameter(ctx.RENDERER))
  return /swiftshader|llvmpipe|softpipe|software/i.test(name)
}
