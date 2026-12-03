// Retarget CMU ASF/AMC motion onto the UAL rig (world-space rotation transfer from a shared
// T-pose, with per-limb rest-direction alignment), then cut loops / one-shots in place.
import * as THREE from 'three'
import { fk } from './asfamc.mjs'
import { fkBVH } from './bvh.mjs'

/** target DEF bone <- CMU bone; `dir` = align the limb's rest direction */
export const MAP_CMU = [
  ['DEF-hips', 'root'], ['DEF-spine.001', 'lowerback'], ['DEF-spine.002', 'upperback'], ['DEF-spine.003', 'thorax'],
  ['DEF-neck', 'lowerneck'], ['DEF-head', 'head'],
  ['DEF-shoulder.L', 'lclavicle', 1], ['DEF-upper_arm.L', 'lhumerus', 1], ['DEF-forearm.L', 'lradius', 1], ['DEF-hand.L', 'lhand', 1],
  ['DEF-shoulder.R', 'rclavicle', 1], ['DEF-upper_arm.R', 'rhumerus', 1], ['DEF-forearm.R', 'rradius', 1], ['DEF-hand.R', 'rhand', 1],
  ['DEF-thigh.L', 'lfemur', 1], ['DEF-shin.L', 'ltibia', 1], ['DEF-foot.L', 'lfoot', 1], ['DEF-toe.L', 'ltoes', 1],
  ['DEF-thigh.R', 'rfemur', 1], ['DEF-shin.R', 'rtibia', 1], ['DEF-foot.R', 'rfoot', 1], ['DEF-toe.R', 'rtoes', 1],
]
/** 100STYLE (Xsens BVH) joint names: a joint's rotation drives the segment to its child */
export const MAP_100 = [
  ['DEF-hips', 'Hips'], ['DEF-spine.001', 'Chest'], ['DEF-spine.002', 'Chest2'], ['DEF-spine.003', 'Chest4'],
  ['DEF-neck', 'Neck'], ['DEF-head', 'Head'],
  ['DEF-shoulder.L', 'LeftCollar', 1], ['DEF-upper_arm.L', 'LeftShoulder', 1], ['DEF-forearm.L', 'LeftElbow', 1], ['DEF-hand.L', 'LeftWrist', 1],
  ['DEF-shoulder.R', 'RightCollar', 1], ['DEF-upper_arm.R', 'RightShoulder', 1], ['DEF-forearm.R', 'RightElbow', 1], ['DEF-hand.R', 'RightWrist', 1],
  ['DEF-thigh.L', 'LeftHip', 1], ['DEF-shin.L', 'LeftKnee', 1], ['DEF-foot.L', 'LeftAnkle', 1], ['DEF-toe.L', 'LeftToe', 1],
  ['DEF-thigh.R', 'RightHip', 1], ['DEF-shin.R', 'RightKnee', 1], ['DEF-foot.R', 'RightAnkle', 1], ['DEF-toe.R', 'RightToe', 1],
]
export const BONES_OUT = MAP_CMU.map(([t]) => t)

/** A motion source: CMU ASF/AMC or BVH, with its bone map and foot joints. */
export function cmuSource(asf, frames) {
  return { map: MAP_CMU, hz: 120, n: frames.length, rest: fk(asf, { root: [0, 0, 0, 0, 0, 0] }), frame: (i) => fk(asf, frames[i]), feet: { L: 'ltoes', R: 'rtoes', Lh: 'lfoot', Rh: 'rfoot' }, root: 'root' }
}
export function bvhSource(bvh) {
  return { map: MAP_100, hz: Math.round(1 / bvh.frameTime), n: bvh.frames, rest: fkBVH(bvh, 0, true), frame: (i) => fkBVH(bvh, i), feet: { L: 'LeftToe', R: 'RightToe', Lh: 'LeftAnkle', Rh: 'RightAnkle' }, root: 'Hips' }
}

