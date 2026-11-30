/**
 * Stylised procedural low-poly football players, fully instanced:
 * every body part is one InstancedMesh shared by all 22 players (about 15 draw calls total).
 * A tiny per-player joint hierarchy (plain Object3Ds, not rendered) is posed procedurally
 * each frame from the baked simulation (run cycle from stride phase, stances, blocking,
 * throwing, catching, ball tuck) and its world matrices are copied into the instances.
 */
import { useFrame, type ThreeEvent } from '@react-three/fiber'
import { useEffect, useMemo, useRef } from 'react'
import * as THREE from 'three'
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js'
import { FLAG, hash01, samplePlayer, type PlayerSample, type SimResult } from './sim'
import { headingToRotY, useScene } from './context'
import type { Kit, TeamColors } from './kit'

const M2Y = 1 / 0.9144 // rig is modelled in metres, the world is in yards

// ------------------------------------------------------------------ geometry

function lathe(profile: [number, number][], segs = 16, zScale = 0.62) {
  const g = new THREE.LatheGeometry(profile.map(([r, y]) => new THREE.Vector2(r, y)), segs)
  g.scale(1, 1, zScale)
  g.computeVertexNormals()
  return g
}

function capsuleDown(r: number, len: number, segs = 8) {
  // capsule whose top cap sits at the joint (origin) and extends down -y
  return new THREE.CapsuleGeometry(r, len, 4, segs).translate(0, -(len / 2 + r * 0.6), 0)
}

/** A plane bent around an ellipse so the jersey number hugs the torso. */
function bentPlane(w: number, h: number, rx: number, rz: number, front: 1 | -1) {
  const g = new THREE.PlaneGeometry(w, h, 8, 1)
  const p = g.getAttribute('position') as THREE.BufferAttribute
  for (let i = 0; i < p.count; i++) {
    const x = p.getX(i)
    const z = rz * Math.sqrt(Math.max(0, 1 - (x / rx) ** 2)) + 0.006
    p.setZ(i, z)
  }
  if (front === -1) g.rotateY(Math.PI)
  g.computeVertexNormals()
  return g
}

function buildGeometries() {
  const torso = lathe([[0.0, -0.05], [0.168, -0.05], [0.165, 0.06], [0.175, 0.16], [0.205, 0.26], [0.25, 0.36], [0.285, 0.43], [0.27, 0.49], [0.19, 0.535], [0.08, 0.56], [0.0, 0.56]], 18, 0.64)
  const hips = lathe([[0.0, -0.13], [0.12, -0.13], [0.16, -0.06], [0.158, 0.0], [0.15, 0.03], [0.0, 0.03]], 16, 0.66)
  const thigh = capsuleDown(0.088, 0.3)
  const shin = capsuleDown(0.06, 0.34)
  const shoe = new THREE.BoxGeometry(0.105, 0.08, 0.27, 1, 1, 1).translate(0, -0.04, 0.055)
  const upperArm = capsuleDown(0.068, 0.17)
  const forearm = capsuleDown(0.052, 0.17)
  const hand = new THREE.SphereGeometry(0.056, 8, 6).scale(0.9, 1.25, 0.75).translate(0, -0.03, 0)
  const neck = new THREE.CylinderGeometry(0.062, 0.07, 0.13, 10).translate(0, 0.05, 0)
  const helmet = new THREE.SphereGeometry(0.158, 22, 16).scale(0.96, 1.0, 1.12).translate(0, 0.01, -0.005)
  // face peeks out at the front of the helmet
  const face = new THREE.SphereGeometry(0.1, 12, 10).scale(0.9, 1.05, 0.8).translate(0, -0.035, 0.105)
  // facemask: two horizontal bars + centre bar + side struts
  const bar = (y: number, r: number) => new THREE.TorusGeometry(r, 0.0105, 5, 18, 2.3).rotateX(Math.PI / 2).rotateY(Math.PI / 2 - 2.3 / 2 + Math.PI).translate(0, y, 0.02)
  const maskParts = [bar(-0.035, 0.168), bar(-0.095, 0.15), new THREE.CylinderGeometry(0.011, 0.011, 0.085, 5).translate(0, -0.065, 0.188)]
  const mask = mergeGeometries(maskParts.map((g) => g.toNonIndexed()))!
  // racing stripe over the crown
  const stripe = new THREE.TorusGeometry(0.16, 0.024, 5, 26, Math.PI * 1.05).rotateY(Math.PI / 2).rotateX(-0.06).scale(1, 1, 1.12).translate(0, 0.012, -0.01)
  const numFront = bentPlane(0.22, 0.2, 0.235, 0.235 * 0.64, 1).translate(0, 0.27, 0)
  const numBack = bentPlane(0.28, 0.25, 0.25, 0.25 * 0.64, -1).translate(0, 0.3, 0)
  return { torso, hips, thigh, shin, shoe, upperArm, forearm, hand, neck, helmet, face, mask, stripe, numFront, numBack }
}

