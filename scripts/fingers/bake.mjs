// Own re-implementation of a finger-pose retarget (palm / bone-direction frames), reading Handcraft's GLB as data.
import { readFileSync, writeFileSync } from 'node:fs'
const { Matrix4, Quaternion, Vector3 } = await import(new URL('../../node_modules/three/build/three.module.js', import.meta.url).href)
const [SRC, DST, OUT] = process.argv.slice(2)
function glb(path) {
  const b = readFileSync(path); const jl = b.readUInt32LE(12)
  const doc = JSON.parse(b.slice(20, 20 + jl).toString())
  const bo = 20 + jl; const bin = b.slice(bo + 8, bo + 8 + b.readUInt32LE(bo))
  return { doc, bin }
}
const acc = ({ doc, bin }, i) => {
  const a = doc.accessors[i], v = doc.bufferViews[a.bufferView]
  const n = { SCALAR: 1, VEC3: 3, VEC4: 4 }[a.type]
  const off = (v.byteOffset || 0) + (a.byteOffset || 0)
  const out = new Float32Array(a.count * n)
  for (let k = 0; k < out.length; k++) out[k] = bin.readFloatLE(off + k * 4)
  return out
}
function world(g) {
  const { doc } = g; const parent = Array(doc.nodes.length).fill(-1)
  doc.nodes.forEach((o, i) => (o.children || []).forEach((j) => (parent[j] = i)))
  const W = []
  const get = (j) => {
    if (j < 0) return new Matrix4()
    if (W[j]) return W[j]
    const n = doc.nodes[j]
    const L = n.matrix ? new Matrix4().fromArray(n.matrix) : new Matrix4().compose(new Vector3(...(n.translation || [0, 0, 0])), new Quaternion(...(n.rotation || [0, 0, 0, 1])), new Vector3(...(n.scale || [1, 1, 1])))
    return (W[j] = get(parent[j]).clone().multiply(L))
  }
  return doc.nodes.map((_, j) => { const m = get(j), p = new Vector3(), q = new Quaternion(), s = new Vector3(); m.decompose(p, q, s); return { p, q, parent: parent[j] } })
}
const digits = ['index', 'middle', 'ring', 'pinky', 'thumb']
const keys = (side) => ['hand', ...digits.flatMap((d) => [1, 2, 3].map((n) => `${d}_0${n}`))]
const srcName = (k, s) => `${k}_${s}`
const dstName = (k, s) => k === 'hand' ? `DEF-hand.${s.toUpperCase()}` : k.startsWith('thumb') ? `DEF-thumb.0${k.at(-1)}.${s.toUpperCase()}` : `DEF-f_${k.slice(0, -3)}.0${k.at(-1)}.${s.toUpperCase()}`
const basis = (fwd, radial) => { const x = fwd.clone().normalize(); const z = new Vector3().crossVectors(x, radial).normalize(); const y = new Vector3().crossVectors(z, x); return new Quaternion().setFromRotationMatrix(new Matrix4().makeBasis(x, y, z)) }
function axes(ref) {
  const p = (i) => ref[i].p
  const palm = basis(p(4).clone().lerp(p(7), 0.5).sub(p(0)), p(1).clone().sub(p(10)))
  const y = new Vector3(0, 1, 0).applyQuaternion(palm)
  return ref.map((_, i) => !i ? palm : basis(i % 3 ? p(i + 1).clone().sub(p(i)) : p(i).clone().sub(p(i - 1)), y))
}
const src = glb(SRC), dst = glb(DST), sw = world(src), dw = world(dst)
const idx = (g, name) => { const i = g.doc.nodes.findIndex((n) => n.name === name); if (i < 0) throw Error('missing ' + name); return i }
const POSES = { open: ['Rest', 0], spread: ['Catch', 58], hold: ['Cup', 100], release: ['Toss', 52] }
const out = { source: 'Finger poses from Handcraft by Kevin Ngo (MIT licence), github.com/kevintngo/handcraft', poses: {} }
const inv = (q) => q.clone().invert()
for (const s of ['l', 'r']) {
  const K = keys(s), si = K.map((k) => idx(src, srcName(k, s))), di = K.map((k) => idx(dst, dstName(k, s)))
  const sr = si.map((j) => sw[j]), dr = di.map((j) => dw[j])
  const f = axes(sr), g = axes(dr)
  const align = g[0].clone().multiply(inv(f[0]))
  const fix = f.map((q, i) => inv(sr[i].q).multiply(q).multiply(inv(g[i])))
  for (const [pose, [clip, frame]] of Object.entries(POSES)) {
    const anim = src.doc.animations.find((a) => a.name === `${clip}_${s}`)
    const rot = (node) => { const ch = anim.channels.find((c) => c.target.node === node && c.target.path === 'rotation'); if (!ch) return null; const sm = anim.samplers[ch.sampler]; const v = acc(src, sm.output); const n = v.length / 4; const k = Math.min(frame, n - 1); return new Quaternion(v[k * 4], v[k * 4 + 1], v[k * 4 + 2], v[k * 4 + 3]) }
    const srcW = [sr[0].q.clone()], delta = [new Quaternion()]
    for (let i = 1; i < 16; i++) {
      const par = (i - 1) % 3 === 0 ? 0 : i - 1
      const local = rot(si[i]) ?? new Quaternion(...(src.doc.nodes[si[i]].rotation || [0, 0, 0, 1]))
      srcW[i] = srcW[par].clone().multiply(local)
      delta[i] = align.clone().multiply(srcW[i]).multiply(fix[i])
    }
    const P = (out.poses[pose] ??= {})
    for (let i = 1; i < 16; i++) {
      const par = (i - 1) % 3 === 0 ? 0 : i - 1
      const parentRest = dr[i].parent >= 0 ? dw[dr[i].parent].q : new Quaternion()
      const q = inv(parentRest).multiply(inv(delta[par])).multiply(delta[i]).multiply(dr[i].q)
      P[dst.doc.nodes[di[i]].name.replace(/\s/g, '_').replace(/[\[\]\.:\/]/g, '')] = q.toArray().map((v) => +v.toFixed(5))
    }
  }
}
writeFileSync(OUT, JSON.stringify(out))
console.log(Object.keys(out.poses), Object.keys(out.poses.open).length)
