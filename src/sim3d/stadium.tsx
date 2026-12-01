/**
 * Procedural high-school stadium: mown grass, painted markings, team-coloured end zones,
 * goalposts, track, bleachers with an instanced crowd, press box, light towers and a dusk sky.
 * Everything is generated at runtime (no downloaded assets).
 *
 * Field space: x = lateral yards, local z = 50 - fieldYard (offense's own goal line at z=+50,
 * attacking toward -z). The parent positions this group so the line of scrimmage sits at z=0.
 */
import { useEffect, useMemo } from 'react'
import * as THREE from 'three'
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js'
import { FIELD } from '../playbook/model'
import { hash01 } from './sim'
import { hex, type TeamColors } from './kit'

const HW = FIELD.width / 2 // 26.667
const DISPLAY_FONT = '"Archivo Variable", "Arial Narrow", Impact, sans-serif'

function canvas(w: number, h: number) {
  const c = document.createElement('canvas')
  c.width = w
  c.height = h
  return [c, c.getContext('2d')!] as const
}

function tex(c: HTMLCanvasElement, aniso = 8) {
  const t = new THREE.CanvasTexture(c)
  t.colorSpace = THREE.SRGBColorSpace
  t.anisotropy = aniso
  t.needsUpdate = true
  return t
}

// ------------------------------------------------------------------ grass

const GRASS_VERT = /* glsl */ `
varying vec2 vField;
`
const GRASS_FRAG = /* glsl */ `
varying vec2 vField;
uniform vec3 uGrassA;
uniform vec3 uGrassB;
uniform vec3 uApron;
uniform vec3 uTrack;
uniform vec3 uConcrete;
float h21(vec2 p){ p = fract(p*vec2(123.34, 456.21)); p += dot(p, p+45.32); return fract(p.x*p.y); }
float vnoise(vec2 p){ vec2 i=floor(p), f=fract(p); vec2 u=f*f*(3.0-2.0*f);
  return mix(mix(h21(i),h21(i+vec2(1,0)),u.x), mix(h21(i+vec2(0,1)),h21(i+vec2(1,1)),u.x), u.y); }
float fbm(vec2 p){ float a=0.5, s=0.0; for(int i=0;i<4;i++){ s+=a*vnoise(p); p*=2.03; a*=0.5; } return s; }
float sdRoundBox(vec2 p, vec2 b, float r){ vec2 q=abs(p)-b+r; return length(max(q,0.0))+min(max(q.x,q.y),0.0)-r; }
`
const GRASS_COLOR = /* glsl */ `
{
  vec2 p = vField;
  float big = fbm(p*0.045);
  float mid = fbm(p*0.6);
  float fine = h21(floor(p*28.0));
  // 5-yard mowing stripes across the whole playing surface + a faint cross-cut
  float stripe = mod(floor((p.y + 60.0) / 5.0), 2.0);
  float cross = mod(floor((p.x + 26.667) / 6.6667), 2.0);
  vec3 g = mix(uGrassA, uGrassB, stripe);
  g *= 1.0 + (cross - 0.5) * 0.05;
  g *= 0.86 + 0.2*big + 0.08*mid + 0.07*(fine-0.5);
  float inField = 1.0 - step(0.0, sdRoundBox(p, vec2(26.667 + 6.0, 60.0 + 6.0), 0.5));
  vec3 apron = uApron * (0.88 + 0.16*big + 0.06*(fine-0.5));
  float dTrack = sdRoundBox(p, vec2(26.667 + 12.0, 60.0 + 9.0), 14.0);
  float track = step(0.0, dTrack) * (1.0 - step(9.0, dTrack));
  vec3 tr = uTrack * (0.9 + 0.12*mid + 0.06*(fine-0.5));
  // lane lines on the track
  float lane = step(0.88, fract(dTrack / 1.22)) * track * step(0.6, dTrack) * (1.0 - step(8.4, dTrack));
  tr = mix(tr, vec3(0.85), lane * 0.7);
  vec3 outside = mix(apron, tr, track);
  outside = mix(outside, uConcrete * (0.9 + 0.1*big), step(9.0, dTrack));
  diffuseColor.rgb = mix(outside, g, inField);
}
`

