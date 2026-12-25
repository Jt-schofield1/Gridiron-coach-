/**
 * Rigged, skinned football players with skeletal animation.
 *
 * Body: the Quaternius Universal Animation Library mannequin (CC0, see ASSETS.md), one shared
 * geometry for all 22 players. A per-player material recolours it by region (jersey, pants, socks,
 * cleats, gloves, skin, stripes) and inflates it per position (linemen are bigger) in the vertex
 * shader, before GPU skinning.
 *
 * Motion: one AnimationMixer per player blends the UAL run cycles (walk / jog / sprint, push) with
 * football clips authored in code (stances, backpedal, shuffle, kick slide, tackle, laid out).
 * Clip times come from baked animation tracks (./rig/animTrack.ts): every gait phase advances by
 * distance / stride, so planted feet don't skate, and scrubbing gives the exact same pose.
 * Arm overlays (carry, catch, throw, handoff pocket, block hands), lean into acceleration and roll
 * into cuts are layered on top procedurally.
 *
 * Gear (helmet, facemask, stripe, shoulder pads, sleeve caps, numbers) is instanced: seven draw
 * calls for all 22 players, each instance riding its bone like skinning does.
 */
import { useGLTF } from '@react-three/drei'
import { useFrame, type ThreeEvent } from '@react-three/fiber'
import { useEffect, useMemo, useRef } from 'react'
import * as THREE from 'three'
import FINGERS from './assets/fingers.json'
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js'
import { clone as cloneSkinned } from 'three/examples/jsm/utils/SkeletonUtils.js'
import athleteUrl from './assets/athlete.glb?url'
import { FLAG, hash01, sampleBall, samplePlayer, type PlayerSample } from './sim'
import { headingToRotY, useScene } from './context'
import type { Kit, TeamColors } from './kit'
import { ARMS, buildAuthoredClips } from './rig/clips'
import { BONES, BONE_KEYS, mirrorPose, poseToLocal, readRest, type BoneKey, type Pose, type RestInfo } from './rig/pose'
import { CH, NCH, STANCE_IDS, bakeAnimTracks, readTrack } from './rig/animTrack'
import { bodyBulk, bodyScale } from './rig/gait'
import { rotateWorld, twoBoneIK } from './rig/ik'
import { blockWeight, findBlocks, findExchanges, newPlan, planAt, smooth, type Anchor, type BallPlan, type Grip } from './rig/hands'
import { REGION, bodyRegions, buildGear } from './rig/gear'

const M2Y = 1 / 0.9144 // the rig is modelled in metres, the world is in yards
const DEG = Math.PI / 180

// ------------------------------------------------------------------ shared assets

interface Shared {
  template: THREE.Object3D
  info: RestInfo
  body: THREE.BufferGeometry
  clips: Record<string, THREE.AnimationClip>
  boneNames: string[]
  boneInverses: THREE.Matrix4[]
  /** overlay poses as bone-local quaternions */
  over: Record<string, Partial<Record<BoneKey, THREE.Quaternion>>>
  throwKeys: { u: number; q: Partial<Record<BoneKey, THREE.Quaternion>> }[]
}

/** Bones each overlay is allowed to override. */
const ARM_BONES: Record<'L' | 'R', BoneKey[]> = { L: ['armL', 'foreL', 'handL'], R: ['armR', 'foreR', 'handR'] }
const THROW_BONES: BoneKey[] = ['clavL', 'armL', 'foreL', 'handL', 'clavR', 'armR', 'foreR', 'handR', 'spine1', 'spine2', 'spine3', 'neck', 'head']

function pick(q: Record<BoneKey, THREE.Quaternion>, keys: BoneKey[]) {
  const o: Partial<Record<BoneKey, THREE.Quaternion>> = {}
  for (const k of keys) o[k] = q[k]
  return o
}

/** Sample a clip's bone-local rotations for some bones at n evenly spaced times. */
function sampleUpper(template: THREE.Object3D, clip: THREE.AnimationClip, keys: BoneKey[], info: RestInfo, n: number) {
  const mixer = new THREE.AnimationMixer(template)
  const act = mixer.clipAction(clip)
  act.play()
  const out: { u: number; q: Partial<Record<BoneKey, THREE.Quaternion>> }[] = []
  for (let k = 0; k <= n; k++) {
    act.time = (clip.duration * k) / n
    mixer.update(0)
    const q: Partial<Record<BoneKey, THREE.Quaternion>> = {}
    for (const b of keys) q[b] = info.bones[b].quaternion.clone()
    out.push({ u: k / n, q })
  }
  mixer.stopAllAction()
  mixer.uncacheRoot(template)
  for (const b of BONE_KEYS) info.bones[b].quaternion.copy(info.restLocal[b])
  info.bones.hips.position.copy(info.hipsRest)
  return out
}

function prepare(gltf: { scene: THREE.Object3D; animations: THREE.AnimationClip[] }): Shared {
  const template = gltf.scene
  const info = readRest(template)
  const skinned: THREE.SkinnedMesh[] = []
  template.traverse((o) => { if ((o as THREE.SkinnedMesh).isSkinnedMesh) skinned.push(o as THREE.SkinnedMesh) })
  const sk = skinned[0].skeleton
  const geos = skinned.map((m) => {
    const g = m.geometry.clone()
    for (const k of Object.keys(g.attributes)) if (!['position', 'normal', 'skinIndex', 'skinWeight'].includes(k)) g.deleteAttribute(k)
    // quantized attributes -> plain floats so the two primitives merge
    for (const k of ['position', 'normal', 'skinWeight'] as const) {
      const a = g.getAttribute(k) as THREE.BufferAttribute
      if (!(a.array instanceof Float32Array) || a.normalized) {
        const f = new Float32Array(a.count * a.itemSize)
        for (let i = 0; i < a.count; i++) for (let c = 0; c < a.itemSize; c++) f[i * a.itemSize + c] = a.getComponent(i, c)
        g.setAttribute(k, new THREE.BufferAttribute(f, a.itemSize))
      }
    }
    // unused influence slots carry joint 255 in the asset: point them at joint 0 (their weight is 0)
    const si = g.getAttribute('skinIndex') as THREE.BufferAttribute
    const sw = g.getAttribute('skinWeight') as THREE.BufferAttribute
    const idx = new Uint16Array(si.count * 4)
    for (let i = 0; i < si.count; i++) for (let c = 0; c < 4; c++) {
      const j = si.getComponent(i, c)
      idx[i * 4 + c] = sw.getComponent(i, c) > 0 && j < sk.bones.length ? j : 0
    }
    g.setAttribute('skinIndex', new THREE.Uint16BufferAttribute(idx, 4))
    return g
  })
  const body = bodyRegions(mergeGeometries(geos)!, sk.bones.map((b) => b.name))
  body.computeBoundingSphere()
  const clips: Record<string, THREE.AnimationClip> = {}
  for (const c of gltf.animations) clips[c.name] = c
  Object.assign(clips, buildAuthoredClips(info, template))
  const loc = (p: Pose) => poseToLocal(info, p).q
  const over: Shared['over'] = {
    carryR: pick(loc(ARMS.carryR), ARM_BONES.R),
    pocket: pick(loc(ARMS.pocket), [...ARM_BONES.L, ...ARM_BONES.R]),
    pocketM: pick(loc(mirrorPose(ARMS.pocket)), [...ARM_BONES.L, ...ARM_BONES.R]),
    chest: pick(loc(ARMS.chest), [...ARM_BONES.L, ...ARM_BONES.R]),
    catchHigh: pick(loc(ARMS.catchHigh), [...ARM_BONES.L, ...ARM_BONES.R]),
    catchLow: pick(loc(ARMS.catchLow), [...ARM_BONES.L, ...ARM_BONES.R]),
    punch: pick(loc(ARMS.punch), [...ARM_BONES.L, ...ARM_BONES.R]),
    loaded: pick(loc(ARMS.loaded), [...ARM_BONES.L, ...ARM_BONES.R]),
  }
  // mocap throw (CMU 33_01), sampled into upper-body keys so it layers over any leg motion
  const throwKeys = sampleUpper(template, clips.mc_throw, THROW_BONES, info, 45)
  // the same capture can't play at two times at once: copies for the block chop and the ready stance
  clips.mc_drive = clips.mc_jog.clone(); clips.mc_drive.name = 'mc_drive'
  clips.mc_ready = clips.mc_shuffleR.clone(); clips.mc_ready.name = 'mc_ready'
  return { template, info, body, clips, boneNames: sk.bones.map((b) => b.name), boneInverses: sk.boneInverses, over, throwKeys }
}

