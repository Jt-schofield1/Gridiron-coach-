// CMU ASF/AMC motion capture reader with forward kinematics (pure JS + three math).
// Conventions (ASF 1.10, as written by VICON BodyLanguage):
//   bone global rotation  R_b = R_parent * C * M * C^-1
//   C = axis rotation (fixed for the bone), M = the frame's dof rotation; both applied as
//   static-axis XYZ Euler (matrix Rz * Ry * Rx), i.e. three.js Euler order 'ZYX'.
//   bone end = bone start + R_b * (direction * length). Units: inches / 0.45 ("length 0.45").
import * as THREE from 'three'

const D = Math.PI / 180
const INCH = 0.0254

export function parseASF(text) {
  const lines = text.split(/\r?\n/)
  let lengthScale = 1
  const bones = { root: { name: 'root', dir: new THREE.Vector3(), length: 0, axis: [0, 0, 0], dof: ['tx', 'ty', 'tz', 'rx', 'ry', 'rz'], children: [] } }
  let section = ''
  let cur = null
  for (const raw of lines) {
    const line = raw.trim()
    if (!line || line.startsWith('#')) continue
    if (line.startsWith(':')) {
      const [k, ...rest] = line.slice(1).split(/\s+/)
      section = k
      if (k === 'hierarchy' || k === 'bonedata') cur = null
      continue
    }
    const w = line.split(/\s+/)
    if (section === 'units' && w[0] === 'length') lengthScale = Number(w[1])
    if (section === 'root' && w[0] === 'order') bones.root.dof = w.slice(1).map((s) => s.toLowerCase())
    if (section === 'root' && w[0] === 'orientation') bones.root.axis = w.slice(1, 4).map(Number)
    if (section === 'bonedata') {
      if (w[0] === 'begin') cur = { dof: [], children: [], axis: [0, 0, 0] }
      else if (w[0] === 'end') { bones[cur.name] = cur; cur = null }
      else if (w[0] === 'name') cur.name = w[1]
      else if (w[0] === 'direction') cur.dir = new THREE.Vector3(+w[1], +w[2], +w[3])
      else if (w[0] === 'length') cur.length = Number(w[1])
      else if (w[0] === 'axis') cur.axis = w.slice(1, 4).map(Number)
      else if (w[0] === 'dof') cur.dof = w.slice(1)
    }
    if (section === 'hierarchy' && w[0] !== 'begin' && w[0] !== 'end') {
      const [parent, ...kids] = w
      for (const k of kids) { bones[parent].children.push(k); bones[k].parent = parent }
    }
  }
  // metres per ASF unit
  const unit = (1 / lengthScale) * INCH
  for (const b of Object.values(bones)) {
    b.C = new THREE.Quaternion().setFromEuler(new THREE.Euler(b.axis[0] * D, b.axis[1] * D, b.axis[2] * D, 'ZYX'))
    b.Ci = b.C.clone().invert()
  }
  return { bones, unit }
}

export function parseAMC(text) {
  const frames = []
  let cur = null
  for (const raw of text.split(/\r?\n/)) {
    const line = raw.trim()
    if (!line || line.startsWith('#') || line.startsWith(':')) continue
    if (/^\d+$/.test(line)) { cur = {}; frames.push(cur); continue }
    const [name, ...vals] = line.split(/\s+/)
    if (cur) cur[name] = vals.map(Number)
  }
  return frames
}

/**
 * Forward kinematics for one frame. Returns per bone: world rotation (rest = identity, the ASF
 * T-pose), start and end positions in metres. Root position is in metres too.
 */
export function fk(asf, frame) {
  const { bones, unit } = asf
  const out = {}
  const e = new THREE.Euler()
  const dofRot = (b, vals) => {
    const r = [0, 0, 0]
    b.dof.forEach((d, k) => { if (d[0] === 'r') r['xyz'.indexOf(d[1])] = vals[k] * D })
    return new THREE.Quaternion().setFromEuler(e.set(r[0], r[1], r[2], 'ZYX'))
  }
  const rootVals = frame.root
  const rb = bones.root
  const pos = new THREE.Vector3()
  rb.dof.forEach((d, k) => { if (d[0] === 't') pos.setComponent('xyz'.indexOf(d[1]), rootVals[k] * unit) })
  const rootR = rb.C.clone().multiply(dofRot(rb, rootVals)).multiply(rb.Ci)
  out.root = { R: rootR, start: pos.clone(), end: pos.clone() }
  const visit = (name) => {
    for (const c of bones[name].children) {
      const b = bones[c]
      const p = out[name]
      const M = frame[c] ? dofRot(b, frame[c]) : new THREE.Quaternion()
      const R = p.R.clone().multiply(b.C).multiply(M).multiply(b.Ci)
      const end = b.dir.clone().multiplyScalar(b.length * unit).applyQuaternion(R).add(p.end)
      out[c] = { R, start: p.end.clone(), end }
      visit(c)
    }
  }
  visit('root')
  return out
}