function Grass({ grassA, grassB }: { grassA: THREE.Color; grassB: THREE.Color }) {
  const geom = useMemo(() => new THREE.PlaneGeometry(150, 190, 1, 1).rotateX(-Math.PI / 2), [])
  const mat = useMemo(() => {
    const m = new THREE.MeshStandardMaterial({ roughness: 0.96, metalness: 0 })
    m.onBeforeCompile = (sh) => {
      sh.uniforms.uGrassA = { value: grassA }
      sh.uniforms.uGrassB = { value: grassB }
      sh.uniforms.uApron = { value: new THREE.Color(0.035, 0.1, 0.028) }
      sh.uniforms.uTrack = { value: new THREE.Color(0.2, 0.05, 0.028) }
      sh.uniforms.uConcrete = { value: new THREE.Color(0.2, 0.2, 0.21) }
      sh.vertexShader = GRASS_VERT + sh.vertexShader.replace('#include <begin_vertex>', '#include <begin_vertex>\n vField = position.xz;')
      sh.fragmentShader = GRASS_FRAG + sh.fragmentShader.replace('#include <color_fragment>', '#include <color_fragment>\n' + GRASS_COLOR)
    }
    return m
  }, [grassA, grassB])
  useEffect(() => () => { geom.dispose(); mat.dispose() }, [geom, mat])
  return <mesh geometry={geom} material={mat} receiveShadow />
}

// ------------------------------------------------------------------ painted lines

function quad(out: number[], x0: number, z0: number, x1: number, z1: number, y = 0.012) {
  // axis-aligned rectangle on the ground, two CCW (seen from above) triangles
  out.push(x0, y, z0, x0, y, z1, x1, y, z1, x0, y, z0, x1, y, z1, x1, y, z0)
}
function tri(out: number[], a: [number, number], b: [number, number], c: [number, number], y = 0.012) {
  out.push(a[0], y, a[1], b[0], y, b[1], c[0], y, c[1])
}

function buildLines(hash: number) {
  const v: number[] = []
  const L = 4 / 36 // 4 inches in yards
  const z = (fy: number) => 50 - fy
  // sidelines & end lines (6" white border outside the field)
  const B = 0.22
  quad(v, -HW - B, z(-10), -HW, z(110))
  quad(v, HW, z(-10), HW + B, z(110))
  quad(v, -HW - B, z(110) - B, HW + B, z(110))
  quad(v, -HW - B, z(-10), HW + B, z(-10) + B)
  // goal lines (8")
  quad(v, -HW, z(0) - 0.11, HW, z(0) + 0.11)
  quad(v, -HW, z(100) - 0.11, HW, z(100) + 0.11)
  // yard lines every 5, stopping 4" short of the sideline
  for (let fy = 5; fy <= 95; fy += 5) quad(v, -HW + L, z(fy) - L / 2, HW - L, z(fy) + L / 2)
  // hash marks + sideline ticks every yard (24" long, 4" wide)
  for (let fy = 1; fy < 100; fy++) {
    if (fy % 5 === 0) continue
    const zz = z(fy)
    for (const s of [-1, 1]) {
      quad(v, s * hash - 0.333, zz - L / 2, s * hash + 0.333, zz + L / 2)
      const x0 = s * (HW - L)
      quad(v, Math.min(x0, x0 - s * 0.667), zz - L / 2, Math.max(x0, x0 - s * 0.667), zz + L / 2)
    }
  }
  // try line (3 yd, high school)
  for (const fy of [3, 97]) quad(v, -0.5, z(fy) - L / 2, 0.5, z(fy) + L / 2)
  // dashed coaching-box limit lines, 2 yd outside the sidelines
  for (let fy = -8; fy < 108; fy += 2) for (const s of [-1, 1]) {
    const x = s * (HW + 2.2)
    quad(v, x - L / 2, z(fy + 1.1), x + L / 2, z(fy))
  }
  // direction arrows beside numbers (point toward the nearer goal line)
  for (const fy of [10, 20, 30, 40, 60, 70, 80, 90]) {
    const toward = fy < 50 ? 1 : -1 // +1: toward fieldYard 0 (local +z)
    for (const s of [-1, 1]) {
      const xc = s * (HW - 12) + s * -0.55 // just above the top of the digits
      const zc = z(fy) + toward * 1.9
      tri(v, [xc - 0.33, zc], [xc + 0.33, zc], [xc, zc + toward * 0.6])
    }
  }
  const g = new THREE.BufferGeometry()
  g.setAttribute('position', new THREE.Float32BufferAttribute(v, 3))
  g.computeVertexNormals()
  return g
}