// ------------------------------------------------------------------ materials

const SKINS = [[0.36, 0.2, 0.12], [0.55, 0.34, 0.22], [0.78, 0.55, 0.4], [0.25, 0.14, 0.09], [0.66, 0.45, 0.32], [0.86, 0.66, 0.52]]

function bodyMaterial(colors: THREE.Color[], bulk: number) {
  const m = new THREE.MeshStandardMaterial({ roughness: 0.72, metalness: 0 })
  const uColors = { value: colors }
  const uRough = { value: [0.6, 0.78, 0.5, 0.85, 0.42, 0.7, 0.5, 0.6] }
  const uBulk = { value: bulk }
  m.userData.uColors = uColors
  m.userData.uBulk = uBulk
  m.onBeforeCompile = (sh) => {
    sh.uniforms.uColors = uColors
    sh.uniforms.uRough = uRough
    sh.uniforms.uBulk = uBulk
    // regions are decided per fragment from the bind-pose (pre-skinning) position and normal,
    // so kit edges (sleeves, belt line, socks, stripes) are crisp instead of following triangles
    sh.vertexShader = 'attribute vec2 aInflate;\nattribute vec3 aSmoothN;\nuniform float uBulk;\nvarying vec3 vBind;\nvarying vec3 vBindN;\n' + sh.vertexShader
      .replace('#include <begin_vertex>', '#include <begin_vertex>\nvBind = position;\nvBindN = objectNormal;\ntransformed += aSmoothN * (aInflate.x + aInflate.y * uBulk);')
    sh.fragmentShader = `uniform vec3 uColors[8];
uniform float uRough[8];
varying vec3 vBind;
varying vec3 vBindN;
int kitRegion(vec3 p, vec3 n) {
  float ax = abs(p.x);
  if (ax > 0.21 && p.y > 0.36) {
    if (ax > 0.745) return ${REGION.gloves};
    if (ax > 0.352) return ${REGION.skin};
    if (ax > 0.33) return ${REGION.trim};
    return ${REGION.jersey};
  }
  if (p.y > 0.6 && ax < 0.1) return ${REGION.skin};
  if (p.y > 0.095) return ${REGION.jersey};
  if (p.y > -0.47) return (ax > 0.06 && sign(n.x) == sign(p.x) && abs(n.x) > 0.95 && p.y < 0.06) ? ${REGION.pantStripe} : ${REGION.pants};
  if (p.y > -0.505) return ${REGION.trim};
  if (p.y > -0.815) return ${REGION.socks};
  return ${REGION.cleats};
}
` + sh.fragmentShader
      .replace('vec4 diffuseColor = vec4( diffuse, opacity );', 'int kitR = kitRegion(vBind, normalize(vBindN));\nvec4 diffuseColor = vec4( uColors[kitR], opacity );')
      .replace('float roughnessFactor = roughness;', 'float roughnessFactor = uRough[kitR];')
  }
  m.customProgramCacheKey = () => 'athlete-body-v2'
  return m
}

function numberAtlas() {
  const c = document.createElement('canvas')
  c.width = c.height = 1024
  const ctx = c.getContext('2d')!
  ctx.fillStyle = '#fff'
  ctx.textAlign = 'center'
  ctx.textBaseline = 'middle'
  ctx.font = '400 84px Graduate, "Archivo Variable", serif'
  for (let n = 0; n < 100; n++) {
    const col = n % 10, row = Math.floor(n / 10)
    ctx.fillText(String(n), col * 102.4 + 51.2, row * 102.4 + 56, 98)
  }
  const t = new THREE.CanvasTexture(c)
  t.colorSpace = THREE.SRGBColorSpace
  t.anisotropy = 4
  return t
}

// ------------------------------------------------------------------ per-player runtime

interface Player {
  root: THREE.Object3D
  mesh: THREE.SkinnedMesh
  mixer: THREE.AnimationMixer
  actions: Record<string, THREE.AnimationAction>
  bones: Record<BoneKey, THREE.Bone>
  boneIdx: Record<BoneKey, number>
  kit: Kit
  scale: number
  qb: boolean
  /**
   * three's PropertyMixer only writes a bone when its blended value changed since the last frame,
   * so procedural layers (pitch, IK, overlays) would pile up frame after frame on a paused or
   * slow-changing pose (that was the old "folding" bug). `pure` keeps the mixer's own output,
   * `left` what we left on the bone, so each frame starts from the clean mixed pose.
   */
  pure: THREE.Quaternion[]
  left: THREE.Quaternion[]
  pureHips: THREE.Vector3
  leftHips: THREE.Vector3
  /** finger bones per hand (0 left, 1 right) with their key poses (see fingerPoses) */
  fingers: FingerBone[][]
  /** foot locks (world, yards) for planted feet; w = lock weight */
  locks: { on: boolean; p: THREE.Vector3; w: number }[]
}

