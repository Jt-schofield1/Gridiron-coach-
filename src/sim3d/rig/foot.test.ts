/**
 * Foot planting: measure how far the planted foot sweeps per cycle in every locomotion clip
 * (UAL and motion capture) and check the gait table the sim/renderer use matches, so the planted foot
 * stays put on the turf instead of skating.
 */
import { beforeAll, describe, expect, it } from 'vitest'
import * as THREE from 'three'
import { loadAthleteNode } from './loadNode'
import { readRest, type RestInfo } from './pose'
import { buildAuthoredClips } from './clips'
import { GAITS } from './gait'

let root: THREE.Object3D
let info: RestInfo
let clips: Record<string, THREE.AnimationClip>
const Y = 1 / 0.9144

beforeAll(async () => {
  const g = await loadAthleteNode()
  root = g.scene
  info = readRest(root)
  clips = { ...Object.fromEntries(g.animations.map((c) => [c.name, c])), ...buildAuthoredClips(info, root) }
})

/** Average sweep velocity of whichever foot is lowest (planted), along `axis`, in yd per cycle. */
function sweep(clip: THREE.AnimationClip, axis: 'x' | 'z') {
  const mixer = new THREE.AnimationMixer(root)
  const act = mixer.clipAction(clip)
  act.play()
  const N = 120
  const feet = ['DEF-toeL', 'DEF-toeR'].map((n) => root.getObjectByName(n)!)
  const pos: THREE.Vector3[][] = [[], []]
  for (let i = 0; i <= N; i++) {
    act.time = (clip.duration * i) / N
    mixer.update(0)
    root.updateMatrixWorld(true)
    feet.forEach((f, k) => pos[k].push(f.getWorldPosition(new THREE.Vector3())))
  }
  mixer.stopAllAction()
  mixer.uncacheRoot(root)
  // planted = the lower foot while it is within 2 cm of the lowest sole height in the cycle
  const floor = Math.min(...pos[0].map((p) => p.y), ...pos[1].map((p) => p.y))
  let dist = 0
  let n = 0
  for (let i = 1; i <= N; i++) {
    const k = pos[0][i].y < pos[1][i].y ? 0 : 1
    if (pos[k][i].y > floor + 0.02 || pos[k][i - 1].y > floor + 0.02) continue
    dist += pos[k][i][axis] - pos[k][i - 1][axis]
    n++
  }
  dist *= N / Math.max(1, n) // planted-foot velocity times the cycle duration
  return Math.abs(dist) * Y // yards swept by the planted foot over one cycle
}

describe('foot planting', () => {
  const cases: [string, keyof typeof GAITS, 'x' | 'z'][] = [
    ['Walk_Loop', 'walk', 'z'], ['mc_jog', 'jog', 'z'], ['mc_run', 'run', 'z'], ['mc_sprint', 'sprint', 'z'],
    ['mc_backpedal', 'backpedal', 'z'], ['mc_shuffleL', 'shuffleL', 'x'], ['mc_shuffleR', 'shuffleR', 'x'], ['Push_Loop', 'drive', 'z'],
  ]
  for (const [clip, gait, axis] of cases) {
    it(`${clip}: gait table cycle length matches the planted-foot sweep`, () => {
      const s = sweep(clips[clip], axis)
      console.log(clip, 'sweep yd/cycle', s.toFixed(3), 'table', GAITS[gait].cycle.toFixed(3))
      expect(Math.abs(s - GAITS[gait].cycle) / GAITS[gait].cycle).toBeLessThan(0.12)
    })
  }
})
