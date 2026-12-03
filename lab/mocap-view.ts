// Dev-only clip viewer: /lab/mocap.html?glb=<url>&clip=<name>. window.__mv.show(clip, t, view)
// renders the athlete at time t from 'side' | 'front' | 'top'. Draws a 1 m grid for scale.
import * as THREE from 'three'
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js'
const q = new URLSearchParams(location.search)
const W = Number(q.get('w') ?? 480), H = Number(q.get('h') ?? 480)
const renderer = new THREE.WebGLRenderer({ antialias: true, preserveDrawingBuffer: true })
renderer.setSize(W, H)
document.body.appendChild(renderer.domElement)
const scene = new THREE.Scene()
scene.background = new THREE.Color('#b8c8c0')
scene.add(new THREE.HemisphereLight('#fff', '#556', 2.2))
const sun = new THREE.DirectionalLight('#fff', 1.5); sun.position.set(3, 6, 4); scene.add(sun)
const grid = new THREE.GridHelper(20, 20, '#333', '#666'); scene.add(grid)
const cam = new THREE.OrthographicCamera(-1.3, 1.3, 1.3, -1.3, 0.1, 50)
const gltf = await new GLTFLoader().loadAsync(q.get('glb') ?? '/src/sim3d/assets/athlete.glb')
const model = gltf.scene
model.traverse((o) => { if ((o as THREE.Mesh).isMesh) { (o as THREE.Mesh).material = new THREE.MeshStandardMaterial({ color: '#d0d4dc', roughness: 0.7 }); o.frustumCulled = false } })
scene.add(model)
const mixer = new THREE.AnimationMixer(model)
let action: THREE.AnimationAction | null = null
const api = {
  clips: gltf.animations.map((a) => `${a.name}:${a.duration.toFixed(2)}`),
  show(clip: string, t: number, view = 'side', zoom = 1) {
    const c = gltf.animations.find((a) => a.name === clip)!
    action?.stop()
    action = mixer.clipAction(c)
    action.play()
    action.time = t
    mixer.update(0)
    const v = { side: [5, 1, 0], front: [0, 1, 5], top: [0, 6, 0.01], back: [0, 1, -5], three: [3.5, 1.8, 3.5] }[view as 'side']
    cam.position.set(v[0], v[1] + 0.9 - 1, v[2])
    cam.zoom = zoom
    cam.updateProjectionMatrix()
    cam.lookAt(0, 0.9, 0)
    renderer.render(scene, cam)
    return c.duration
  },
}
;(window as unknown as { __mv: typeof api }).__mv = api