/**
 * Finger key poses (gloved hands): open, spread (reaching to catch), hold (wrapped round the ball), release
 * (just after a toss) from Handcraft by Kevin Ngo (MIT, github.com/kevintngo/handcraft), retargeted onto the
 * athlete rig by scripts/fingers/bake.mjs; fist is the old curled glove (blocking, stance).
 */
interface FingerBone { bone: THREE.Bone; open: THREE.Quaternion; spread: THREE.Quaternion; hold: THREE.Quaternion; release: THREE.Quaternion; fist: THREE.Quaternion }
type FingerPoses = Record<'open' | 'spread' | 'hold' | 'release', Record<string, number[]>>
const FPOSE = (FINGERS as { poses: FingerPoses }).poses

/** clip per locomotion channel (mc_* = motion capture, see ASSETS.md) */
const LOOP_CLIPS = { idle: 'Idle_Loop', walk: 'Walk_Loop', jog: 'mc_jog', run: 'mc_run', sprint: 'mc_sprint', back: 'mc_backpedal', shufL: 'mc_shuffleL', shufR: 'mc_shuffleR', ready: 'mc_ready', drive: 'mc_drive', wrap: 'wrap', laid: 'laid' } as const

function makePlayer(sh: Shared, kit: Kit, colors: THREE.Color[], bulk: number, scale: number, qb: boolean): Player {
  const root = cloneSkinned(sh.template)
  const meshes: THREE.SkinnedMesh[] = []
  root.traverse((o) => { if ((o as THREE.SkinnedMesh).isSkinnedMesh) meshes.push(o as THREE.SkinnedMesh) })
  const mesh = meshes[0]
  mesh.geometry = sh.body
  mesh.material = bodyMaterial(colors, bulk)
  mesh.castShadow = true
  mesh.receiveShadow = true
  mesh.frustumCulled = false
  for (const m of meshes.slice(1)) m.removeFromParent()
  const mixer = new THREE.AnimationMixer(root)
  const actions: Record<string, THREE.AnimationAction> = {}
  for (const [name, clip] of Object.entries(sh.clips)) {
    const a = mixer.clipAction(clip)
    a.play()
    a.enabled = false
    a.setEffectiveWeight(0)
    actions[name] = a
  }
  const bones = {} as Record<BoneKey, THREE.Bone>
  const boneIdx = {} as Record<BoneKey, number>
  for (const k of BONE_KEYS) {
    boneIdx[k] = mesh.skeleton.bones.findIndex((b) => b.name === BONES[k])
    bones[k] = mesh.skeleton.bones[boneIdx[k]]
  }
  // fingers: no clip animates them; each frame blends the key poses (fist = the old curled glove)
  const fingers: FingerBone[][] = [[], []]
  for (const b of mesh.skeleton.bones) {
    const open = FPOSE.open[b.name]
    if (!open) continue
    const fist = b.quaternion.clone()
    if (/f_(index|middle|ring|pinky)0[123]/.test(b.name)) fist.multiply(new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(1, 0, 0), 0.75))
    if (/thumb0[23]/.test(b.name)) fist.multiply(new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(1, 0, 0), 0.35))
    const q = (a: number[]) => new THREE.Quaternion(a[0], a[1], a[2], a[3])
    // Handcraft's catch frame closes on a small orb; a football reach keeps the glove wider, so stop part way
    fingers[b.name.endsWith('R') ? 1 : 0].push({ bone: b, open: q(open), spread: q(open).slerp(q(FPOSE.spread[b.name]), 0.45), hold: q(FPOSE.hold[b.name]), release: q(FPOSE.release[b.name]), fist })
  }
  return { root, mesh, fingers, mixer, actions, bones, boneIdx, kit, scale, qb, locks: [0, 1].map(() => ({ on: false, p: new THREE.Vector3(), w: 0 })),
    pure: BONE_KEYS.map(() => new THREE.Quaternion()), left: BONE_KEYS.map(() => new THREE.Quaternion(NaN, 0, 0, 1)), pureHips: new THREE.Vector3(), leftHips: new THREE.Vector3(NaN, 0, 0) }
}

// ------------------------------------------------------------------ clean mixed pose

function syncMixed(P: Player) {
  for (let k = 0; k < BONE_KEYS.length; k++) {
    const b = P.bones[BONE_KEYS[k]].quaternion
    if (b.equals(P.left[k])) b.copy(P.pure[k]) // the mixer didn't write: restore its output
    else P.pure[k].copy(b) // fresh mixer output
  }
  const h = P.bones.hips.position
  if (h.equals(P.leftHips)) h.copy(P.pureHips)
  else P.pureHips.copy(h)
}

function recordLeft(P: Player) {
  for (let k = 0; k < BONE_KEYS.length; k++) P.left[k].copy(P.bones[BONE_KEYS[k]].quaternion)
  P.leftHips.copy(P.bones.hips.position)
}

// ------------------------------------------------------------------ feet

const FOOT = {
  a: new THREE.Vector3(), toe: new THREE.Vector3(), hip: new THREE.Vector3(), knee: new THREE.Vector3(), pole: new THREE.Vector3(),
  fwd: new THREE.Vector3(), tgt: new THREE.Vector3(), d: new THREE.Vector3(), q: new THREE.Quaternion(),
}
const LEGS = [['thighL', 'shinL', 'footL', 'toeL'], ['thighR', 'shinR', 'footR', 'toeR']] as const

/**
 * Feet on the turf: crouch lowers the hips (the knees bend because the feet stay down), stride
 * warp lengthens steps past the captured speed, and a planted foot is locked where it landed
 * until the clip lifts it, so cleats don't skate during speed changes, turns and blends.
 */