// ------------------------------------------------------------------ yard numbers

function buildNumbers(fontReady: boolean) {
  const cells = ['10', '20', '30', '40', '50']
  const cw = 400, ch = 256
  const [c, ctx] = canvas(2048, 256)
  ctx.clearRect(0, 0, c.width, c.height)
  ctx.fillStyle = '#ffffff'
  ctx.textAlign = 'center'
  ctx.textBaseline = 'middle'
  ctx.font = `800 extra-condensed ${fontReady ? 250 : 210}px ${DISPLAY_FONT}`
  cells.forEach((s, i) => {
    // two digits split around the yard line like a real field
    ctx.fillText(s[0], i * cw + cw / 2 - 70, ch / 2 + 8)
    ctx.fillText(s[1], i * cw + cw / 2 + 70, ch / 2 + 8)
  })
  const t = tex(c, 16)
  const pos: number[] = []
  const uv: number[] = []
  const W = 3.4, H = 2.0 // yards: number width (both digits) and height (6 ft)
  for (let fy = 10; fy <= 90; fy += 10) {
    const cell = cells.indexOf(String(Math.min(fy, 100 - fy)))
    const u0 = (cell * cw) / 2048, u1 = ((cell + 1) * cw) / 2048
    for (const s of [-1, 1]) {
      // digits read from their own sideline: text "up" points to the middle of the field
      const xBottom = s * (HW - 11) // bottom edge of the digits (sideline side)
      const xTop = xBottom - s * H
      const zc = 50 - fy
      // text right direction: -z on the right sideline (s=1), +z on the left (s=-1)
      const r = -s
      const BL = [xBottom, zc - r * (W / 2)], BR = [xBottom, zc + r * (W / 2)], TL = [xTop, zc - r * (W / 2)], TR = [xTop, zc + r * (W / 2)]
      const y = 0.014
      const P = (p: number[]) => pos.push(p[0], y, p[1])
      // two triangles, with uv; winding fixed up by DoubleSide
      P(BL); P(BR); P(TR); P(BL); P(TR); P(TL)
      uv.push(u0, 0, u1, 0, u1, 1, u0, 0, u1, 1, u0, 1)
    }
  }
  const g = new THREE.BufferGeometry()
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3))
  g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2))
  g.computeVertexNormals()
  // normals may point down for some quads; force up
  const n = g.getAttribute('normal') as THREE.BufferAttribute
  for (let i = 0; i < n.count; i++) n.setXYZ(i, 0, 1, 0)
  return { geom: g, texture: t }
}

// ------------------------------------------------------------------ end zones & logo

