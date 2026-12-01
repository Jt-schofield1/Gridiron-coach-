/**
 * Football gear for the athlete, built in code (original work): helmet shell with ear holes and a
 * face opening, a two-bar-plus-cage facemask, centre stripe, shoulder pads under the jersey,
 * sleeve caps and front/back jersey numbers. Everything is authored in the athlete mesh's own
 * (bind) space and rides a bone rigidly via `bone.matrixWorld * boneInverse`, exactly like skinning.
 *
 * Also: per-vertex region ids (skin / jersey / pants / socks / cleats / gloves / stripe / trim)
 * and inflate amounts for the body mesh, so one shared geometry can wear any team's kit and any
 * position's build (linemen thicker) with per-player shader uniforms.
 */
import * as THREE from 'three'
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js'

export const REGION = { skin: 0, jersey: 1, pants: 2, socks: 3, cleats: 4, gloves: 5, pantStripe: 6, trim: 7 } as const

/** Mesh-space anchors measured from the asset's inverse bind matrices (metres). */
const HEAD_C = new THREE.Vector3(0, 0.805, -0.022)

/** Ellipsoid shell with the lower-front face opening and ear holes cut away. */
function helmetShell() {
  const g = new THREE.SphereGeometry(1, 40, 28)
  const p = g.getAttribute('position') as THREE.BufferAttribute
  const keep: number[] = []
  const idx = g.getIndex()!
  const inOpening = (x: number, y: number, z: number) => {
    // face opening: front, below the brow, above the chin bar line
    if (z > 0.35 && y < 0.18 && y > -0.78 && Math.abs(x) < 0.62) return true
    // trim the bottom so the shell ends at the jaw / back of the neck
    if (y < -0.62 && z < 0.4) return true
    if (y < -0.86) return true
    // ear holes
    if (Math.abs(x) > 0.93 && Math.abs(y + 0.15) < 0.11 && Math.abs(z - 0.02) < 0.1) return true
    return false
  }
  for (let f = 0; f < idx.count; f += 3) {
    const a = idx.getX(f), b = idx.getX(f + 1), c = idx.getX(f + 2)
    const cx = (p.getX(a) + p.getX(b) + p.getX(c)) / 3, cy = (p.getY(a) + p.getY(b) + p.getY(c)) / 3, cz = (p.getZ(a) + p.getZ(b) + p.getZ(c)) / 3
    if (!inOpening(cx, cy, cz)) keep.push(a, b, c)
  }
  g.setIndex(keep)
  // a slightly squarer, longer shell (modern helmets are deep front-to-back with a flared back)
  for (let i = 0; i < p.count; i++) {
    let x = p.getX(i), y = p.getY(i), z = p.getZ(i)
    const back = z < 0 ? 1 + 0.08 * Math.max(0, -y) : 1
    x *= 0.128 * (1 + 0.04 * Math.max(0, -y))
    y *= 0.138
    z *= 0.152 * back
    p.setXYZ(i, x + HEAD_C.x, y + HEAD_C.y + 0.012, z + HEAD_C.z + 0.008)
  }
  g.computeVertexNormals()
  return g
}

/** Facemask: brow bar, two horizontal bars wrapping the opening, centre cage struts, side struts. */
function facemask() {
  const parts: THREE.BufferGeometry[] = []
  const tube = (pts: THREE.Vector3[], r = 0.0062) => parts.push(new THREE.TubeGeometry(new THREE.CatmullRomCurve3(pts), 24, r, 6, false))
  const C = HEAD_C
  const arc = (y: number, rx: number, rz: number, zOff: number, span = 1.15) => {
    const pts: THREE.Vector3[] = []
    for (let k = 0; k <= 10; k++) {
      const a = -span + (2 * span * k) / 10
      pts.push(new THREE.Vector3(C.x + Math.sin(a) * rx, C.y + y, C.z + zOff + Math.cos(a) * rz))
    }
    return pts
  }
  tube(arc(-0.015, 0.118, 0.158, 0.006, 0.95))
  tube(arc(-0.058, 0.112, 0.168, 0.002, 1.05))
  tube(arc(-0.1, 0.098, 0.158, -0.004, 1.12))
  // vertical cage struts
  for (const x of [-0.034, 0.034]) tube([new THREE.Vector3(C.x + x, C.y - 0.012, C.z + 0.163), new THREE.Vector3(C.x + x * 1.05, C.y - 0.06, C.z + 0.172), new THREE.Vector3(C.x + x * 0.9, C.y - 0.104, C.z + 0.155)])
  // side struts back to the shell
  for (const s of [-1, 1]) tube([new THREE.Vector3(C.x + s * 0.112, C.y - 0.012, C.z + 0.055), new THREE.Vector3(C.x + s * 0.104, C.y - 0.06, C.z + 0.078), new THREE.Vector3(C.x + s * 0.09, C.y - 0.1, C.z + 0.06)])
  // chin cup
  parts.push(new THREE.SphereGeometry(0.03, 10, 6, 0, Math.PI * 2, 0, Math.PI / 2).scale(1.3, 0.6, 0.8).rotateX(-Math.PI / 2 - 0.5).translate(C.x, C.y - 0.13, C.z + 0.112))
  return mergeGeometries(parts.map((g) => g.toNonIndexed()))!
}