function plantFeet(P: Player, ch: Float32Array, s: PlayerSample, jumped: boolean, hidden: boolean) {
  if (hidden) return
  const B = P.bones
  const S = P.scale // world units (yards) per rig metre
  // crouch: drop the hips along world up
  const crouch = ch[CH.crouch]
  if (crouch > 0.003) {
    B.hips.getWorldPosition(FOOT.a)
    FOOT.a.y -= crouch * S
    B.hips.position.copy(B.hips.parent!.worldToLocal(FOOT.a))
    B.hips.updateMatrixWorld(true)
  }
  const warp = ch[CH.warp]
  const engagedOrStance = ch[CH.stance] > 0.5 || ch[CH.wrap] + ch[CH.laid] > 0.3
  B.hips.getWorldPosition(FOOT.hip)
  FOOT.fwd.set(0, 0, 1).applyQuaternion(P.root.quaternion)
  for (let k = 0; k < 2; k++) {
    const [th, sh, ft, to] = LEGS[k]
    const L = P.locks[k]
    if (jumped || engagedOrStance) { L.on = false; L.w = 0 }
    B[ft].getWorldPosition(FOOT.a)
    B[to].getWorldPosition(FOOT.toe)
    // animated target: stride-warped about the hips' ground point, never below the turf
    FOOT.tgt.copy(FOOT.a)
    if (warp > 1.01) {
      FOOT.d.subVectors(FOOT.a, FOOT.hip); FOOT.d.y = 0
      FOOT.tgt.x = FOOT.hip.x + FOOT.d.x * warp
      FOOT.tgt.z = FOOT.hip.z + FOOT.d.z * warp
    }
    const ankleH = 0.085 * S
    if (FOOT.tgt.y < ankleH) FOOT.tgt.y = ankleH
    // planted when the toe or heel is on the turf in the animated pose
    const planted = !engagedOrStance && Math.min(FOOT.toe.y, FOOT.a.y - 0.07 * S) < 0.035 * S && s.speed > 0.3
    if (planted && !L.on) { L.on = true; L.p.copy(FOOT.tgt) }
    if (!planted) L.on = false
    // lock blends in fast and out over ~6 frames; long reaches release it
    L.w = L.on ? Math.min(1, L.w + 0.5) : Math.max(0, L.w - 0.18)
    if (L.on && Math.hypot(L.p.x - FOOT.tgt.x, L.p.z - FOOT.tgt.z) > 0.45 * S) { L.on = false }
    if (L.w > 0) { FOOT.tgt.x += (L.p.x - FOOT.tgt.x) * L.w; FOOT.tgt.z += (L.p.z - FOOT.tgt.z) * L.w }
    if (FOOT.tgt.distanceToSquared(FOOT.a) < 1e-6) continue
    // knee points ahead of the foot
    B[sh].getWorldPosition(FOOT.knee)
    FOOT.pole.copy(FOOT.knee).addScaledVector(FOOT.fwd, 0.5 * S)
    twoBoneIK(B[th], B[sh], B[ft], FOOT.tgt, FOOT.pole)
  }
}

// ------------------------------------------------------------------ component

type GearKey = 'helmet' | 'mask' | 'stripe' | 'pads' | 'capL' | 'capR' | 'nums'

