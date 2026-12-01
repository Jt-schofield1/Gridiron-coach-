// BVH reader with forward kinematics in the same shape as asfamc.fk(): per joint the world
// rotation relative to the BVH rest pose (identity at rest), the joint position (start) and the
// position of its first child / end site (end), in metres.
import * as THREE from 'three'

const D = Math.PI / 180

export function parseBVH(text, unit = 0.01) {
  const tok = text.split(/\s+/).filter(Boolean)
  let i = 0
  const joints = []
  const stack = []
  let channelsTotal = 0
  while (i < tok.length && tok[i] !== 'MOTION') {
    const t = tok[i++]
    if (t === 'ROOT' || t === 'JOINT') {
      const j = { name: tok[i++], parent: stack.length ? stack[stack.length - 1] : null, offset: null, channels: [], children: [], endSite: null }
      if (j.parent) j.parent.children.push(j)
      joints.push(j)
      stack.push(j)
    } else if (t === 'End') { i++; stack.push({ endSite: true }) }
    else if (t === 'OFFSET') {
      const v = new THREE.Vector3(+tok[i], +tok[i + 1], +tok[i + 2]).multiplyScalar(unit); i += 3
      const top = stack[stack.length - 1]
      if (top.endSite === true) stack[stack.length - 2].endSite = v
      else top.offset = v
    } else if (t === 'CHANNELS') {
      const n = +tok[i++]
      const j = stack[stack.length - 1]
      j.channels = tok.slice(i, i + n); j.chOffset = channelsTotal; channelsTotal += n; i += n
    } else if (t === '}') stack.pop()
  }
  i++ // MOTION
  i++; const frames = +tok[i++] // Frames: N
  i += 2; const frameTime = +tok[i++] // Frame Time: x
  const data = new Float32Array(frames * channelsTotal)
  for (let k = 0; k < frames * channelsTotal; k++) data[k] = +tok[i++]
  return { joints, frames, frameTime, channelsTotal, data, unit }
}

export function fkBVH(bvh, f, zero = false) {
  const out = {}
  const e = new THREE.Euler()
  const q = new THREE.Quaternion()
  const base = f * bvh.channelsTotal
  for (const j of bvh.joints) {
    const pos = j.offset.clone()
    let R = new THREE.Quaternion()
    if (!zero) {
      // rotation channels compose in listed order (intrinsic): R = R_c1 * R_c2 * R_c3
      for (let c = 0; c < j.channels.length; c++) {
        const ch = j.channels[c]
        const v = bvh.data[base + j.chOffset + c]
        if (ch.endsWith('position')) { if (!j.parent) pos.setComponent('XYZ'.indexOf(ch[0]), v * bvh.unit) }
        else {
          const ax = 'XYZ'.indexOf(ch[0])
          e.set(ax === 0 ? v * D : 0, ax === 1 ? v * D : 0, ax === 2 ? v * D : 0)
          R.multiply(q.setFromEuler(e))
        }
      }
    }
    const p = j.parent ? out[j.parent.name] : null
    const W = p ? p.R.clone().multiply(R) : R
    const start = p ? j.offset.clone().applyQuaternion(p.R).add(p.start) : pos
    out[j.name] = { R: W, start, end: null }
  }
  for (const j of bvh.joints) {
    const o = out[j.name]
    const child = j.children[0]
    const off = child ? child.offset : j.endSite ?? new THREE.Vector3(0, 0.05, 0)
    o.end = off.clone().applyQuaternion(o.R).add(o.start)
  }
  return out
}
