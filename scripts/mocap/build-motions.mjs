// Build src/sim3d/assets/athlete.glb: the UAL mannequin + kept UAL clips + CMU mocap clips
// retargeted onto it, plus src/sim3d/assets/motions.json (speed, stride, root motion, contacts).
//   node scripts/mocap/build-motions.mjs <UAL .gltf> <dir with CMU .asf/.amc> [out.glb]
// CMU data: http://mocap.cs.cmu.edu ("may be copied, modified, or redistributed without permission").
import fs from 'node:fs'
import * as THREE from 'three'
import { NodeIO } from '@gltf-transform/core'
import { ALL_EXTENSIONS } from '@gltf-transform/extensions'
import { prune, dedup, resample, quantize } from '@gltf-transform/functions'
import { parseASF, parseAMC } from './asfamc.mjs'
import { buildRig } from './target.mjs'
import { BONES_OUT, bvhSource, cmuSource, makeRetargeter } from './retarget.mjs'
import { parseBVH } from './bvh.mjs'
import { facingYaw, smooth, strikes } from './cut.mjs'
import { CLIPS } from './clips.mjs'

const [, , src, cmuDir, styleDir, out = 'src/sim3d/assets/athlete.glb'] = process.argv
const KEEP = new Set(['Idle_Loop', 'Walk_Loop', 'Push_Loop'])
const OUT_HZ = 60
const io = new NodeIO().registerExtensions(ALL_EXTENSIONS)
const doc = await io.read(src)
const root = doc.getRoot()
const rig = buildRig(doc)
const nodeByName = Object.fromEntries(root.listNodes().map((n) => [n.getName(), n]))
const buffer = root.listBuffers()[0]
const meta = {}
const asfs = {}