function endZoneTexture(fill: THREE.Color, trim: THREE.Color, text: string, fontReady: boolean) {
  const [c, ctx] = canvas(2048, 384)
  ctx.fillStyle = hex(fill)
  ctx.fillRect(0, 0, c.width, c.height)
  // subtle diagonal paint pattern
  ctx.globalAlpha = 0.07
  ctx.fillStyle = '#000'
  for (let x = -400; x < 2400; x += 90) {
    ctx.beginPath()
    ctx.moveTo(x, 0); ctx.lineTo(x + 45, 0); ctx.lineTo(x + 45 + 200, 384); ctx.lineTo(x + 200, 384)
    ctx.fill()
  }
  ctx.globalAlpha = 1
  ctx.font = `800 extra-condensed ${fontReady ? 300 : 240}px ${DISPLAY_FONT}`
  ctx.textAlign = 'center'
  ctx.textBaseline = 'middle'
  const label = text.toUpperCase()
  ctx.lineWidth = 18
  ctx.strokeStyle = hex(trim)
  ctx.lineJoin = 'round'
  // letter spacing for a painted look
  ;(ctx as CanvasRenderingContext2D & { letterSpacing?: string }).letterSpacing = '24px'
  ctx.strokeText(label, 1024, 200, 1800)
  ctx.fillStyle = '#ffffff'
  ctx.fillText(label, 1024, 200, 1800)
  return tex(c, 16)
}

function logoTexture(c1: THREE.Color, c2: THREE.Color, letter: string, fontReady: boolean) {
  const [c, ctx] = canvas(512, 512)
  ctx.clearRect(0, 0, 512, 512)
  ctx.beginPath(); ctx.arc(256, 256, 250, 0, Math.PI * 2); ctx.fillStyle = '#ffffff'; ctx.fill()
  ctx.beginPath(); ctx.arc(256, 256, 232, 0, Math.PI * 2); ctx.fillStyle = hex(c2); ctx.fill()
  ctx.beginPath(); ctx.arc(256, 256, 200, 0, Math.PI * 2); ctx.fillStyle = hex(c1); ctx.fill()
  ctx.font = `800 extra-condensed ${fontReady ? 330 : 280}px ${DISPLAY_FONT}`
  ctx.textAlign = 'center'; ctx.textBaseline = 'middle'
  ctx.lineWidth = 14; ctx.strokeStyle = hex(c2); ctx.strokeText(letter, 256, 278)
  ctx.fillStyle = '#ffffff'; ctx.fillText(letter, 256, 278)
  return tex(c, 8)
}

// ------------------------------------------------------------------ goalposts

function Goalpost({ z, dir, padColor }: { z: number; dir: 1 | -1; padColor: THREE.Color }) {
  const yellow = useMemo(() => new THREE.MeshStandardMaterial({ color: new THREE.Color(0.98, 0.72, 0.1), roughness: 0.45, metalness: 0.2 }), [])
  const pad = useMemo(() => new THREE.MeshStandardMaterial({ color: padColor, roughness: 0.8 }), [padColor])
  const crossbarH = 10 / 3
  const width = 23.33 / 3
  const upH = 20 / 3
  const r = 0.09
  const back = 1.8 // base sits behind the end line
  return (
    <group position={[0, 0, z + dir * back]}>
      <mesh material={yellow} position={[0, crossbarH / 2 + 0.1, 0]} castShadow>
        <cylinderGeometry args={[r * 1.6, r * 1.8, crossbarH + 0.2, 12]} />
      </mesh>
      <mesh material={pad} position={[0, 1.1, 0]} castShadow>
        <cylinderGeometry args={[0.35, 0.35, 2.2, 14]} />
      </mesh>
      {/* gooseneck */}
      <mesh material={yellow} position={[0, crossbarH, -dir * back / 2]} rotation={[Math.PI / 2, 0, 0]} castShadow>
        <cylinderGeometry args={[r * 1.4, r * 1.4, back, 10]} />
      </mesh>
      <group position={[0, crossbarH, -dir * back]}>
        <mesh material={yellow} rotation={[0, 0, Math.PI / 2]} castShadow>
          <cylinderGeometry args={[r, r, width, 12]} />
        </mesh>
        {[-1, 1].map((s) => (
          <mesh key={s} material={yellow} position={[(s * width) / 2, upH / 2, 0]} castShadow>
            <cylinderGeometry args={[r * 0.85, r, upH, 10]} />
          </mesh>
        ))}
      </group>
    </group>
  )
}

// ------------------------------------------------------------------ stands, crowd, lights