function numberAtlas() {
  const c = document.createElement('canvas')
  c.width = c.height = 1024
  const ctx = c.getContext('2d')!
  ctx.fillStyle = '#fff'
  ctx.textAlign = 'center'
  ctx.textBaseline = 'middle'
  ctx.font = '400 80px Graduate, "Archivo Variable", serif'
  for (let n = 0; n < 100; n++) {
    const col = n % 10, row = Math.floor(n / 10)
    ctx.fillText(String(n), col * 102.4 + 51.2, row * 102.4 + 56, 96)
  }
  const t = new THREE.CanvasTexture(c)
  t.colorSpace = THREE.SRGBColorSpace
  t.anisotropy = 4
  return t
}

// ------------------------------------------------------------------ rig

interface Rig {
  root: THREE.Object3D
  pelvis: THREE.Object3D
  spine: THREE.Object3D
  chest: THREE.Object3D
  head: THREE.Object3D
  shoulder: [THREE.Object3D, THREE.Object3D]
  elbow: [THREE.Object3D, THREE.Object3D]
  hand: [THREE.Object3D, THREE.Object3D]
  hip: [THREE.Object3D, THREE.Object3D]
  knee: [THREE.Object3D, THREE.Object3D]
  ankle: [THREE.Object3D, THREE.Object3D]
  tuck: THREE.Object3D
  front: THREE.Object3D
  eyes: THREE.Object3D
}

function makeRig(): Rig {
  const o = () => new THREE.Object3D()
  const root = o(), pelvis = o(), spine = o(), chest = o(), head = o(), tuck = o(), front = o(), eyes = o()
  root.add(pelvis)
  pelvis.add(spine)
  spine.add(chest)
  chest.position.y = 0.0
  const neck = o()
  neck.position.set(0, 0.54, 0.01)
  chest.add(neck)
  head.position.set(0, 0.17, 0.02)
  neck.add(head)
  eyes.position.set(0, 0.0, 0.2)
  head.add(eyes)
  const mk = (side: 1 | -1) => {
    // side +1 = player's left (+x when facing +z)
    const sh = o(); sh.position.set(side * 0.228, 0.44, -0.01); chest.add(sh)
    const el = o(); el.position.set(0, -0.3, 0); sh.add(el)
    const ha = o(); ha.position.set(0, -0.28, 0); el.add(ha)
    const hp = o(); hp.position.set(side * 0.095, -0.06, 0); pelvis.add(hp)
    const kn = o(); kn.position.set(0, -0.45, 0); hp.add(kn)
    const an = o(); an.position.set(0, -0.44, 0); kn.add(an)
    return { sh, el, ha, hp, kn, an }
  }
  const L = mk(1), R = mk(-1)
  // ball anchors: tucked under the right arm, and held in front of the chest
  tuck.position.set(-0.17, 0.27, 0.13)
  tuck.rotation.set(-0.55, 0.15, 0)
  chest.add(tuck)
  front.position.set(0, 0.3, 0.3)
  front.rotation.set(-0.2, 0, 0)
  chest.add(front)
  return {
    root, pelvis, spine, chest, head, tuck, front, eyes,
    shoulder: [L.sh, R.sh], elbow: [L.el, R.el], hand: [L.ha, R.ha], hip: [L.hp, R.hp], knee: [L.kn, R.kn], ankle: [L.an, R.an],
  }
}