function helmetStripe() {
  const g = new THREE.TorusGeometry(1, 0.11, 6, 36, Math.PI * 1.15)
  g.rotateY(Math.PI / 2)
  g.rotateX(-0.08 * Math.PI)
  const p = g.getAttribute('position') as THREE.BufferAttribute
  for (let i = 0; i < p.count; i++) p.setXYZ(i, p.getX(i) * 0.14 * 0.6 + HEAD_C.x, p.getY(i) * 0.1415 + HEAD_C.y + 0.012, p.getZ(i) * 0.156 + HEAD_C.z + 0.004)
  g.computeVertexNormals()
  return g
}

/** Shoulder pads under the jersey: a broad dome over the shoulders, flatter on the chest/back. */
function shoulderPads() {
  const g = new THREE.SphereGeometry(1, 32, 20, 0, Math.PI * 2, 0, Math.PI * 0.62)
  const p = g.getAttribute('position') as THREE.BufferAttribute
  for (let i = 0; i < p.count; i++) {
    const x = p.getX(i), y = p.getY(i), z = p.getZ(i)
    // squarer shoulders: push the outer edges up a little (the "arch" over the AC joint)
    const arch = 0.03 * Math.pow(Math.abs(x), 3)
    p.setXYZ(i, x * 0.265, 0.505 + y * 0.115 + arch, -0.035 + z * 0.168 * (z > 0 ? 1 : 1.05))
  }
  g.computeVertexNormals()
  return g
}

/** Sleeve cap over each deltoid; authored for the left arm (mirror x for the right). */
function sleeveCap(side: 1 | -1) {
  const g = new THREE.SphereGeometry(1, 16, 10, 0, Math.PI * 2, 0, Math.PI * 0.6)
  g.rotateZ(-side * Math.PI * 0.5)
  g.scale(0.07, 0.085, 0.085)
  g.translate(side * 0.235, 0.545, -0.087)
  return g
}

/** Numbers bent around the pads: front (chest) and back. UVs cover one atlas cell. */
function numberPlane(front: boolean) {
  const w = front ? 0.2 : 0.25, h = front ? 0.17 : 0.21
  const g = new THREE.PlaneGeometry(w, h, 10, 1)
  const p = g.getAttribute('position') as THREE.BufferAttribute
  const rx = 0.24, rz = front ? 0.162 : 0.19
  for (let i = 0; i < p.count; i++) {
    const x = p.getX(i)
    const z = rz * Math.sqrt(Math.max(0, 1 - (x / rx) ** 2))
    p.setZ(i, z + 0.004)
  }
  if (!front) g.rotateY(Math.PI)
  g.translate(0, front ? 0.44 : 0.47, -0.035)
  g.computeVertexNormals()
  return g
}

export function buildGear() {
  const caps = mergeGeometries([sleeveCap(1), sleeveCap(-1)].map((g) => g.toNonIndexed()))!
  return {
    helmet: helmetShell(),
    mask: facemask(),
    stripe: helmetStripe(),
    pads: shoulderPads(),
    capL: sleeveCap(1),
    capR: sleeveCap(-1),
    caps,
    numFront: numberPlane(true),
    numBack: numberPlane(false),
  }
}