function useStands(colors: TeamColors) {
  return useMemo(() => {
    const rows = 22, depth = 0.85, rise = 0.42
    const parts: THREE.BufferGeometry[] = []
    const people: { m: THREE.Matrix4; c: THREE.Color }[] = []
    const shirtPalette = (home: boolean, h: number) => {
      if (home) {
        if (h < 0.42) return colors.raw1.clone().multiplyScalar(0.8 + 0.3 * hash01(String(h)))
        if (h < 0.62) return colors.raw2.clone()
        if (h < 0.78) return new THREE.Color(0.9, 0.9, 0.88)
      } else {
        if (h < 0.3) return colors.away.jersey.clone()
        if (h < 0.5) return colors.raw3.clone()
      }
      const neutrals = [[0.12, 0.13, 0.16], [0.45, 0.47, 0.5], [0.3, 0.2, 0.12], [0.15, 0.22, 0.35], [0.6, 0.55, 0.45]]
      const n = neutrals[Math.floor(h * 997) % neutrals.length]
      return new THREE.Color(n[0], n[1], n[2])
    }
    const sides = [
      { s: -1, x0: HW + 21, len: 96, home: true },
      { s: 1, x0: HW + 21, len: 70, home: false },
    ]
    for (const side of sides) {
      for (let r = 0; r < rows; r++) {
        const x = side.s * (side.x0 + r * depth + depth / 2)
        const h = (r + 1) * rise + 1.5
        const g = new THREE.BoxGeometry(depth, h, side.len)
        g.translate(x, h / 2, 0)
        parts.push(g)
        // spectators on this row
        const seats = Math.floor(side.len / 0.62)
        for (let k = 0; k < seats; k++) {
          const key = `${side.s}:${r}:${k}`
          const hh = hash01(key)
          const fill = side.home ? 0.8 : 0.55
          if (hh > fill) continue
          const z = -side.len / 2 + (k + 0.5) * (side.len / seats) + (hash01(key + 'z') - 0.5) * 0.2
          const standing = hash01(key + 's') < 0.25
          const m = new THREE.Matrix4().compose(
            new THREE.Vector3(x + side.s * 0.1, h + (standing ? 0.0 : -0.25), z),
            new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 1, 0), (side.s > 0 ? Math.PI / 2 : -Math.PI / 2) + (hash01(key + 'r') - 0.5) * 0.6),
            new THREE.Vector3(1, 0.9 + hash01(key + 'h') * 0.2, 1),
          )
          people.push({ m, c: shirtPalette(side.home, hash01(key + 'c')) })
        }
      }
      // back wall
      const wallH = rows * rise + 4.5
      const wall = new THREE.BoxGeometry(0.6, wallH, side.len + 1)
      wall.translate(side.s * (side.x0 + rows * depth + 0.3), wallH / 2, 0)
      parts.push(wall)
      // front wall (rail)
      const front = new THREE.BoxGeometry(0.25, 1.4, side.len)
      front.translate(side.s * (side.x0 - 0.15), 0.7, 0)
      parts.push(front)
    }
    const standsGeom = mergeGeometries(parts)!
    parts.forEach((p) => p.dispose())
    // a seated spectator: torso box + head
    const torso = new THREE.BoxGeometry(0.32, 0.5, 0.24).translate(0, 0.25, 0)
    const head = new THREE.IcosahedronGeometry(0.11, 0).translate(0, 0.62, 0)
    const personGeom = mergeGeometries([torso.toNonIndexed(), head.toNonIndexed()])!
    return { standsGeom, people, personGeom, rows, depth, rise }
  }, [colors])
}

function Crowd({ people, geom }: { people: { m: THREE.Matrix4; c: THREE.Color }[]; geom: THREE.BufferGeometry }) {
  const mesh = useMemo(() => {
    const mat = new THREE.MeshStandardMaterial({ roughness: 0.9 })
    const im = new THREE.InstancedMesh(geom, mat, people.length)
    people.forEach((p, i) => { im.setMatrixAt(i, p.m); im.setColorAt(i, p.c) })
    im.instanceMatrix.needsUpdate = true
    if (im.instanceColor) im.instanceColor.needsUpdate = true
    im.frustumCulled = false
    return im
  }, [people, geom])
  useEffect(() => () => { mesh.dispose() }, [mesh])
  return <primitive object={mesh} />
}

