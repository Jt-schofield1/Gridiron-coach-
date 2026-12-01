#!/usr/bin/env node
/**
 * Synthesises a 2-play sideline-view test clip with exact ground truth.
 *   node src/film/ai/testdata/makeSynthVideo.mjs
 * Needs Node >= 22.18 (TS type stripping, to import the real formations) and
 * ffmpeg with libvpx-vp9 on PATH. Output: synth-2plays.mp4 (VP9 in MP4) +
 * synth-2plays.json (snaps, formations, calibration points, positions @5 fps).
 *
 * Everything here is generated, so the clip is CC0 / public domain.
 * Players are cartoon figures (helmet, jersey, pants, shadow): good for
 * exercising segmentation, tracking, team split, homography and
 * reconstruction end to end, NOT representative of real-film detector accuracy.
 */
import { spawn } from 'node:child_process'
import { writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { DEFENSE_FRONTS, OFFENSE_FORMATIONS } from '../../../playbook/formations.ts'
import { applyH, fitHomography, HASH_FROM_CENTER, invertH } from '../homography.ts'

const here = dirname(fileURLToPath(import.meta.url))
const W = 854
const H = 480
const FPS = 30
const HALF = 160 / 6
const HASH = HASH_FROM_CENTER.hs

// Camera: high sideline view, offense attacking to the right (+y). Far sideline at the top.
const fieldCorners = [{ x: -HALF, y: 20 }, { x: -HALF, y: 60 }, { x: HALF, y: 20 }, { x: HALF, y: 60 }]
const imageCorners = [{ x: 160, y: 64 }, { x: 694, y: 64 }, { x: -40, y: 425 }, { x: 894, y: 425 }]
const F2I = fitHomography(fieldCorners, imageCorners)
const I2F = invertH(F2I)

// ---------- static background (2x2 supersampled)
const bg = new Float32Array(W * H * 3)
function fieldColor(fx, fy) {
  if (fx < -HALF - 4) return [38, 40, 48] // stands
  if (Math.abs(fx) > HALF + 0.05 && Math.abs(fx) < HALF + 0.35) return [235, 235, 235] // sideline paint
  const stripe = Math.floor(fy / 5) % 2 === 0
  let c = stripe ? [52, 120, 48] : [60, 136, 56]
  if (Math.abs(fx) > HALF) c = [46, 104, 44]
  const inField = Math.abs(fx) <= HALF
  if (inField && Math.abs(fy - Math.round(fy / 5) * 5) < 0.1) c = [236, 236, 236] // yard lines
  if (inField && Math.abs(fy - Math.round(fy)) < 0.07 && (Math.abs(fx - HASH) < 0.33 || Math.abs(fx + HASH) < 0.33)) c = [236, 236, 236] // hashes
  return c
}
for (let y = 0; y < H; y++)
  for (let x = 0; x < W; x++) {
    let r = 0, g = 0, b = 0
    for (const [ox, oy] of [[0.25, 0.25], [0.75, 0.25], [0.25, 0.75], [0.75, 0.75]]) {
      const f = applyH(I2F, { x: x + ox, y: y + oy })
      const c = fieldColor(f.x, f.y)
      r += c[0]; g += c[1]; b += c[2]
    }
    const i = (y * W + x) * 3
    bg[i] = r / 4; bg[i + 1] = g / 4; bg[i + 2] = b / 4
  }

// ---------- plays
const OL = new Set(['LT', 'LG', 'C', 'RG', 'RT'])
const clamp = (v, a, b) => Math.max(a, Math.min(b, v))
const ease = (u) => (u <= 0 ? 0 : u >= 1 ? 1 : u * u * (3 - 2 * u))

const passOff = (id, a, dt) => {
  if (OL.has(id)) return { x: a.x, y: a.y - Math.min(dt, 1.2) * 1.3 }
  if (id === 'QB') return { x: a.x, y: a.y - Math.min(dt, 1) * 2 }
  if (id === 'RB') return { x: a.x - Math.min(dt, 2.5) * 3, y: a.y + Math.min(dt, 2.5) * 1.6 }
  if (id === 'X') return { x: a.x + Math.min(dt, 4) * 0.4, y: a.y + Math.min(dt, 4) * 5.2 }
  if (id === 'Z') return dt < 1.2 ? { x: a.x, y: a.y + dt * 5 } : { x: a.x - (Math.min(dt, 4) - 1.2) * 4, y: a.y + 6 + (Math.min(dt, 4) - 1.2) * 3 }
  if (id === 'H') return { x: a.x - Math.min(dt, 4) * 0.6, y: a.y + Math.min(dt, 4) * 5 }
  if (id === 'Y') return dt < 1.4 ? { x: a.x, y: a.y + dt * 4.5 } : { x: a.x + (Math.min(dt, 4) - 1.4) * 4.5, y: a.y + 6.3 }
  return a
}
const passDef = (id, pos, a, dt) => {
  if (['DE', 'DT', 'NT'].includes(pos)) return { x: a.x * (1 - 0.15 * Math.min(dt, 1)), y: Math.max(0.2, a.y - dt * 2.5) - (dt > 1 ? 0.6 : 0) }
  if (pos === 'CB') return { x: a.x * (1 - 0.03 * Math.min(dt, 4)), y: a.y + Math.min(dt, 4) * 3.6 }
  if (['FS', 'SS'].includes(pos)) return { x: a.x * 0.8, y: a.y + Math.min(dt, 4) * 1.4 }
  return { x: a.x * 1.2, y: a.y + Math.min(dt, 2) * 2 } // LB drop
}
const runOff = (id, a, dt) => {
  if (OL.has(id)) return { x: a.x + Math.min(dt, 3) * 0.4, y: a.y + Math.min(dt, 1.5) * 1.5 }
  if (id === 'FB') return { x: a.x + Math.min(dt, 2) * 1.6, y: a.y + Math.min(dt, 2) * 3 }
  if (id === 'RB') { const u = Math.max(0, dt - 0.3); return { x: a.x + Math.min(u, 3.5) * 1.3, y: a.y + Math.min(u, 3.5) * 4.6 } }
  if (id === 'QB') return { x: a.x + Math.min(dt, 0.6) * 1.5, y: a.y - Math.min(dt, 0.6) * 0.8 }
  if (id === 'Y') return { x: a.x + Math.min(dt, 3) * 0.3, y: a.y + Math.min(dt, 1.5) * 1.6 }
  return { x: a.x, y: a.y + Math.min(dt, 1) * 3 } // WR stalk
}
const runDef = (id, pos, a, dt) => {
  if (['DE', 'DT', 'NT'].includes(pos)) return { x: a.x + Math.min(dt, 3) * 0.5, y: Math.max(0.4, a.y - dt * 1.2) }
  if (['MLB', 'WLB', 'SLB', 'LB'].includes(pos)) return { x: a.x + Math.min(dt, 3.2) * 1.8, y: a.y + Math.min(dt, 3.2) * 0.6 }
  if (pos === 'CB') return { x: a.x + Math.min(dt, 3.5) * (a.x > 0 ? -1 : 2.5), y: a.y + Math.min(dt, 3.5) * 1.2 }
  return { x: a.x + Math.min(dt, 3.5) * 1.5, y: a.y - Math.min(dt, 3.5) * 0.4 }
}

const PLAYS = [
  { formation: 'Gun Trips Rt', front: '4-3 Over', type: 'pass', ball: { x: HASH, y: 34 }, off: passOff, def: passDef },
  { formation: 'I Right', front: '4-3 Over', type: 'run', ball: { x: 0, y: 40 }, off: runOff, def: runDef },
]
const PLAY_LEN = 12
const T_SET = 2 // players reach the formation
const T_SNAP = 4.2
const T_STOP = 8.7 // whistle-ish: everyone stops
const OFF = { jersey: [168, 24, 40], pants: [222, 196, 120], helmet: [190, 160, 40] }
const DEF = { jersey: [238, 238, 234], pants: [26, 40, 88], helmet: [26, 40, 88] }

function playersFor(pi) {
  const P = PLAYS[pi]
  const off = OFFENSE_FORMATIONS[P.formation]().map((p) => ({ gtId: `${pi}-O-${p.id}`, id: p.id, pos: p.pos, team: 'O', at: p.at }))
  const def = DEFENSE_FRONTS[P.front]().map((p) => ({ gtId: `${pi}-D-${p.id}`, id: p.id, pos: p.pos, team: 'D', at: p.at }))
  return [...off, ...def, { gtId: `${pi}-REF`, id: 'BJ', pos: 'REF', team: 'REF', at: { x: -6, y: 17 } }]
}

/** Field position of a player at local play time tl (seconds since the play's first frame). */
function fieldPos(pi, pl, tl) {
  const P = PLAYS[pi]
  const a = pl.at
  let v
  if (tl < T_SET) {
    // walk-up from the huddle
    const huddle = pl.team === 'O' ? { x: a.x * 0.25, y: -9 + a.y * 0.2 } : pl.team === 'D' ? { x: a.x * 0.4, y: a.y + 5 } : a
    const u = ease(tl / T_SET)
    v = { x: huddle.x + (a.x - huddle.x) * u, y: huddle.y + (a.y - huddle.y) * u }
  } else if (tl < T_SNAP) v = a
  else {
    const dt = Math.min(tl, T_STOP) - T_SNAP
    if (pl.team === 'O') v = P.off(pl.id, a, dt)
    else if (pl.team === 'D') v = P.def(pl.id, pl.pos, a, dt)
    else v = { x: a.x + Math.min(dt, 3) * 0.6, y: a.y + Math.min(dt, 3) * 0.5 }
    if (tl > T_STOP + 1.5) {
      // after the whistle: slow walk back toward the ball
      const w = Math.min(tl - T_STOP - 1.5, 2) * 0.4
      v = { x: v.x, y: v.y - Math.sign(v.y) * w }
    }
  }
  return { x: P.ball.x + v.x, y: P.ball.y + v.y }
}

// ---------- render
const ffmpeg = spawn('ffmpeg', ['-y', '-hide_banner', '-loglevel', 'error', '-f', 'rawvideo', '-pix_fmt', 'rgb24', '-s', `${W}x${H}`, '-r', String(FPS), '-i', '-',
  '-c:v', 'libvpx-vp9', '-b:v', '900k', '-deadline', 'good', '-cpu-used', '4', '-row-mt', '1', '-g', '60', '-pix_fmt', 'yuv420p', join(here, 'synth-2plays.mp4')], { stdio: ['pipe', 'inherit', 'inherit'] })

let seed = 12345
const rnd = () => ((seed = (seed * 1664525 + 1013904223) >>> 0) / 2 ** 32)
const frame = Buffer.alloc(W * H * 3)
function fillRect(x0, y0, x1, y1, c) {
  for (let y = Math.max(0, Math.floor(y0)); y < Math.min(H, Math.ceil(y1)); y++)
    for (let x = Math.max(0, Math.floor(x0)); x < Math.min(W, Math.ceil(x1)); x++) {
      const i = (y * W + x) * 3
      frame[i] = c[0]; frame[i + 1] = c[1]; frame[i + 2] = c[2]
    }
}
function fillEllipse(cx, cy, rx, ry, c, alpha = 1) {
  for (let y = Math.floor(cy - ry); y <= Math.ceil(cy + ry); y++)
    for (let x = Math.floor(cx - rx); x <= Math.ceil(cx + rx); x++) {
      if (x < 0 || y < 0 || x >= W || y >= H) continue
      if (((x - cx) / rx) ** 2 + ((y - cy) / ry) ** 2 > 1) continue
      const i = (y * W + x) * 3
      for (let k = 0; k < 3; k++) frame[i + k] = frame[i + k] * (1 - alpha) + c[k] * alpha
    }
}
function drawPlayer(foot, s, kit, striped) {
  const h = 2.0 * s
  const w = 0.62 * s
  fillEllipse(foot.x, foot.y, w * 0.9, w * 0.25, [20, 50, 20], 0.45)
  fillRect(foot.x - w / 2, foot.y - h * 0.45, foot.x + w / 2, foot.y, kit.pants)
  if (striped) {
    const stripeW = Math.max(1, w / 5)
    for (let k = 0; k < 5; k++) fillRect(foot.x - w / 2 - 1 + k * stripeW, foot.y - h * 0.85, foot.x - w / 2 - 1 + (k + 1) * stripeW, foot.y - h * 0.45, k % 2 ? [245, 245, 245] : [14, 14, 14])
  } else fillRect(foot.x - w / 2 - 1, foot.y - h * 0.85, foot.x + w / 2 + 1, foot.y - h * 0.45, kit.jersey)
  fillEllipse(foot.x, foot.y - h * 0.92, w * 0.42, h * 0.09, kit.helmet)
}
const REF_KIT = { jersey: [0, 0, 0], pants: [240, 240, 240], helmet: [20, 20, 20] }

const gt = { width: W, height: H, fps: FPS, duration: PLAYS.length * PLAY_LEN, plays: [], samples: [], calibration: null, fieldToImage: F2I }
let written = 0
async function write(buf) {
  if (!ffmpeg.stdin.write(buf)) await new Promise((r) => ffmpeg.stdin.once('drain', r))
}
for (let pi = 0; pi < PLAYS.length; pi++) {
  const P = PLAYS[pi]
  const players = playersFor(pi)
  gt.plays.push({ index: pi, start: pi * PLAY_LEN, snapTime: pi * PLAY_LEN + T_SNAP, end: pi * PLAY_LEN + T_STOP + 0.5, formation: P.formation, front: P.front, type: P.type, ball: P.ball, attack: 1 })
  for (let f = 0; f < PLAY_LEN * FPS; f++) {
    const tl = f / FPS
    const t = pi * PLAY_LEN + tl
    for (let i = 0; i < W * H * 3; i++) frame[i] = bg[i]
    const sway = (k) => (tl >= T_SET && tl < T_SNAP ? 0.03 * Math.sin(tl * 3 + k) : 0)
    const placed = players.map((pl, k) => {
      const p = fieldPos(pi, pl, tl)
      return { pl, p: { x: p.x + sway(k), y: p.y } }
    })
    // painter's order: far (top of image) first
    placed.sort((a, b) => applyH(F2I, a.p).y - applyH(F2I, b.p).y)
    for (const { pl, p } of placed) {
      const foot = applyH(F2I, p)
      const a = applyH(F2I, { x: p.x, y: p.y - 0.5 })
      const b = applyH(F2I, { x: p.x, y: p.y + 0.5 })
      const s = Math.hypot(b.x - a.x, b.y - a.y)
      drawPlayer(foot, s, pl.team === 'O' ? OFF : pl.team === 'D' ? DEF : REF_KIT, pl.team === 'REF')
    }
    // sensor noise
    for (let i = 0; i < frame.length; i += 3) {
      const n = (rnd() - 0.5) * 6
      frame[i] = clamp(frame[i] + n, 0, 255); frame[i + 1] = clamp(frame[i + 1] + n, 0, 255); frame[i + 2] = clamp(frame[i + 2] + n, 0, 255)
    }
    await write(Buffer.from(frame))
    written++
    if (f % 6 === 0) gt.samples.push({ t: Math.round(t * 1000) / 1000, players: placed.map(({ pl, p }) => ({ gtId: pl.gtId, team: pl.team, pos: pl.pos, field: { x: +p.x.toFixed(3), y: +p.y.toFixed(3) } })) })
  }
}
ffmpeg.stdin.end()
await new Promise((r) => ffmpeg.on('close', r))

// Four landmark taps a coach could make: 30 & 50 yard lines x both hashes.
const fieldPts = [{ x: -HASH, y: 30 }, { x: HASH, y: 30 }, { x: -HASH, y: 50 }, { x: HASH, y: 50 }]
gt.calibration = { fieldPts, imagePts: fieldPts.map((p) => applyH(F2I, p)), labels: ['30 yd x far hash', '30 yd x near hash', '50 yd x far hash', '50 yd x near hash'] }
writeFileSync(join(here, 'synth-2plays.json'), JSON.stringify(gt))
console.log(`wrote ${written} frames (${gt.duration}s) + ground truth`)