/**
 * Region id + inflate (base metres, extra metres per unit bulk) for every body vertex,
 * from the dominant skinning bone and the mesh-space position.
 */
export function bodyRegions(geo: THREE.BufferGeometry, boneNames: string[]) {
  const pos = geo.getAttribute('position') as THREE.BufferAttribute
  const nrm = geo.getAttribute('normal') as THREE.BufferAttribute
  const si = geo.getAttribute('skinIndex') as THREE.BufferAttribute
  const sw = geo.getAttribute('skinWeight') as THREE.BufferAttribute
  const region = new Float32Array(pos.count)
  const inflate = new Float32Array(pos.count * 2)
  for (let v = 0; v < pos.count; v++) {
    let best = 0, bw = -1
    for (let k = 0; k < 4; k++) { const w = sw.getComponent(v, k); if (w > bw) { bw = w; best = si.getComponent(v, k) } }
    const b = boneNames[best] ?? ''
    const x = pos.getX(v), y = pos.getY(v), nx = nrm.getX(v), nz = nrm.getZ(v)
    let r: number = REGION.skin, base = 0, bulk = 0
    if (/head/.test(b)) { r = REGION.skin; base = 0 }
    else if (/neck/.test(b)) { r = y < 0.6 ? REGION.trim : REGION.skin; base = 0.004; bulk = 0.012 }
    else if (/spine|shoulder/.test(b)) {
      r = REGION.jersey
      base = 0.03; bulk = 0.045
      // belly for the big men
      if (y < 0.36 && nz > 0.3) bulk += 0.035 * nz
    } else if (/hips/.test(b)) {
      r = y > 0.11 ? REGION.jersey : REGION.pants
      base = 0.022; bulk = 0.04
      if (y > 0.07 && y < 0.11) r = REGION.trim // belt
    } else if (/upper_arm/.test(b)) {
      const ax = Math.abs(x)
      r = ax < 0.33 ? REGION.jersey : ax < 0.36 ? REGION.trim : REGION.skin
      base = ax < 0.36 ? 0.016 : 0.004; bulk = 0.03
    } else if (/forearm/.test(b)) { r = REGION.skin; base = 0.003; bulk = 0.018 }
    else if (/hand|f_|thumb/.test(b)) { r = REGION.gloves; base = 0.006; bulk = 0.006 }
    else if (/thigh/.test(b)) {
      r = Math.abs(nx) > 0.82 && Math.sign(nx) === Math.sign(x) ? REGION.pantStripe : REGION.pants
      base = 0.018; bulk = 0.036
    } else if (/shin/.test(b)) {
      r = y > -0.47 ? REGION.pants : REGION.socks
      base = y > -0.47 ? 0.014 : 0.006; bulk = 0.01
    } else if (/foot|toe/.test(b)) { r = REGION.cleats; base = 0.01; bulk = 0.004 }
    region[v] = r
    inflate[v * 2] = base
    inflate[v * 2 + 1] = bulk
  }
  // the mannequin is flat shaded (split normals): inflate along a normal averaged over every
  // vertex sharing a position, so the surface swells as one piece instead of tearing into shards
  const key = (i: number) => `${Math.round(pos.getX(i) * 2000)},${Math.round(pos.getY(i) * 2000)},${Math.round(pos.getZ(i) * 2000)}`
  const acc = new Map<string, THREE.Vector3>()
  for (let v = 0; v < pos.count; v++) {
    const k = key(v)
    const a = acc.get(k) ?? new THREE.Vector3()
    a.x += nrm.getX(v); a.y += nrm.getY(v); a.z += nrm.getZ(v)
    acc.set(k, a)
  }
  const smooth = new Float32Array(pos.count * 3)
  for (let v = 0; v < pos.count; v++) {
    const a = acc.get(key(v))!.clone().normalize()
    smooth[v * 3] = a.x; smooth[v * 3 + 1] = a.y; smooth[v * 3 + 2] = a.z
  }
  geo.setAttribute('aSmoothN', new THREE.BufferAttribute(smooth, 3))
  geo.setAttribute('aRegion', new THREE.BufferAttribute(region, 1))
  geo.setAttribute('aInflate', new THREE.BufferAttribute(inflate, 2))
  return geo
}