function glowTexture() {
  const [c, ctx] = canvas(128, 128)
  const g = ctx.createRadialGradient(64, 64, 0, 64, 64, 64)
  g.addColorStop(0, 'rgba(255,255,245,1)')
  g.addColorStop(0.2, 'rgba(255,250,230,0.55)')
  g.addColorStop(1, 'rgba(255,240,200,0)')
  ctx.fillStyle = g
  ctx.fillRect(0, 0, 128, 128)
  return tex(c, 1)
}

function LightTowers() {
  const glow = useMemo(glowTexture, [])
  const pole = useMemo(() => new THREE.MeshStandardMaterial({ color: new THREE.Color(0.35, 0.36, 0.38), roughness: 0.6, metalness: 0.5 }), [])
  const lamp = useMemo(() => new THREE.MeshStandardMaterial({ color: '#ffffff', emissive: new THREE.Color(1, 0.97, 0.88), emissiveIntensity: 3 }), [])
  const towers: [number, number][] = []
  for (const s of [-1, 1]) for (const z of [-42, 0, 42]) towers.push([s * (HW + 47), z])
  const H = 34
  return (
    <group>
      {towers.map(([x, z], i) => (
        <group key={i} position={[x, 0, z]}>
          <mesh material={pole} position={[0, H / 2, 0]}>
            <cylinderGeometry args={[0.25, 0.5, H, 8]} />
          </mesh>
          <group position={[0, H + 1.2, 0]} rotation={[0, x > 0 ? -Math.PI / 2 : Math.PI / 2, 0]}>
            <mesh material={pole} position={[0, 0, -0.3]}>
              <boxGeometry args={[7, 3.4, 0.3]} />
            </mesh>
            {Array.from({ length: 12 }, (_, k) => (
              <mesh key={k} material={lamp} position={[-2.7 + (k % 4) * 1.8, -1.0 + Math.floor(k / 4) * 1.0, -0.05]}>
                <boxGeometry args={[1.3, 0.75, 0.25]} />
              </mesh>
            ))}
            <sprite scale={[16, 10, 1]} position={[0, 0, 0.6]}>
              <spriteMaterial map={glow} transparent depthWrite={false} blending={THREE.AdditiveBlending} opacity={0.9} />
            </sprite>
          </group>
        </group>
      ))}
    </group>
  )
}

function PressBox({ color }: { color: THREE.Color }) {
  const wall = useMemo(() => new THREE.MeshStandardMaterial({ color: new THREE.Color(0.4, 0.4, 0.4), roughness: 0.8 }), [])
  const glass = useMemo(() => new THREE.MeshStandardMaterial({ color: '#112', emissive: new THREE.Color(1, 0.8, 0.5), emissiveIntensity: 0.35, roughness: 0.2 }), [])
  const trim = useMemo(() => new THREE.MeshStandardMaterial({ color, roughness: 0.6 }), [color])
  const x = -(HW + 21 + 22 * 0.85 + 2.5)
  const y = 22 * 0.42 + 6.5
  return (
    <group position={[x, y, 0]}>
      <mesh material={wall}><boxGeometry args={[5, 4, 30]} /></mesh>
      <mesh material={glass} position={[2.52, 0.4, 0]}><boxGeometry args={[0.05, 1.6, 28]} /></mesh>
      <mesh material={trim} position={[0.2, 2.2, 0]}><boxGeometry args={[5.6, 0.5, 30.6]} /></mesh>
    </group>
  )
}