export function Athletes({ colors, homeTeam, selected, hidden, onPick, fontReady }: {
  fontReady: boolean
  colors: TeamColors
  homeTeam: 'O' | 'D'
  selected: number
  hidden: number
  onPick?: (i: number) => void
}) {
  const { sim, pb, rig, overrides, ballPose } = useScene()
  const gltf = useGLTF(athleteUrl)
  const shared = useMemo(() => prepare(gltf), [gltf])
  const n = sim.players.length
  const tracks = useMemo(() => bakeAnimTracks(sim), [sim])
  const exchanges = useMemo(() => findExchanges(sim), [sim])
  const blocks = useMemo(() => findBlocks(sim), [sim])
  const plan = useMemo(() => newPlan(), [])
  const snapCenter = exchanges.find((x) => x.kind === 'snap')?.a ?? -1
  const chestW = useMemo(() => new Float32Array(n), [n])
  const pocketSide = useMemo(() => new Float32Array(n), [n])
  const gear = useMemo(buildGear, [])
  const atlas = useMemo(() => numberAtlas(), [fontReady]) // eslint-disable-line react-hooks/exhaustive-deps

  const players = useMemo(() => sim.players.map((pl, i) => {
    const kit = pl.team === homeTeam ? colors.home : colors.away
    const sk = SKINS[Math.floor(hash01(pl.key + 'skin') * SKINS.length)]
    const skin = new THREE.Color(sk[0], sk[1], sk[2])
    const qb = pl.pos.toUpperCase() === 'QB'
    const glove = qb ? skin : new THREE.Color(0.05, 0.05, 0.06)
    const reg: THREE.Color[] = []
    reg[REGION.skin] = skin
    reg[REGION.jersey] = kit.jersey.clone()
    reg[REGION.pants] = kit.pants.clone()
    reg[REGION.socks] = kit.socks.clone()
    reg[REGION.cleats] = new THREE.Color(0.03, 0.03, 0.035)
    reg[REGION.gloves] = glove
    reg[REGION.pantStripe] = kit.stripe.clone()
    reg[REGION.trim] = kit.stripe.clone()
    void i
    return makePlayer(shared, kit, reg, bodyBulk(pl.pos), bodyScale(pl.pos, pl.key) * M2Y, qb)
  }), [sim, shared, colors, homeTeam])

  useEffect(() => () => {
    for (const p of players) { p.mixer.stopAllAction(); (p.mesh.material as THREE.Material).dispose() }
  }, [players])

  const meshes = useMemo(() => {
    const std = (o: THREE.MeshStandardMaterialParameters) => new THREE.MeshStandardMaterial({ color: '#ffffff', ...o })
    const shell = std({ roughness: 0.2, metalness: 0.2, envMapIntensity: 1.3 })
    const maskM = std({ roughness: 0.35, metalness: 0.45 })
    const cloth = std({ roughness: 0.78 })
    const numM = std({ map: atlas, alphaTest: 0.45, roughness: 0.75, polygonOffset: true, polygonOffsetFactor: -2 })
    numM.onBeforeCompile = (s) => {
      s.vertexShader = 'attribute vec2 aCell;\n' + s.vertexShader.replace('#include <uv_vertex>', '#include <uv_vertex>\n#ifdef USE_MAP\n vMapUv = uv * 0.1 + aCell;\n#endif')
    }
    const nums = mergeGeometries([gear.numFront, gear.numBack])!
    const cells = new Float32Array(n * 2)
    sim.players.forEach((p, i) => {
      const num = Math.max(0, Math.min(99, p.number))
      cells[i * 2] = (num % 10) * 0.1
      cells[i * 2 + 1] = 1 - (Math.floor(num / 10) + 1) * 0.1
    })
    nums.setAttribute('aCell', new THREE.InstancedBufferAttribute(cells, 2))
    const spec: [GearKey, THREE.BufferGeometry, THREE.Material][] = [
      ['helmet', gear.helmet, shell], ['mask', gear.mask, maskM], ['stripe', gear.stripe, shell], ['pads', gear.pads, cloth],
      ['capL', gear.capL, cloth], ['capR', gear.capR, cloth], ['nums', nums, numM],
    ]
    const out = {} as Record<GearKey, THREE.InstancedMesh>
    for (const [k, g, m] of spec) {
      const im = new THREE.InstancedMesh(g, m, n)
      im.castShadow = k === 'helmet' || k === 'pads'
      im.receiveShadow = true
      im.frustumCulled = false
      im.instanceMatrix.setUsage(THREE.DynamicDrawUsage)
      out[k] = im
    }
    players.forEach((p, i) => {
      out.helmet.setColorAt(i, p.kit.helmet); out.mask.setColorAt(i, p.kit.facemask); out.stripe.setColorAt(i, p.kit.stripe)
      out.pads.setColorAt(i, p.kit.jersey); out.capL.setColorAt(i, p.kit.jersey); out.capR.setColorAt(i, p.kit.jersey); out.nums.setColorAt(i, p.kit.numbers)
    })
    Object.values(out).forEach((im) => { if (im.instanceColor) im.instanceColor.needsUpdate = true })
    return out
  }, [gear, atlas, players, sim, n])

  useEffect(() => () => { Object.values(meshes).forEach((m) => m.dispose()) }, [meshes])

  const ch = useMemo(() => new Float32Array(NCH), [])
  const sample = useMemo<PlayerSample>(() => ({ x: 0, y: 0, heading: 0, speed: 0, phase: 0, flags: 0 }), [])
  const tmp = useMemo(() => ({
    m: new THREE.Matrix4(), m2: new THREE.Matrix4(), zero: new THREE.Matrix4().makeScale(0, 0, 0), v: new THREE.Vector3(), v2: new THREE.Vector3(),
    q: new THREE.Quaternion(), q2: new THREE.Quaternion(), s: new THREE.Vector3(1, 1, 1), e: new THREE.Euler(), ax: new THREE.Vector3(),
    eyes: new THREE.Vector3(0, 0.81, 0.1), fwd: new THREE.Vector3(0, 0, 1),
    ballTuck: new THREE.Matrix4().compose(new THREE.Vector3(-0.8, 0.53, -0.06), new THREE.Quaternion().setFromEuler(new THREE.Euler(0, -Math.PI / 2, 0.3)), new THREE.Vector3(1, 1, 1)),
    ballHand: new THREE.Matrix4().compose(new THREE.Vector3(-0.83, 0.56, -0.06), new THREE.Quaternion().setFromEuler(new THREE.Euler(0, 0, 0)), new THREE.Vector3(1, 1, 1)),
  }), [])
  const pickMesh = useRef<THREE.InstancedMesh>(null)

  // ---- hands on the ball
  const H = useMemo(() => ({
    pA: new THREE.Vector3(), pB: new THREE.Vector3(), pC: new THREE.Vector3(), qA: new THREE.Quaternion(), qB: new THREE.Quaternion(),
    fwd: new THREE.Vector3(), right: new THREE.Vector3(), up: new THREE.Vector3(0, 1, 0), v: new THREE.Vector3(), v2: new THREE.Vector3(),
    c: new THREE.Vector3(), q: new THREE.Quaternion(), contact: new THREE.Vector3(), wrist: new THREE.Vector3(), pole: new THREE.Vector3(),
    sh: new THREE.Vector3(), pd: new THREE.Vector3(), hy: new THREE.Vector3(), m: new THREE.Matrix4(), m3: new THREE.Matrix4(), s: new THREE.Vector3(),
    x: new THREE.Vector3(), y: new THREE.Vector3(), z: new THREE.Vector3(),
    b: { x: 0, y: 0, z: 0, holder: -1, spin: 0 }, b2: { x: 0, y: 0, z: 0, holder: -1, spin: 0 }, done: new Set<number>(), busy: new Set<number>(),
  }), [])

  /** A player's facing (horizontal) and right-hand side, world space. */
  const frame = (i: number) => {
    const q = players[i].root.quaternion
    H.fwd.set(0, 0, 1).applyQuaternion(q); H.fwd.y = 0; H.fwd.normalize()
    H.right.crossVectors(H.fwd, H.up).normalize() // facing +z, the right hand is at -x
  }
  /** Ball orientation from its long axis (model +z) and the laces direction (model +y). */
  const orient = (axis: THREE.Vector3, laces: THREE.Vector3, out: THREE.Quaternion) => {
    H.z.copy(axis).normalize()
    H.y.copy(laces).addScaledVector(H.z, -laces.dot(H.z)).normalize()
    H.x.crossVectors(H.y, H.z)
    return out.setFromRotationMatrix(H.m3.makeBasis(H.x, H.y, H.z))
  }
  /** Resolve a body anchor to a world position / ball orientation at time t. */
  const anchor = (a: Anchor, t: number, p: THREE.Vector3, q: THREE.Quaternion) => {
    const P = players[a.p]
    const S = P.scale
    frame(a.p)
    const B = P.bones
    switch (a.k) {
      case 'spot': {
        const b = sampleBall(sim, sim.tStart, H.b) // where it was spotted
        p.set(b.x, 0.095, -b.y)
        q.identity() // laces up, nose along the field
        break
      }
      case 'flight': {
        const b = sampleBall(sim, t, H.b)
        p.set(b.x, b.z, -b.y)
        q.identity()
        break
      }
      case 'under': {
        // the QB's hands under the center's seat (at the height of the center's crotch)
        p.copy(P.root.position).addScaledVector(H.fwd, 0.42 * S).addScaledVector(H.up, 0.5 * S)
        const c = snapCenter >= 0 ? players[snapCenter] : null
        if (c) p.y = c.bones.hips.getWorldPosition(H.v).y - 0.06 * c.scale
        orient(H.fwd, H.right, q) // quarter turn: laces into the right hand's fingers
        break
      }
      case 'chest':
        B.spine3.getWorldPosition(p)
        p.addScaledVector(H.fwd, 0.25 * S).addScaledVector(H.up, -0.16 * S)
        orient(H.v.copy(H.fwd).addScaledVector(H.up, 0.7), H.right, q)
        break
      case 'belly':
        B.spine1.getWorldPosition(p)
        p.addScaledVector(H.fwd, 0.22 * S).addScaledVector(H.up, 0.02 * S)
        orient(H.right, H.up, q) // across the belt
        break
      case 'carry':
        rig[a.p].ball.decompose(p, q, H.s)
        break
      case 'toss': {
        // both arms extended low toward the back: in front of the belt, swung out to his side
        B.spine1.getWorldPosition(p)
        const o = a.o !== undefined ? players[a.o].root.position : null
        H.v.copy(H.fwd)
        if (o) { H.v.subVectors(o, P.root.position); H.v.y = 0; if (H.v.lengthSq() > 1e-6) H.v.normalize(); else H.v.copy(H.fwd) }
        // never behind his own hips: blend toward his front
        if (H.v.dot(H.fwd) < 0.2) H.v.addScaledVector(H.fwd, 0.2 - H.v.dot(H.fwd)).normalize()
        p.addScaledVector(H.v, 0.42 * S).addScaledVector(H.up, -0.08 * S)
        orient(H.v, H.up, q) // nose toward the back
        break
      }
      case 'hands':
        // catching: hands out in front of the face mask, thumbs / pinkies together
        B.spine3.getWorldPosition(p)
        p.addScaledVector(H.fwd, 0.38 * S).addScaledVector(H.up, 0.1 * S)
        orient(H.v.copy(H.fwd).addScaledVector(H.up, 0.3), H.up, q)
        break
    }
  }
  /** Drive one arm's wrist so the palm lands on `contact`, elbow toward `poleDir`. */
  const reach = (i: number, side: 'L' | 'R', contact: THREE.Vector3, poleDir: THREE.Vector3, w: number) => {
    const P = players[i]
    const B = P.bones
    const [arm, fore, hand] = side === 'L' ? [B.armL, B.foreL, B.handL] : [B.armR, B.foreR, B.handR]
    arm.getWorldPosition(H.sh)
    // wrist a palm's length back from the contact, toward the shoulder
    H.wrist.subVectors(H.sh, contact).normalize().multiplyScalar(0.075 * P.scale).add(contact)
    H.pole.copy(H.sh).addScaledVector(poleDir, 0.4 * P.scale)
    twoBoneIK(arm, fore, hand, H.wrist, H.pole, w)
    // aim the hand at the ball (bone +y runs along the fingers)
    H.hy.set(0, 1, 0).transformDirection(hand.matrixWorld)
    hand.getWorldPosition(H.v2)
    H.v.subVectors(contact, H.v2)
    if (H.v.lengthSq() > 1e-8) {
      H.q.setFromUnitVectors(H.hy, H.v.normalize())
      H.q.slerp(tmp.q.identity(), 1 - w)
      rotateWorld(hand, H.q)
    }
  }
  const applyGrip = (g: Grip, ballP: THREE.Vector3, t: number) => {
    const P = players[g.p]
    if (g.p === hidden || overrides.has(g.p)) return
    const c = H.c
    if (g.at) anchor(g.at, t, c, H.qB)
    else c.copy(ballP)
    frame(g.p)
    const R = 0.1 // ball half-thickness + glove (yards)
    const w = g.w
    const pole = H.pd
    switch (g.style) {
      case 'top':
        H.contact.copy(c).addScaledVector(H.up, R)
        pole.copy(H.right).addScaledVector(H.fwd, -0.8).normalize()
        reach(g.p, 'R', H.contact, pole, w)
        break
      case 'stack':
        H.contact.copy(c).addScaledVector(H.up, R * 0.55)
        pole.copy(H.right).addScaledVector(H.up, -0.5).normalize()
        reach(g.p, 'R', H.contact, pole, w)
        frame(g.p)
        H.contact.copy(c).addScaledVector(H.up, -R * 0.55).addScaledVector(H.fwd, -0.03)
        pole.copy(H.right).multiplyScalar(-1).addScaledVector(H.up, -0.5).normalize()
        reach(g.p, 'L', H.contact, pole, w)
        break
      case 'sides':
        // elbows down and back, close to the ribs
        H.contact.copy(c).addScaledVector(H.right, R)
        pole.copy(H.right).multiplyScalar(0.5).addScaledVector(H.up, -1).addScaledVector(H.fwd, -0.6).normalize()
        reach(g.p, 'R', H.contact, pole, w)
        frame(g.p)
        H.contact.copy(c).addScaledVector(H.right, -R)
        pole.copy(H.right).multiplyScalar(-0.5).addScaledVector(H.up, -1).addScaledVector(H.fwd, -0.6).normalize()
        reach(g.p, 'L', H.contact, pole, w)
        break
      case 'swat': {
        // the hand nearer the ball punches through it (palm at the ball, elbow out and down)
        H.v.subVectors(c, P.root.position)
        const side: 'L' | 'R' = H.v.dot(H.right) >= 0 ? 'R' : 'L'
        const sg = side === 'R' ? 1 : -1
        pole.copy(H.right).multiplyScalar(sg).addScaledVector(H.up, -0.7).normalize()
        reach(g.p, side, c, pole, w)
        break
      }
      case 'clamp': {
        // inside hand on top (the side the ball came from), outside hand under it
        const top: 'L' | 'R' = pocketSide[g.p] < 0 ? 'R' : 'L'
        const sTop = top === 'R' ? 1 : -1
        H.contact.copy(c).addScaledVector(H.up, R * 1.1)
        pole.copy(H.right).multiplyScalar(sTop).addScaledVector(H.up, 0.6).normalize()
        reach(g.p, top, H.contact, pole, w)
        frame(g.p)
        H.contact.copy(c).addScaledVector(H.up, -R * 1.1)
        pole.copy(H.right).multiplyScalar(-sTop).addScaledVector(H.up, -0.6).normalize()
        reach(g.p, top === 'R' ? 'L' : 'R', H.contact, pole, w)
        break
      }
    }
    H.done.add(g.p)
    void P
  }
  /** Blocker / defender: both hands inside on the other man's chest plate, elbows in. */
  const handsOnMan = (i: number, j: number, w: number) => {
    if (i === hidden || overrides.has(i) || overrides.has(j)) return
    const Pj = players[j]
    frame(i)
    Pj.bones.spine3.getWorldPosition(H.c)
    players[i].bones.spine3.getWorldPosition(H.v)
    H.v.sub(H.c); H.v.y = 0
    if (H.v.lengthSq() < 1e-6) return
    H.v.normalize()
    H.c.addScaledVector(H.v, 0.16 * Pj.scale).addScaledVector(H.up, -0.06 * Pj.scale) // front of his pads
    for (const side of [1, -1] as const) {
      frame(i)
      H.contact.copy(H.c).addScaledVector(H.right, side * 0.12 * Pj.scale)
      H.pd.copy(H.right).multiplyScalar(side * 0.35).addScaledVector(H.up, -0.8).addScaledVector(H.fwd, -0.4).normalize()
      reach(i, side > 0 ? 'R' : 'L', H.contact, H.pd, w)
    }
    H.done.add(i)
  }
  const handsOnBall = (pl: BallPlan, t: number) => {
    ballPose.on = pl.active
    // blocks first (a ball grip wins if a player has both)
    const busy = H.busy
    busy.clear()
    for (const b of blocks) {
      const w = blockWeight(b, t)
      if (w < 0.01) continue
      handsOnMan(b.o, b.d, w)
      if (!busy.has(b.d)) { handsOnMan(b.d, b.o, w); busy.add(b.d) }
    }
    if (pl.active) {
      const p = H.pA, q = H.qA
      if (pl.gunFlight) {
        // shotgun snap: the sim's spiral, corrected to land exactly in the QB's hands
        anchor(pl.to, t, H.pB, H.qB)
        const land = sampleBall(sim, pl.tLand, H.b2)
        const now = sampleBall(sim, t, H.b)
        p.set(now.x, now.z, -now.y).addScaledVector(H.v.set(H.pB.x - land.x, H.pB.y - land.z, H.pB.z + land.y), pl.u)
        if (pl.from.k !== 'flight') {
          // released from a body anchor (pitch): start exactly in the hands, hand over to the flight early
          anchor(pl.from, t, H.pC, H.qB)
          const st = sampleBall(sim, pl.tFrom, H.b2)
          const k = 1 - smooth(Math.min(1, (t - pl.tFrom) / Math.max(0.05, (pl.tLand - pl.tFrom) * 0.6)))
          p.addScaledVector(H.v.set(H.pC.x - st.x, H.pC.y - st.z, H.pC.z + st.y), k)
          anchor(pl.to, t, H.pB, H.qB)
        }
        // the last stretch: settle exactly into the hands (the sim's homing ball can still be closing fast)
        p.lerp(H.pB, smooth((pl.u - 0.75) / 0.25))
        const nx = sampleBall(sim, t + 0.03, H.b2)
        H.v.set(nx.x - now.x, nx.z - now.z, -(nx.y - now.y))
        if (H.v.lengthSq() > 1e-8) q.setFromUnitVectors(H.z.set(0, 0, 1), H.v.normalize()).multiply(H.q.setFromAxisAngle(H.z.set(0, 0, 1), now.spin))
        else q.copy(H.qB)
        q.slerp(H.qB, Math.max(0, (pl.u - 0.7) / 0.3))
      } else {
        anchor(pl.from, t, p, q)
        if (pl.u > 0 && (pl.to.p !== pl.from.p || pl.to.k !== pl.from.k)) {
          anchor(pl.to, t, H.pB, H.qB)
          p.lerp(H.pB, pl.u)
          q.slerp(H.qB, pl.u)
        }
        p.y += pl.lift * 4 * pl.u * (1 - pl.u)
      }
      ballPose.m.compose(p, q, H.s.set(1, 1, 1))
      H.pB.copy(p)
      for (const g of pl.grips) applyGrip(g, H.pB, t)
    } else {
      for (const g of pl.grips) applyGrip(g, H.pA, t)
    }
    // arms changed after the gear and the clean-pose bookkeeping: redo both for those players
    for (const i of H.done) {
      const P = players[i]
      recordLeft(P)
      if (!P.mesh.visible) continue
      for (const [g, k] of [['capL', 'armL'], ['capR', 'armR']] as const) {
        meshes[g].setMatrixAt(i, H.m.multiplyMatrices(P.bones[k].matrixWorld, shared.boneInverses[P.boneIdx[k]]))
      }
    }
  }

  const lastT = useRef(Number.NaN)
  useFrame(() => {
    const t0 = import.meta.env.DEV ? performance.now() : 0
    const t = pb.t
    // scrubbing / restarts: foot locks restart from the animated pose
    const jumped = pb.jumped || !(Math.abs(t - lastT.current) < 0.1)
    lastT.current = t
    const ballHolder = sampleHolder(sim, t)
    // dev only: window.__simSolo = [indices] shows just those players (close-up checks of the exchanges)
    const solo = import.meta.env.DEV ? (window as unknown as { __simSolo?: number[] }).__simSolo : undefined
    for (let i = 0; i < n; i++) {
      const P = players[i]
      samplePlayer(sim, i, t, sample)
      readTrack(tracks, sim, i, t, ch)
      chestW[i] = ch[CH.chest]
      pocketSide[i] = ch[CH.carrySide]

      // ---- root
      const ov = overrides.get(i)
      if (ov) {
        P.root.position.copy(ov.p)
        P.root.quaternion.copy(ov.q)
      } else {
        P.root.position.set(sample.x, 0, -sample.y)
        tmp.e.set(0, headingToRotY(sample.heading), 0, 'YXZ')
        P.root.quaternion.setFromEuler(tmp.e)
        // roll into the cut (about the facing direction, pivoting on the feet)
        tmp.q.setFromAxisAngle(tmp.fwd, -ch[CH.roll] * DEG * 0.5)
        P.root.quaternion.multiply(tmp.q)
      }
      P.root.scale.setScalar(P.scale)

      // ---- clip weights and times
      const A = P.actions
      const setW = (name: string, w: number, time?: number) => {
        const a = A[name]
        if (!a) return
        a.enabled = w > 0.001
        // (StrictMode's effect replay can stop the actions; keep them scheduled)
        if (a.enabled && !a.isScheduled()) a.play()
        a.setEffectiveWeight(w)
        if (time !== undefined) a.time = time
      }
      for (const name of Object.keys(A)) { A[name].enabled = false; A[name].setEffectiveWeight(0) }
      const dur = (name: string) => A[name].getClip().duration
      setW(LOOP_CLIPS.idle, ch[CH.idle], (Math.max(0, t - sim.tStart) + hash01(sim.players[i].key) * 2) % dur(LOOP_CLIPS.idle))
      setW(LOOP_CLIPS.walk, ch[CH.walk], ch[CH.phFwd] * dur(LOOP_CLIPS.walk))
      setW(LOOP_CLIPS.jog, ch[CH.jog], ch[CH.phFwd] * dur(LOOP_CLIPS.jog))
      setW(LOOP_CLIPS.run, ch[CH.run], ch[CH.phFwd] * dur(LOOP_CLIPS.run))
      setW(LOOP_CLIPS.sprint, ch[CH.sprint], ch[CH.phFwd] * dur(LOOP_CLIPS.sprint))
      setW(LOOP_CLIPS.back, ch[CH.back], ch[CH.phBack] * dur(LOOP_CLIPS.back))
      setW(LOOP_CLIPS.shufL, ch[CH.shufL], ch[CH.phShufL] * dur(LOOP_CLIPS.shufL))
      setW(LOOP_CLIPS.shufR, ch[CH.shufR], ch[CH.phShufR] * dur(LOOP_CLIPS.shufR))
      setW(LOOP_CLIPS.ready, ch[CH.ready], 0)
      setW(LOOP_CLIPS.drive, ch[CH.drive], ch[CH.phDrive] * dur(LOOP_CLIPS.drive))
      setW(LOOP_CLIPS.wrap, ch[CH.wrap], 0)
      setW(LOOP_CLIPS.laid, ch[CH.laid], 0)
      setW('stance_' + STANCE_IDS[ch[CH.stanceId] | 0], ch[CH.stance], 0)
      P.mixer.update(0)
      syncMixed(P)

      // ---- procedural layers
      const B = P.bones
      const blend = (o: Partial<Record<BoneKey, THREE.Quaternion>>, w: number) => {
        if (w < 0.01) return
        for (const k in o) B[k as BoneKey].quaternion.slerp(o[k as BoneKey]!, Math.min(1, w))
      }
      const O = shared.over
      // (a tackled carrier stays on his feet with the ball tucked: the arm overlays keep running when down)
      if (!(sample.flags & FLAG.stance)) {
        blend(O.punch, ch[CH.punch])
        blend(O.loaded, ch[CH.loaded])
        blend(O.carryR, ch[CH.carry])
        blend(ch[CH.carrySide] < 0 ? O.pocketM : O.pocket, ch[CH.pocket])
        blend(O.chest, ch[CH.chest])
        blend(O.catchLow, ch[CH.catchLow])
        blend(O.catchHigh, ch[CH.catchHigh])
        const u = ch[CH.throwU]
        if (u >= 0) {
          const K = shared.throwKeys
          let k = 0
          while (k < K.length - 2 && u > K[k + 1].u) k++
          const w = THREE.MathUtils.clamp((u - K[k].u) / (K[k + 1].u - K[k].u), 0, 1)
          for (const b of THROW_BONES) {
            tmp.q2.copy(K[k].q[b]!).slerp(K[k + 1].q[b]!, w)
            B[b].quaternion.copy(tmp.q2)
          }
        }
        // trunk pitch (backpedal: chin over toes; blocks: pads low and forward; burst off the ball)
        const pitch = ch[CH.pitch] * DEG
        if (Math.abs(pitch) > 0.002) {
          P.root.updateMatrixWorld(true)
          tmp.ax.set(1, 0, 0).applyQuaternion(P.root.quaternion) // the character's left = pitch axis
          rotateWorld(B.spine1, tmp.q2.setFromAxisAngle(tmp.ax, pitch * 0.6))
          rotateWorld(B.spine2, tmp.q2.setFromAxisAngle(tmp.ax, pitch * 0.4))
        }
        const yaw = ch[CH.headYaw] * DEG
        if (Math.abs(yaw) > 0.002) {
          tmp.ax.set(0, 1, 0).applyQuaternion(tmp.q.copy(shared.info.restWorldInv.neck))
          B.neck.quaternion.multiply(tmp.q2.setFromAxisAngle(tmp.ax.normalize(), yaw * 0.45))
          tmp.ax.set(0, 1, 0).applyQuaternion(tmp.q.copy(shared.info.restWorldInv.head))
          B.head.quaternion.multiply(tmp.q2.setFromAxisAngle(tmp.ax.normalize(), yaw * 0.55))
        }
      }
      // fingers: relaxed glove, spread to catch, wrapped on the ball, open on the release, fist to block
      {
        const stance = (sample.flags & FLAG.stance) !== 0
        const catching = Math.max(ch[CH.catchHigh], ch[CH.catchLow])
        const holding = ballHolder === i
        const u = ch[CH.throwU]
        const rel = u >= 0.55 && u < 0.95 ? 1 - Math.abs(u - 0.7) / 0.25 : 0
        const fist = stance ? 1 : Math.max(ch[CH.punch], ch[CH.loaded])
        for (let h = 0; h < 2; h++) {
          const hold = holding ? (h === 1 ? 1 : ch[CH.chest]) : h === 1 ? Math.max(ch[CH.carry], ch[CH.chest]) : ch[CH.chest]
          const wSpread = catching * (1 - hold), wRel = h === 1 ? rel : 0
          for (const F of P.fingers[h]) {
            const q = F.bone.quaternion.copy(F.open).slerp(F.fist, 0.4)
            if (wSpread > 0.01) q.slerp(F.spread, Math.min(1, wSpread))
            if (hold > 0.01) q.slerp(F.hold, Math.min(1, hold) * 0.8)
            if (wRel > 0.01) q.slerp(F.release, Math.min(1, wRel))
            if (fist > 0.01) q.slerp(F.fist, Math.min(1, fist))
          }
        }
      }
      P.root.updateMatrixWorld(true)
      if (!ov) plantFeet(P, ch, sample, jumped, i === hidden)
      recordLeft(P)

      // ---- gear rides its bones (bone.matrixWorld * boneInverse, like skinning)
      const hide = i === hidden || (solo !== undefined && !solo.includes(i))
      P.mesh.visible = !hide
      const skinMat = (k: BoneKey, out: THREE.Matrix4) => out.multiplyMatrices(B[k].matrixWorld, shared.boneInverses[P.boneIdx[k]])
      const put = (g: GearKey, k: BoneKey) => {
        if (hide) { meshes[g].setMatrixAt(i, tmp.zero); return }
        meshes[g].setMatrixAt(i, skinMat(k, tmp.m))
      }
      put('helmet', 'head'); put('mask', 'head'); put('stripe', 'head')
      put('pads', 'spine3'); put('nums', 'spine3'); put('capL', 'armL'); put('capR', 'armR')

      // ---- outputs for the camera / ball
      const o = rig[i]
      skinMat('head', tmp.m)
      o.head.copy(tmp.eyes).applyMatrix4(tmp.m)
      tmp.m.decompose(tmp.v, tmp.q, tmp.v2)
      o.forward.copy(tmp.fwd).applyQuaternion(tmp.q).normalize()
      o.chest.setFromMatrixPosition(skinMat('spine3', tmp.m2))
      o.root.copy(P.root.position)
      // the ball in the carrying arm (tuck) or the throwing hand; two-hand holds come from the hands plan
      if (ballHolder === i) o.ball.multiplyMatrices(skinMat('handR', tmp.m), ch[CH.throwU] >= 0 ? tmp.ballHand : tmp.ballTuck)
      if (pickMesh.current) {
        tmp.m.compose(tmp.v.set(sample.x, 1.0, -sample.y), tmp.q.identity(), tmp.s.set(1, 1, 1))
        pickMesh.current.setMatrixAt(i, tmp.m)
      }
    }
    // ---- hands on the ball: snaps, the QB's two-hand carry, the mesh and the tuck
    planAt(exchanges, t, ballHolder, (k) => chestW[k], plan)
    H.done.clear()
    handsOnBall(plan, t)
    // dev / e2e only: inspect the rig, the ball and the hands plan (e2e/sim-hands.spec.ts)
    if (import.meta.env.DEV) Object.assign(window, { __players: players, __ballPose: ballPose, __plan: plan })
    Object.values(meshes).forEach((m) => { m.instanceMatrix.needsUpdate = true })
    if (pickMesh.current) pickMesh.current.instanceMatrix.needsUpdate = true
    if (import.meta.env.DEV) {
      // dev / e2e: CPU time of the whole rig update per frame (ms), smoothed
      const w = window as unknown as { __rigMs?: number }
      w.__rigMs = (w.__rigMs ?? 0) * 0.95 + (performance.now() - t0) * 0.05
    }
  }, -4)

  const pickGeom = useMemo(() => new THREE.CylinderGeometry(0.75, 0.75, 2.2, 10), [])
  return (
    <group>
      {players.map((p, i) => <primitive key={i} object={p.root} />)}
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

useGLTF.preload(athleteUrl)

function sampleHolder(sim: { frameCount: number; tStart: number; dt: number; ball: Float32Array }, t: number) {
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