// pose vector layout
const P = { pelvisH: 0, lean: 1, thighL: 2, thighR: 3, kneeL: 4, kneeR: 5, armLx: 6, armRx: 7, armLz: 8, armRz: 9, elbowL: 10, elbowR: 11, twist: 12, footL: 13, footR: 14 } as const
const NP = 15

const LINE = ['LT', 'LG', 'C', 'RG', 'RT', 'T', 'G', 'DT', 'NT', 'DE', 'TE', 'Y']
const DOWN_LINEMEN = ['LT', 'LG', 'C', 'RG', 'RT', 'T', 'G', 'DT', 'NT', 'DE']

interface Static {
  kit: Kit
  skin: THREE.Color
  three: boolean
  qb: boolean
  bulk: number
  height: number
  number: number
  /** throw (pass) time if this player throws */
  throwT: number
  /** [start, end] windows when a pass is in the air to this player */
  catchWin: [number, number] | null
}

const SKINS = [[0.36, 0.2, 0.12], [0.55, 0.34, 0.22], [0.78, 0.55, 0.4], [0.25, 0.14, 0.09], [0.66, 0.45, 0.32], [0.86, 0.66, 0.52]]

function computePose(out: Float32Array, s: PlayerSample, st: Static, t: number, extra: { carrier: boolean; holdFront: boolean }) {
  const sp = Math.abs(s.speed)
  const k = Math.min(1.15, sp / 7.2)
  const w = s.phase * Math.PI * 2
  const back = s.speed < -0.3 ? -1 : 1
  const sw = Math.sin(w), cw = Math.cos(w)
  const amp = 0.12 + 0.95 * k
  // ---- locomotion (blends from a relaxed stand at k=0 to a sprint)
  out[P.pelvisH] = 0.98 - 0.06 * k + 0.035 * k * Math.abs(cw)
  out[P.lean] = 0.04 + 0.28 * k * (back < 0 ? 0.6 : 1)
  out[P.thighL] = amp * sw * back
  out[P.thighR] = -amp * sw * back
  out[P.kneeL] = 0.12 + (0.25 + 1.25 * k) * Math.max(0, cw * back) + 0.15 * k
  out[P.kneeR] = 0.12 + (0.25 + 1.25 * k) * Math.max(0, -cw * back) + 0.15 * k
  out[P.armLx] = -0.85 * amp * sw * back
  out[P.armRx] = 0.85 * amp * sw * back
  out[P.armLz] = 0.12
  out[P.armRz] = -0.12
  out[P.elbowL] = -(0.35 + 1.0 * k)
  out[P.elbowR] = -(0.35 + 1.0 * k)
  out[P.twist] = 0.12 * k * sw * back
  out[P.footL] = 0
  out[P.footR] = 0

  if (s.flags & FLAG.stance) {
    if (st.three) {
      // three-point stance
      out[P.pelvisH] = 0.66; out[P.lean] = 1.22; out[P.twist] = 0
      out[P.thighL] = 1.05; out[P.thighR] = 0.75; out[P.kneeL] = 1.55; out[P.kneeR] = 1.25
      out[P.armRx] = -0.0; out[P.armRz] = -0.05; out[P.elbowR] = -0.05
      out[P.armLx] = -0.5; out[P.armLz] = 0.25; out[P.elbowL] = -1.2
      out[P.footL] = -0.4; out[P.footR] = -0.2
    } else if (st.qb) {
      out[P.pelvisH] = 0.88; out[P.lean] = 0.35; out[P.twist] = 0
      out[P.thighL] = 0.45; out[P.thighR] = 0.35; out[P.kneeL] = 0.8; out[P.kneeR] = 0.7
      out[P.armLx] = 0.55; out[P.armRx] = 0.55; out[P.armLz] = 0.2; out[P.armRz] = -0.2; out[P.elbowL] = -1.5; out[P.elbowR] = -1.5
    } else {
      // two-point ready stance
      out[P.pelvisH] = 0.86; out[P.lean] = 0.5; out[P.twist] = 0
      out[P.thighL] = 0.55; out[P.thighR] = 0.35; out[P.kneeL] = 0.95; out[P.kneeR] = 0.75
      out[P.armLx] = 0.35; out[P.armRx] = 0.35; out[P.armLz] = 0.15; out[P.armRz] = -0.15; out[P.elbowL] = -1.1; out[P.elbowR] = -1.1
    }
    return
  }
  if (s.flags & FLAG.engaged) {
    // hands inside, leaning into the block, feet churning
    out[P.lean] = 0.62; out[P.pelvisH] = 0.86
    out[P.armLx] = 1.35; out[P.armRx] = 1.35; out[P.armLz] = 0.12; out[P.armRz] = -0.12; out[P.elbowL] = -0.45; out[P.elbowR] = -0.45
    out[P.thighL] = 0.45 + 0.3 * sw; out[P.thighR] = 0.45 - 0.3 * sw; out[P.kneeL] = 0.8 + 0.3 * Math.max(0, cw); out[P.kneeR] = 0.8 + 0.3 * Math.max(0, -cw)
    out[P.twist] = 0
  }
  if (s.flags & FLAG.down) {
    out[P.armLx] = 2.1; out[P.armRx] = 1.9; out[P.armLz] = 0.4; out[P.armRz] = -0.4; out[P.elbowL] = -0.4; out[P.elbowR] = -0.6
    out[P.thighL] = 0.25; out[P.thighR] = -0.1; out[P.kneeL] = 0.5; out[P.kneeR] = 0.3; out[P.lean] = 0.25; out[P.twist] = 0
    return
  }
  if (extra.carrier) {
    // ball tucked high and tight under the right arm
    out[P.armRx] = 0.15; out[P.armRz] = -0.05; out[P.elbowR] = -2.0
  }
  if (extra.holdFront) {
    out[P.armLx] = 0.7; out[P.armRx] = 0.7; out[P.armLz] = 0.35; out[P.armRz] = -0.35; out[P.elbowL] = -1.85; out[P.elbowR] = -1.85
  }
  // throwing motion around the release
  if (st.throwT < Infinity) {
    const u = (t - (st.throwT - 0.42)) / 0.62
    if (u > 0 && u < 1) {
      const cock = u < 0.62 ? u / 0.62 : 1 - (u - 0.62) / 0.38
      const release = u < 0.62 ? 0 : (u - 0.62) / 0.38
      out[P.armRz] = -1.35 * cock - 0.4 * release
      out[P.armRx] = -0.5 * cock + 1.6 * release
      out[P.elbowR] = -1.6 * cock - 0.2
      out[P.armLx] = 1.0 * cock; out[P.armLz] = 0.4; out[P.elbowL] = -0.6
      out[P.twist] = -0.5 * cock + 0.4 * release
    }
  }
  // reaching for a catch
  if (st.catchWin && t > st.catchWin[1] - 0.45 && t < st.catchWin[1] + 0.12) {
    out[P.armLx] = 2.2; out[P.armRx] = 2.2; out[P.armLz] = 0.15; out[P.armRz] = -0.15; out[P.elbowL] = -0.35; out[P.elbowR] = -0.35
  }
}