function Scoreboard({ c1, c2, fontReady }: { c1: THREE.Color; c2: THREE.Color; fontReady: boolean }) {
  const face = useMemo(() => {
    const [c, ctx] = canvas(1024, 512)
    ctx.fillStyle = '#0b0d12'; ctx.fillRect(0, 0, 1024, 512)
    ctx.fillStyle = hex(c1); ctx.fillRect(0, 0, 1024, 90)
    ctx.font = `800 extra-condensed ${fontReady ? 72 : 60}px ${DISPLAY_FONT}`; ctx.textAlign = 'center'; ctx.textBaseline = 'middle'
    ctx.fillStyle = '#fff'; ctx.fillText('HOME', 256, 46); ctx.fillText('GUEST', 768, 46)
    ctx.font = `700 extra-condensed ${fontReady ? 210 : 180}px ${DISPLAY_FONT}`
    ctx.fillStyle = '#ffcf3a'; ctx.fillText('00', 256, 250); ctx.fillText('00', 768, 250)
    ctx.font = `700 extra-condensed ${fontReady ? 70 : 60}px ${DISPLAY_FONT}`
    ctx.fillStyle = '#ff6b3a'; ctx.fillText('DOWN 1   TO GO 10   QTR 1', 512, 430)
    return tex(c, 4)
  }, [c1, fontReady])
  const frame = useMemo(() => new THREE.MeshStandardMaterial({ color: c2, roughness: 0.6 }), [c2])
  return (
    <group position={[0, 0, -78]}>
      {[-5, 5].map((x) => (
        <mesh key={x} material={frame} position={[x, 5, 0]}><boxGeometry args={[0.6, 10, 0.6]} /></mesh>
      ))}
      <mesh material={frame} position={[0, 13, -0.1]}><boxGeometry args={[17, 8.5, 0.6]} /></mesh>
      <mesh position={[0, 13, 0.25]}>
        <planeGeometry args={[16, 8]} />
        <meshBasicMaterial map={face} toneMapped={false} />
      </mesh>
    </group>
  )
}

const SKY_VERT = /* glsl */ `
varying vec3 vDir;
void main(){ vDir = normalize(position); vec4 p = modelViewMatrix * vec4(position, 1.0); gl_Position = projectionMatrix * p; gl_Position.z = gl_Position.w; }
`
const SKY_FRAG = /* glsl */ `
varying vec3 vDir;
uniform vec3 uTop; uniform vec3 uMid; uniform vec3 uHorizon;
void main(){
  float h = clamp(vDir.y, -0.2, 1.0);
  vec3 c = mix(uHorizon, uMid, smoothstep(0.0, 0.18, h));
  c = mix(c, uTop, smoothstep(0.15, 0.7, h));
  // warm glow on one side (sunset)
  float sun = pow(max(0.0, dot(normalize(vec3(vDir.x, 0.0, vDir.z)), normalize(vec3(-0.4, 0.0, -1.0)))), 6.0);
  c += vec3(0.5, 0.22, 0.08) * sun * (1.0 - smoothstep(0.0, 0.3, h)) * 0.8;
  gl_FragColor = vec4(c, 1.0);
  #include <colorspace_fragment>
}
`

export function Sky() {
  const mat = useMemo(
    () =>
      new THREE.ShaderMaterial({
        vertexShader: SKY_VERT,
        fragmentShader: SKY_FRAG,
        side: THREE.BackSide,
        depthWrite: false,
        uniforms: {
          uTop: { value: new THREE.Color(0.012, 0.02, 0.06) },
          uMid: { value: new THREE.Color(0.06, 0.09, 0.2) },
          uHorizon: { value: new THREE.Color(0.42, 0.26, 0.22) },
        },
      }),
    [],
  )
  return (
    <mesh material={mat} renderOrder={-1} frustumCulled={false}>
      <sphereGeometry args={[600, 32, 16]} />
    </mesh>
  )
}

// ------------------------------------------------------------------ assembled stadium