for (const spec of CLIPS) {
  let srcM
  if (spec.take.endsWith('.bvh')) srcM = bvhSource(parseBVH(fs.readFileSync(`${styleDir}/${spec.take}`, 'utf8')))
  else {
    const subj = String(Number(spec.take.split('_')[0]))
    const asf = asfs[subj] ??= parseASF(fs.readFileSync(`${cmuDir}/${subj}.asf`, 'utf8'))
    srcM = cmuSource(asf, parseAMC(fs.readFileSync(`${cmuDir}/${spec.take}.amc`, 'utf8')))
  }
  const HZ = srcM.hz
  const rt = makeRetargeter(srcM, rig)
  // 1. raw retarget (no yaw) over the window to find the cut and the facing
  let a = Math.round((spec.from ?? 0) * HZ), b = spec.to ? Math.min(srcM.n - 1, Math.round(spec.to * HZ)) : srcM.n - 1
  const win = Array.from({ length: b - a + 1 }, (_, k) => rt.frame(a + k))
  const rawAt = (i) => win[i - a]
  if (spec.loop === 'pose') {
    // best-matching pair of frames one cycle apart (pose + pose velocity), for gaits without clean strikes
    const lo = Math.round((spec.minCycle ?? 0.3) * HZ), hi = Math.round((spec.maxCycle ?? 0.8) * HZ)
    const dist = (i, j) => {
      let d = 0
      for (const t of BONES_OUT) d += 2 * Math.acos(Math.min(1, Math.abs(rawAt(i).q[t].dot(rawAt(j).q[t]))))
      return d + 10 * Math.abs(rawAt(i).hips.y - rawAt(j).hips.y)
    }
    let best = Infinity, bi = a, bj = b
    for (let i = a; i + lo < b; i += 2) for (let j = i + lo; j <= Math.min(b - 2, i + hi); j++) {
      const d = dist(i, j) + dist(i + 2, j + 2)
      if (d < best) { best = d; bi = i; bj = j }
    }
    a = bi; b = bj
  } else if (spec.loop) {
    const st = strikes(win.map((r) => r.feet), 'L', HZ).map((i) => i + a)
    if (st.length < 2) { console.log('SKIP', spec.name, st); continue }; if (false) throw new Error(spec.name + ': no full stride in ' + spec.take + ' strikes ' + st)
    const k = Math.max(0, Math.floor((st.length - 2) / 2) + (spec.stride ?? 0))
    a = st[k]; b = st[k + 1]
  }
  // 2. normalise yaw: loops / one-shots face +Z at the start (travel direction for forward runs)
    let yaw0
  if (spec.align === 'travel') { const d = rawAt(b).hips.clone().sub(rawAt(a).hips); yaw0 = Math.atan2(d.x, d.z) }
  else {
    // average facing over the cut (from the hips' sideways axis: left hip -> right hip)
    let sx = 0, sz = 0
    for (let i = a; i <= b; i++) { const y = facingYawOf(rawAt(i)); sx += Math.sin(y); sz += Math.cos(y) }
    yaw0 = Math.atan2(sx, sz)
  }
  yaw0 += (spec.yawOffset ?? 0) * Math.PI / 180
  const Qy = new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 1, 0), -yaw0)
  const raw = Array.from({ length: b - a + 1 }, (_, k) => rt.frame(a + k, Qy))
  const n = raw.length
  // 3. root trajectory: smoothed hips xz; loops use the straight line start -> end
  const hx = raw.map((r) => r.hips.x), hz = raw.map((r) => r.hips.z)
  let rx, rz
  if (spec.loop) { rx = hx.map((_, i) => hx[0] + (hx[n - 1] - hx[0]) * i / (n - 1)); rz = hz.map((_, i) => hz[0] + (hz[n - 1] - hz[0]) * i / (n - 1)) }
  else { rx = smooth(hx, Math.round(HZ / 4)); rz = smooth(hz, Math.round(HZ / 4)) }
  const ox = rx[0], oz = rz[0]
  // 4. ground: lowest foot over the clip sits on the turf
  const ground = Math.min(...raw.map((r) => Math.min(r.feet.L.y, r.feet.R.y, r.feet.Lh.y - 0.06, r.feet.Rh.y - 0.06)))
  // 5. loop seam: distribute the end/start rotation mismatch over the cycle
  const bones = BONES_OUT
  if (spec.loop) {
    for (const t of bones) {
      const q0 = raw[0].q[t], q1 = raw[n - 1].q[t]
      const d = q0.clone().multiply(q1.clone().invert()) // q0 = d * q1
      for (let i = 0; i < n; i++) raw[i].q[t] = new THREE.Quaternion().slerp(d, i / (n - 1)).multiply(raw[i].q[t])
    }
    const dy = raw[0].hips.y - raw[n - 1].hips.y
    raw.forEach((r, i) => { r.hips.y += dy * i / (n - 1) })
  }
  // 6. keys at OUT_HZ
  const step = HZ / OUT_HZ
  const idx = []
  for (let f = 0; f <= n - 1 + 1e-6; f += step) idx.push(Math.round(f))
  if (idx[idx.length - 1] !== n - 1) idx.push(n - 1)
  const times = idx.map((i) => i / HZ)
  const anim = doc.createAnimation(spec.name)
  const hipsNode = rig.objs['DEF-hips']
  const parentInv = new THREE.Matrix4().copy(hipsNode.parent.matrixWorld).invert()
  const tAcc = doc.createAccessor().setType('SCALAR').setArray(new Float32Array(times)).setBuffer(buffer)
  for (const t of bones) {
    const arr = new Float32Array(idx.length * 4)
    let prev = null
    idx.forEach((i, k) => {
      const q = raw[i].q[t].clone().normalize()
      if (prev && prev.dot(q) < 0) q.set(-q.x, -q.y, -q.z, -q.w)
      prev = q
      arr.set([q.x, q.y, q.z, q.w], k * 4)
    })
    const s = doc.createAnimationSampler().setInput(tAcc).setOutput(doc.createAccessor().setType('VEC4').setArray(arr).setBuffer(buffer)).setInterpolation('LINEAR')
    anim.addSampler(s).addChannel(doc.createAnimationChannel().setTargetNode(nodeByName[t]).setTargetPath('rotation').setSampler(s))
  }
  const harr = new Float32Array(idx.length * 3)
  idx.forEach((i, k) => {
    const w = new THREE.Vector3(raw[i].hips.x - rx[i], raw[i].hips.y - ground, raw[i].hips.z - rz[i]).applyMatrix4(parentInv)
    harr.set([w.x, w.y, w.z], k * 3)
  })
  const hs = doc.createAnimationSampler().setInput(tAcc).setOutput(doc.createAccessor().setType('VEC3').setArray(harr).setBuffer(buffer)).setInterpolation('LINEAR')
  anim.addSampler(hs).addChannel(doc.createAnimationChannel().setTargetNode(nodeByName['DEF-hips']).setTargetPath('translation').setSampler(hs))
  // 7. metadata (metres, seconds; char frame: +Z forward, +X left)
  const dur = (n - 1) / HZ
  const m = { take: spec.take, duration: +dur.toFixed(4), loop: !!spec.loop }
  if (spec.loop) {
    m.velocity = [+((rx[n - 1] - rx[0]) / dur).toFixed(4), +((rz[n - 1] - rz[0]) / dur).toFixed(4)]
    m.speed = +Math.hypot(m.velocity[0], m.velocity[1]).toFixed(4)
    m.rootCycle = +(m.speed * dur).toFixed(4)
    // stride the renderer must use: how far the planted foot sweeps back (relative to the root)
    // per cycle. Equals the root travel for a clean capture; differs when the actor drifted.
    const ux = m.velocity[0] / m.speed, uz = m.velocity[1] / m.speed
    // measured on the target rig itself (retargeting keeps angles, not foot positions)
    const toes = raw.map((r) => {
      for (const t of bones) rig.objs[t].quaternion.copy(r.q[t])
      rig.objs['DEF-hips'].position.copy(new THREE.Vector3(r.hips.x - rx[0], r.hips.y - ground, r.hips.z - rz[0]).applyMatrix4(parentInv))
      rig.top.updateMatrixWorld(true)
      return [rig.worldP('DEF-toe.L'), rig.worldP('DEF-toe.R')]
    })
    rig.reset(); rig.top.updateMatrixWorld(true)
    const floor = Math.min(...toes.map(([l, r]) => Math.min(l.y, r.y)))
    let sw = 0, cnt = 0
    for (let i = 1; i < n; i++) {
      const k = toes[i][0].y < toes[i][1].y ? 0 : 1
      if (toes[i][k].y > floor + 0.02 || toes[i - 1][k].y > floor + 0.02) continue
      // relative to the root (the in-place clip moves the hips by the residual only)
      const dx = (toes[i][k].x - (rx[i] - rx[0])) - (toes[i - 1][k].x - (rx[i - 1] - rx[0]))
      const dz = (toes[i][k].z - (rz[i] - rz[0])) - (toes[i - 1][k].z - (rz[i - 1] - rz[0]))
      sw += -(dx * ux + dz * uz); cnt++
    }
    m.cycle = +(Math.abs(sw) * (n - 1) / Math.max(1, cnt)).toFixed(4)
    m.speed = +(m.cycle / dur).toFixed(4)
  } else {
    // root motion at 30 Hz: x, z (metres from the start), facing yaw (rad)
    const r = []
    for (let i = 0; i < n; i += Math.round(HZ / 30)) r.push(+(rx[i] - ox).toFixed(3), +(rz[i] - oz).toFixed(3))
    m.root = r
    m.rootHz = 30
  }
  // foot contacts as phase windows (fraction of the clip) for foot locking
  for (const side of ['L', 'R']) {
    const y = raw.map((r) => Math.min(r.feet[side].y, r.feet[side + 'h'].y) - ground)
    const c = []
    let s0 = -1
    for (let i = 0; i < n; i++) {
      const on = y[i] < 0.06
      if (on && s0 < 0) s0 = i
      if ((!on || i === n - 1) && s0 >= 0) { c.push([+(s0 / (n - 1)).toFixed(3), +(i / (n - 1)).toFixed(3)]); s0 = -1 }
    }
    m['contact' + side] = c
  }
  meta[spec.name] = m
  console.log(spec.name.padEnd(14), spec.take, `${dur.toFixed(2)}s`, m.speed ? `${m.speed.toFixed(2)} m/s cycle ${m.cycle.toFixed(2)} m (root ${m.rootCycle.toFixed(2)})` : `root ${m.root.length / 2} keys`)

  function facingYawOf(r) { return facingYaw(r.rootR) }
}

