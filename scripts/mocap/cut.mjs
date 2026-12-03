// Turn a retargeted take into an in-place clip: root trajectory (smoothed hips path + facing)
// is separated from the body, loops are cut stride-to-stride and seamed.
import * as THREE from 'three'


/** Facing yaw of a CMU root rotation (rest faces +Z). */
export const facingYaw = (R) => { const f = new THREE.Vector3(0, 0, 1).applyQuaternion(R); return Math.atan2(f.x, f.z) }

export function smooth(arr, win) {
  return arr.map((_, i) => {
    let s = 0, n = 0
    for (let k = Math.max(0, i - win); k <= Math.min(arr.length - 1, i + win); k++) { s += arr[k]; n++ }
    return s / n
  })
}

/** foot strike frames: first frame of each ground contact (toe low and nearly still), debounced */
export function strikes(feet, side = 'L', HZ = 120) {
  const y = feet.map((f) => f[side].y)
  const ground = Math.min(...y)
  const sw = y.slice().sort((a, b) => a - b)[Math.floor(y.length * 0.8)] // typical swing height
  const thr = ground + Math.max(0.025, (sw - ground) * 0.35)
  const on = feet.map((f, i) => i > 0 && y[i] < thr && f[side].clone().sub(feet[i - 1][side]).length() * HZ < 2)
  const out = []
  let run = 0
  for (let i = 0; i < on.length; i++) {
    run = on[i] ? run + 1 : 0
    const m = Math.round(HZ / 20)
    if (run === m && (!out.length || i - m + 1 - out[out.length - 1] > HZ * 0.3)) out.push(i - m + 1)
  }
  return out
}