function applyPose(r: Rig, p: Float32Array, st: Static) {
  r.pelvis.position.set(0, p[P.pelvisH] * st.height, 0)
  r.pelvis.rotation.set(0, p[P.twist] * -0.5, 0)
  r.spine.rotation.set(p[P.lean], p[P.twist], 0)
  r.head.rotation.set(-p[P.lean] * 0.65, -p[P.twist] * 0.6, 0)
  for (let s = 0; s < 2; s++) {
    const L = s === 0
    r.shoulder[s].rotation.set(-(L ? p[P.armLx] : p[P.armRx]), 0, L ? p[P.armLz] : p[P.armRz], 'ZXY')
    r.elbow[s].rotation.set(L ? p[P.elbowL] : p[P.elbowR], 0, 0)
    r.hip[s].rotation.set(-(L ? p[P.thighL] : p[P.thighR]), 0, 0)
    r.knee[s].rotation.set(L ? p[P.kneeL] : p[P.kneeR], 0, 0)
    r.ankle[s].rotation.set((L ? p[P.footL] : p[P.footR]) - (L ? p[P.kneeL] - p[P.thighL] : p[P.kneeR] - p[P.thighR]) * 0.25, 0, 0)
  }
}

// ------------------------------------------------------------------ component

type PartKey = 'torso' | 'hips' | 'thigh' | 'shin' | 'shoe' | 'upperArm' | 'forearm' | 'hand' | 'neck' | 'helmet' | 'face' | 'mask' | 'stripe' | 'numFront' | 'numBack'

