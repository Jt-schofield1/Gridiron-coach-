// The target rig (Quaternius UAL "Rig") as a three.js node tree built from a glTF-Transform
// document, so clips can be sampled and world rotations read in Node without a renderer.
import * as THREE from 'three'

export function buildRig(doc) {
  const root = doc.getRoot()
  const map = new Map()
  const objs = {}
  for (const n of root.listNodes()) {
    const o = new THREE.Object3D()
    o.name = n.getName()
    o.position.fromArray(n.getTranslation())
    o.quaternion.fromArray(n.getRotation())
    o.scale.fromArray(n.getScale())
    map.set(n, o)
    objs[o.name] = o
  }
  const top = new THREE.Object3D()
  for (const n of root.listNodes()) {
    for (const c of n.listChildren()) map.get(n).add(map.get(c))
  }
  for (const n of root.listNodes()) if (!map.get(n).parent) top.add(map.get(n))
  const bind = new Map([...map.values()].map((o) => [o, { p: o.position.clone(), q: o.quaternion.clone(), s: o.scale.clone() }]))
  const reset = () => { for (const [o, b] of bind) { o.position.copy(b.p); o.quaternion.copy(b.q); o.scale.copy(b.s) } }
  /** sets every channel of an animation at time t (step: nearest key at or before t) */
  const applyAnim = (name, t = 0) => {
    const a = root.listAnimations().find((x) => x.getName() === name)
    if (!a) throw new Error('no animation ' + name)
    for (const ch of a.listChannels()) {
      const o = map.get(ch.getTargetNode())
      const s = ch.getSampler()
      const times = s.getInput().getArray()
      const vals = s.getOutput().getArray()
      let k = 0
      while (k < times.length - 1 && times[k + 1] <= t) k++
      const path = ch.getTargetPath()
      const w = path === 'rotation' ? 4 : 3
      const v = Array.from(vals.slice(k * w, k * w + w))
      if (path === 'rotation') o.quaternion.fromArray(v)
      else if (path === 'translation') o.position.fromArray(v)
      else if (path === 'scale') o.scale.fromArray(v)
    }
    top.updateMatrixWorld(true)
  }
  top.updateMatrixWorld(true)
  const worldQ = (name) => objs[name].getWorldQuaternion(new THREE.Quaternion())
  const worldP = (name) => objs[name].getWorldPosition(new THREE.Vector3())
  return { top, objs, map, reset, applyAnim, worldQ, worldP }
}
