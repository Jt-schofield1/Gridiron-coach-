/// <reference types="node" />
/** Test helper: load the athlete GLB in Node (vitest) without a DOM. */
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import type * as THREE from 'three'
import { GLTFLoader, type GLTF } from 'three/examples/jsm/loaders/GLTFLoader.js'

export async function loadAthleteNode(): Promise<GLTF & { scene: THREE.Group }> {
  const buf = readFileSync(fileURLToPath(new URL('../assets/athlete.glb', import.meta.url)))
  const ab = buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength)
  return new Promise((res, rej) => new GLTFLoader().parse(ab as ArrayBuffer, '', res as (g: GLTF) => void, rej))
}