const CHILD = {
  'DEF-shoulder.L': 'DEF-upper_arm.L', 'DEF-upper_arm.L': 'DEF-forearm.L', 'DEF-forearm.L': 'DEF-hand.L', 'DEF-hand.L': 'DEF-f_middle.01.L',
  'DEF-shoulder.R': 'DEF-upper_arm.R', 'DEF-upper_arm.R': 'DEF-forearm.R', 'DEF-forearm.R': 'DEF-hand.R', 'DEF-hand.R': 'DEF-f_middle.01.R',
  'DEF-thigh.L': 'DEF-shin.L', 'DEF-shin.L': 'DEF-foot.L', 'DEF-foot.L': 'DEF-toe.L', 'DEF-thigh.R': 'DEF-shin.R', 'DEF-shin.R': 'DEF-foot.R', 'DEF-foot.R': 'DEF-toe.R',
}

export function makeRetargeter(src, rig) {
  rig.reset()
  rig.top.updateMatrixWorld(true)
  const rest = src.rest
  const MAP = src.map
  const FT = src.feet
  const bind = {}
  for (const [t, s, dir] of MAP) {
    const W = rig.worldQ(t)
    let align = new THREE.Quaternion()
    if (dir) {
      let td
      if (CHILD[t]) td = rig.worldP(CHILD[t]).sub(rig.worldP(t))
      else { td = new THREE.Vector3(0, 0, 1).applyQuaternion(W) } // toe: along its own +Y? use forward
      if (t.startsWith('DEF-toe')) td = new THREE.Vector3(0, -0.05, 1)
      const sd = rest[s].end.clone().sub(rest[s].start)
      if (sd.lengthSq() > 1e-8 && td.lengthSq() > 1e-8) align.setFromUnitVectors(td.normalize(), sd.normalize())
    }
    bind[t] = { W, align, parent: rig.objs[t].parent }
  }
  // leg length ratio for root translation
  const srcHip = rest[src.root].start.y - Math.min(rest[FT.Lh].end.y, rest[FT.L].end.y)
  const tgtHip = rig.worldP('DEF-hips').y - Math.min(rig.worldP('DEF-toe.L').y, rig.worldP('DEF-foot.L').y) + 0.015
  const scale = tgtHip / srcHip
  const hipsObj = rig.objs['DEF-hips']
  const hipsBindLocalPos = hipsObj.position.clone()

  /** one frame -> { q: {bone: Quaternion local}, hips: Vector3 world (char space, metres) } */
  return {
    scale,
    frame(i, yaw = new THREE.Quaternion()) {
      const P = src.frame(i)
      for (const k in P) { P[k].R.premultiply(yaw); P[k].start.applyQuaternion(yaw); P[k].end.applyQuaternion(yaw) }
      const q = {}
      const worldNow = {}
      for (const [t, s] of MAP) {
        const b = bind[t]
        const Wt = P[s].R.clone().multiply(b.align).multiply(b.W)
        worldNow[t] = Wt
        // parent world: mapped parent (already computed this frame) or the static rig parent
        const pn = b.parent.name
        const pw = worldNow[pn] ?? b.parent.getWorldQuaternion(new THREE.Quaternion())
        q[t] = pw.clone().invert().multiply(Wt)
      }
      return { q, rootR: P[src.root].R.clone(), hips: P[src.root].start.clone().multiplyScalar(scale), feet: { L: P[FT.L].end.clone().multiplyScalar(scale), R: P[FT.R].end.clone().multiplyScalar(scale), Lh: P[FT.Lh].start.clone().multiplyScalar(scale), Rh: P[FT.Rh].start.clone().multiplyScalar(scale), Lb: P[FT.Lh].end.clone().multiplyScalar(scale), Rb: P[FT.Rh].end.clone().multiplyScalar(scale) } }
    },
    hipsBindLocalPos,
  }
}