// drop unused UAL clips / channels (as the old athlete build did)
for (const a of root.listAnimations()) if (!KEEP.has(a.getName()) && !CLIPS.some((c) => c.name === a.getName())) { a.listChannels().forEach((c) => c.dispose()); a.listSamplers().forEach((s) => s.dispose()); a.dispose() }
for (const m of root.listMeshes()) for (const p of m.listPrimitives()) if (p.getAttribute('TEXCOORD_1')) p.setAttribute('TEXCOORD_1', null)
for (const a of root.listAnimations()) for (const c of a.listChannels()) if (c.getTargetPath() === 'scale' || /f_|thumb/.test(c.getTargetNode()?.getName() ?? '') || (c.getTargetPath() === 'translation' && c.getTargetNode()?.getName() !== 'DEF-hips')) { c.getSampler().dispose(); c.dispose() }
await doc.transform(resample({ tolerance: 0.0005 }), dedup(), prune({ keepAttributes: false, keepLeaves: false }), quantize({ quantizePosition: 14, quantizeNormal: 10, quantizeTexcoord: 12 }), prune())
for (const a of root.listAccessors()) if (!a.listParents().some((p) => p.propertyType !== 'Root')) a.dispose()
await io.write(out, doc)
fs.writeFileSync(out.replace(/\.glb$/, '') + '.motions.json', JSON.stringify(meta, null, 1))
console.log('wrote', out, (fs.statSync(out).size / 1024).toFixed(0) + ' KB;', root.listAnimations().map((a) => a.getName()).join(', '))