export function Athletes({ colors, homeTeam, selected, hidden, onPick, fontReady }: {
  fontReady: boolean
  colors: TeamColors
  homeTeam: 'O' | 'D'
  selected: number
  hidden: number
  onPick?: (i: number) => void
}) {
  const { sim, pb, rig, overrides } = useScene()
  const n = sim.players.length
  const geoms = useMemo(buildGeometries, [])
  const atlas = useMemo(() => numberAtlas(), [fontReady]) // eslint-disable-line react-hooks/exhaustive-deps

  const statics: Static[] = useMemo(() => {
    const passes = sim.events.filter((e) => e.kind === 'pass')
    return sim.players.map((pl, i) => {
      const kit = pl.team === homeTeam ? colors.home : colors.away
      const sk = SKINS[Math.floor(hash01(pl.key + 'skin') * SKINS.length)]
      const pos = pl.pos.toUpperCase()
      const big = LINE.includes(pos)
      const throwEv = passes.find((e) => e.a === i)
      const toMe = passes.find((e) => e.b === i)
      const land = toMe ? sim.events.find((e) => (e.kind === 'catch' || e.kind === 'incomplete') && e.t >= toMe.t) : undefined
      return {
        kit,
        skin: new THREE.Color(sk[0], sk[1], sk[2]),
        three: DOWN_LINEMEN.includes(pos),
        qb: pos === 'QB',
        bulk: big ? 1.14 : ['MLB', 'LB', 'ILB', 'OLB', 'WLB', 'SLB', 'FB'].includes(pos) ? 1.06 : 0.97,
        height: big ? 1.02 : 1.0,
        number: sim.players[i].number,
        throwT: throwEv ? throwEv.t : Infinity,
        catchWin: toMe && land ? [toMe.t, land.t] : null,
      }
    })
  }, [sim, colors, homeTeam])

  const meshes = useMemo(() => {
    const std = (o: THREE.MeshStandardMaterialParameters) => new THREE.MeshStandardMaterial({ color: '#ffffff', ...o })
    const cloth = std({ roughness: 0.78, metalness: 0 })
    const skinM = std({ roughness: 0.6 })
    const shell = std({ roughness: 0.22, metalness: 0.15, envMapIntensity: 1.2 })
    const maskM = std({ roughness: 0.35, metalness: 0.5 })
    const shoeM = std({ roughness: 0.5, color: new THREE.Color(0.03, 0.03, 0.035) })
    const numM = std({ map: atlas, alphaTest: 0.45, roughness: 0.75, polygonOffset: true, polygonOffsetFactor: -2 })
    numM.onBeforeCompile = (sh) => {
      sh.vertexShader = 'attribute vec2 aCell;\n' + sh.vertexShader.replace('#include <uv_vertex>', '#include <uv_vertex>\n#ifdef USE_MAP\n vMapUv = uv * 0.1 + aCell;\n#endif')
    }
    const spec: [PartKey, THREE.Material, number][] = [
      ['torso', cloth, 1], ['hips', cloth, 1], ['thigh', cloth, 2], ['shin', cloth, 2], ['shoe', shoeM, 2],
      ['upperArm', cloth, 2], ['forearm', skinM, 2], ['hand', cloth, 2], ['neck', skinM, 1], ['helmet', shell, 1],
      ['face', skinM, 1], ['mask', maskM, 1], ['stripe', shell, 1], ['numFront', numM, 1], ['numBack', numM, 1],
    ]
    const out = {} as Record<PartKey, THREE.InstancedMesh>
    for (const [key, mat, per] of spec) {
      const g = geoms[key].clone()
      if (key === 'numFront' || key === 'numBack') {
        const cells = new Float32Array(n * 2)
        statics.forEach((s, i) => {
          const num = Math.max(0, Math.min(99, s.number))
          cells[i * 2] = (num % 10) * 0.1
          cells[i * 2 + 1] = 1 - (Math.floor(num / 10) + 1) * 0.1
        })
        g.setAttribute('aCell', new THREE.InstancedBufferAttribute(cells, 2))
      }
      const im = new THREE.InstancedMesh(g, mat, n * per)
      im.castShadow = key !== 'numFront' && key !== 'numBack' && key !== 'face' && key !== 'mask'
      im.receiveShadow = true
      im.frustumCulled = false
      im.instanceMatrix.setUsage(THREE.DynamicDrawUsage)
      out[key] = im
    }
    // colours
    const set = (k: PartKey, i: number, c: THREE.Color) => out[k].setColorAt(i, c)
    const glove = new THREE.Color(0.06, 0.06, 0.07)
    statics.forEach((s, i) => {
      const kit = s.kit
      set('torso', i, kit.jersey); set('hips', i, kit.pants); set('neck', i, s.skin); set('helmet', i, kit.helmet)
      set('face', i, s.skin.clone().multiplyScalar(0.7)); set('mask', i, kit.facemask); set('stripe', i, kit.stripe)
      set('numFront', i, kit.numbers); set('numBack', i, kit.numbers)
      for (let sd = 0; sd < 2; sd++) {
        const j = i * 2 + sd
        set('thigh', j, kit.pants); set('shin', j, kit.socks); set('shoe', j, glove)
        set('upperArm', j, kit.jersey); set('forearm', j, s.skin); set('hand', j, s.qb ? s.skin : glove)
      }
    })
    Object.values(out).forEach((im) => { if (im.instanceColor) im.instanceColor.needsUpdate = true })
    return out
  }, [geoms, atlas, statics, n])

  useEffect(() => () => {
    Object.values(meshes).forEach((m) => { m.geometry.dispose(); m.dispose() })
  }, [meshes])

  const rigs = useMemo(() => Array.from({ length: n }, makeRig), [n])
  const poses = useMemo(() => Array.from({ length: n }, () => new Float32Array(NP)), [n])
  const target = useMemo(() => new Float32Array(NP), [])
  const sample = useMemo<PlayerSample>(() => ({ x: 0, y: 0, heading: 0, speed: 0, phase: 0, flags: 0 }), [])
  const lastT = useRef<number | null>(null)
  const tmp = useMemo(() => ({ m: new THREE.Matrix4(), zero: new THREE.Matrix4().makeScale(0, 0, 0), v: new THREE.Vector3(), q: new THREE.Quaternion(), s: new THREE.Vector3() }), [])
  const pickMesh = useRef<THREE.InstancedMesh>(null)

  useFrame((_, delta) => {
    const t = pb.t
    const jumped = pb.jumped || lastT.current === null || Math.abs(t - (lastT.current ?? t)) > 0.25
    const dt = Math.max(0, Math.abs(t - (lastT.current ?? t)))
    lastT.current = t
    // pose smoothing is in sim time, so it scales with playback speed and freezes when paused
    const alpha = jumped ? 1 : 1 - Math.exp(-dt * 22)
    void delta
    const ballHolder = sampleHolder(sim, t)
    for (let i = 0; i < n; i++) {
      samplePlayer(sim, i, t, sample)
      const st = statics[i]
      const carrier = (sample.flags & FLAG.carrier) !== 0
      const holdFront = carrier && st.qb && t < st.throwT && sim.events.some((e) => e.kind === 'pass' && e.a === i)
      computePose(target, sample, st, t, { carrier: carrier && !holdFront, holdFront })
      const pose = poses[i]
      for (let k = 0; k < NP; k++) pose[k] += (target[k] - pose[k]) * alpha
      const r = rigs[i]
      const ov = overrides.get(i)
      if (ov) {
        r.root.position.copy(ov.p)
        r.root.quaternion.copy(ov.q)
      } else {
        r.root.position.set(sample.x, 0, -sample.y)
        r.root.rotation.set(0, headingToRotY(sample.heading), 0)
      }
      r.root.scale.setScalar(M2Y)
      applyPose(r, pose, st)
      r.chest.scale.set(st.bulk, 1, st.bulk)
      r.pelvis.scale.set(st.bulk * 0.98, 1, st.bulk)
      r.root.updateMatrixWorld(true)

      const hide = i === hidden
      const put = (k: PartKey, idx: number, o: THREE.Object3D) => meshes[k].setMatrixAt(idx, hide ? tmp.zero : o.matrixWorld)
      put('torso', i, r.chest); put('numFront', i, r.chest); put('numBack', i, r.chest)
      put('hips', i, r.pelvis); put('neck', i, r.chest.children[0]); put('helmet', i, r.head); put('face', i, r.head); put('mask', i, r.head); put('stripe', i, r.head)
      for (let sd = 0; sd < 2; sd++) {
        const j = i * 2 + sd
        put('thigh', j, r.hip[sd]); put('shin', j, r.knee[sd]); put('shoe', j, r.ankle[sd])
        put('upperArm', j, r.shoulder[sd]); put('forearm', j, r.elbow[sd]); put('hand', j, r.hand[sd])
      }
      // outputs for camera / ball
      const o = rig[i]
      r.head.getWorldPosition(o.head)
      r.chest.getWorldPosition(o.chest)
      r.root.getWorldPosition(o.root)
      o.forward.set(0, 0, 1).applyQuaternion(r.head.getWorldQuaternion(tmp.q)).normalize()
      if (ballHolder === i) {
        const throwing = st.throwT < Infinity && t > st.throwT - 0.42 && t < st.throwT
        const anchor = throwing && t > st.throwT - 0.3 ? r.hand[1] : holdFront ? r.front : r.tuck
        o.ball.copy(anchor.matrixWorld)
      }
      if (pickMesh.current) {
        tmp.m.compose(tmp.v.set(sample.x, 1.0, -sample.y), tmp.q.identity(), tmp.s.set(1, 1, 1))
        pickMesh.current.setMatrixAt(i, tmp.m)
      }
    }
    Object.values(meshes).forEach((m) => { m.instanceMatrix.needsUpdate = true })
    if (pickMesh.current) pickMesh.current.instanceMatrix.needsUpdate = true
  }, -4)

  const pickGeom = useMemo(() => new THREE.CylinderGeometry(0.75, 0.75, 2.2, 10), [])
  return (
    <group>
      {Object.entries(meshes).map(([k, m]) => <primitive key={k} object={m} />)}
      <instancedMesh
        ref={pickMesh}
        args={[pickGeom, undefined, n]}
        frustumCulled={false}
        onPointerDown={(e: ThreeEvent<PointerEvent>) => {
          if (e.instanceId === undefined || !onPick) return
          e.stopPropagation()
          onPick(e.instanceId)
        }}
      >
        <meshBasicMaterial transparent opacity={0} depthWrite={false} colorWrite={false} />
      </instancedMesh>
      <SelectionRing index={selected} />
    </group>
  )
}

function sampleHolder(sim: SimResult, t: number) {
  const fi = Math.round(Math.max(0, Math.min(sim.frameCount - 1, (t - sim.tStart) / sim.dt)))
  return sim.ball[fi * 5 + 3]
}

function SelectionRing({ index }: { index: number }) {
  const { rig } = useScene()
  const ref = useRef<THREE.Mesh>(null)
  useFrame(() => {
    const m = ref.current
    if (!m) return
    m.visible = index >= 0
    if (index < 0) return
    const r = rig[index].root
    m.position.set(r.x, 0.03, r.z)
  }, -3)
  return (
    <mesh ref={ref} rotation={[-Math.PI / 2, 0, 0]} renderOrder={2}>
      <ringGeometry args={[0.85, 1.1, 40]} />
      <meshBasicMaterial color="#ffe14a" transparent opacity={0.9} depthWrite={false} toneMapped={false} />
    </mesh>
  )
}
