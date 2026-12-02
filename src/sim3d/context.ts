import { createContext, useContext } from 'react'
import type * as THREE from 'three'
import type { SimResult } from './sim'

/** Mutable playback clock, advanced inside the render loop (no React re-render per frame). */
export interface Playback {
  t: number
  playing: boolean
  speed: number
  /** set when the user scrubs / restarts so smoothing and physics can resync */
  jumped: boolean
}

/** Per-player world-space outputs from the athlete rig, read by the camera and ball. */
export interface RigOut {
  head: THREE.Vector3
  forward: THREE.Vector3
  chest: THREE.Vector3
  /** world matrix of the ball anchor (tuck / hands) */
  ball: THREE.Matrix4
  root: THREE.Vector3
}

/** Physics override for a player's root (after a tackle the body is driven by Rapier). */
export interface RootOverride {
  p: THREE.Vector3
  q: THREE.Quaternion
}

/** Ball pose set by the athletes' hands (snap, two-hand carry, mesh, tuck); `on` = use it this frame. */
export interface BallPose {
  on: boolean
  m: THREE.Matrix4
}

export interface SceneShared {
  sim: SimResult
  ballPose: BallPose
  pb: Playback
  rig: RigOut[]
  overrides: Map<number, RootOverride>
  /** z offset: world z = -(sim y) (line of scrimmage at z = 0) */
  reducedMotion: boolean
}

export const SceneCtx = createContext<SceneShared | null>(null)
export const useScene = () => {
  const s = useContext(SceneCtx)
  if (!s) throw new Error('SceneCtx missing')
  return s
}

/** Sim yards -> world. Units are yards, y up, offense attacks -z. */
export const toWorld = (x: number, y: number, h = 0): [number, number, number] => [x, h, -y]
/** Sim heading (0 = +y downfield) -> rotation about world Y for a model facing +z. */
export const headingToRotY = (h: number) => Math.PI - h