export function Stadium({ colors, teamName = 'Gridiron', fontReady, crowd = true }: { colors: TeamColors; teamName?: string; fontReady: boolean; crowd?: boolean }) {
  const grassA = useMemo(() => new THREE.Color(0.048, 0.16, 0.032), [])
  const grassB = useMemo(() => new THREE.Color(0.062, 0.2, 0.042), [])
  const lines = useMemo(() => buildLines(FIELD.hash), [])
  const lineMat = useMemo(() => new THREE.MeshStandardMaterial({ color: new THREE.Color(0.93, 0.93, 0.9), roughness: 0.85, side: THREE.DoubleSide, polygonOffset: true, polygonOffsetFactor: -2 }), [])
  const numbers = useMemo(() => buildNumbers(fontReady), [fontReady])
  const ezFar = useMemo(() => endZoneTexture(colors.raw1, colors.raw2, teamName, fontReady), [colors, teamName, fontReady])
  const ezNear = useMemo(() => endZoneTexture(colors.raw2, colors.raw1, teamName, fontReady), [colors, teamName, fontReady])
  const logo = useMemo(() => logoTexture(colors.raw1, colors.raw2, teamName.trim()[0]?.toUpperCase() ?? 'G', fontReady), [colors, teamName, fontReady])
  const stands = useStands(colors)
  const standMat = useMemo(() => new THREE.MeshStandardMaterial({ color: new THREE.Color(0.2, 0.21, 0.23), roughness: 0.6, metalness: 0.4 }), [])
  const groundMat = useMemo(() => new THREE.MeshStandardMaterial({ color: new THREE.Color(0.03, 0.04, 0.03), roughness: 1 }), [])
  useEffect(() => () => { lines.dispose(); numbers.geom.dispose(); numbers.texture.dispose(); ezFar.dispose(); ezNear.dispose(); logo.dispose() }, [lines, numbers, ezFar, ezNear, logo])

  return (
    <group>
      <mesh material={groundMat} rotation={[-Math.PI / 2, 0, 0]} position={[0, -0.05, 0]}>
        <planeGeometry args={[1200, 1200]} />
      </mesh>
      <Grass grassA={grassA} grassB={grassB} />
      {/* end zones: painted, semi-opaque so the grass texture shows through */}
      <mesh position={[0, 0.008, -55]} rotation={[-Math.PI / 2, 0, 0]} receiveShadow>
        <planeGeometry args={[FIELD.width, 10]} />
        <meshStandardMaterial map={ezFar} transparent opacity={0.93} roughness={0.9} polygonOffset polygonOffsetFactor={-1} />
      </mesh>
      <mesh position={[0, 0.008, 55]} rotation={[-Math.PI / 2, 0, Math.PI]} receiveShadow>
        <planeGeometry args={[FIELD.width, 10]} />
        <meshStandardMaterial map={ezNear} transparent opacity={0.93} roughness={0.9} polygonOffset polygonOffsetFactor={-1} />
      </mesh>
      <mesh position={[0, 0.01, 0]} rotation={[-Math.PI / 2, 0, Math.PI / 2]} receiveShadow>
        <planeGeometry args={[8, 8]} />
        <meshStandardMaterial map={logo} transparent opacity={0.95} roughness={0.9} polygonOffset polygonOffsetFactor={-1} />
      </mesh>
      <mesh geometry={lines} material={lineMat} receiveShadow />
      <mesh geometry={numbers.geom} receiveShadow>
        <meshStandardMaterial map={numbers.texture} transparent roughness={0.85} side={THREE.DoubleSide} polygonOffset polygonOffsetFactor={-2} color={new THREE.Color(0.93, 0.93, 0.9)} />
      </mesh>
      <Goalpost z={-60} dir={-1} padColor={colors.raw1} />
      <Goalpost z={60} dir={1} padColor={colors.raw1} />
      <mesh geometry={stands.standsGeom} material={standMat} receiveShadow />
      {crowd && <Crowd people={stands.people} geom={stands.personGeom} />}
      <PressBox color={colors.raw1} />
      <Scoreboard c1={colors.raw1} c2={colors.raw2} fontReady={fontReady} />
      <LightTowers />
    </group>
  )
}
