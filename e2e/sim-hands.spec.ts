import { expect, test, type Page } from '@playwright/test'

/**
 * 3D sim realism, measured on the rendered skeletons (dev lab page): the ball is in real hands through
 * the snap and the handoff, and blockers have their hands on the man. Saves close-up screenshots.
 * Distances are in yards (the sim's world unit).
 */
const POWER = 'off:i-right:Power:R'
const DEF = '43-over:c3s:none'

type V = [number, number, number]
async function open(page: Page, lib: string) {
  await page.goto(`/lab/sim3d.html?paused=1&lib=${encodeURIComponent(lib)}&def=${DEF}`)
  await page.waitForFunction(() => (window as never as { __sim3d?: { current?: { three?: unknown } } }).__sim3d?.current?.three, null, { timeout: 120_000 })
  await page.addStyleTag({ content: '.absolute:not(:has(canvas)){display:none!important}' })
}
async function at(page: Page, t: number, cam?: { pos: V; look: V }, solo?: number[]) {
  await page.evaluate(({ t, cam, solo }) => {
    const w = window as never as { __sim3d: { current: { setTime(t: number): void; setCamera(c: unknown): void } }; __simSolo?: number[] }
    w.__simSolo = solo
    if (cam) w.__sim3d.current.setCamera({ ...cam, fov: 30 })
    w.__sim3d.current.setTime(t)
  }, { t, cam, solo })
  await page.waitForTimeout(1200)
}
/** world positions of some bones of some players, and the ball (if the hands plan placed it) */
async function measure(page: Page, bones: [number, string][]) {
  return page.evaluate((bones) => {
    type B = { getWorldPosition(v: unknown): { x: number; y: number; z: number }; position: { clone(): unknown } }
    const w = window as never as { __players: { bones: Record<string, B> }[]; __ballPose: { on: boolean; m: { elements: number[] } } }
    const out = bones.map(([i, b]) => { const bone = w.__players[i].bones[b]; const v = bone.getWorldPosition(bone.position.clone()); return [v.x, v.y, v.z] })
    const e = w.__ballPose.m.elements
    return { pts: out as [number, number, number][], ball: w.__ballPose.on ? [e[12], e[13], e[14]] as [number, number, number] : null }
  }, bones)
}
const d = (a: V, b: V) => Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2])
async function events(page: Page) {
  return page.evaluate(() => {
    const s = (window as never as { __sim3d: { current: { sim: { events: { t: number; kind: string; a?: number; b?: number }[]; players: { pos: string; team: string }[] } } } }).__sim3d.current.sim
    return { ev: s.events.map((e) => ({ t: e.t, kind: e.kind, a: e.a ?? -1, b: e.b ?? -1 })), pos: s.players.map((p) => p.team + p.pos) }
  })
}

test('under-center snap, handoff mesh and blocks are hands-on', async ({ page }, info) => {
  test.setTimeout(240_000)
  await open(page, POWER)
  const { ev, pos } = await events(page)
  const C = pos.indexOf('OC'), QB = pos.indexOf('OQB')
  const give = ev.find((e) => e.kind === 'handoff')!
  const RB = give.b
  const shot = (name: string) => page.screenshot({ path: `docs/screenshots/sim-v3-${info.project.name}-${name}.png` })

  // pre-snap: the center's hand is on the ball, the QB's hands are under the center
  await at(page, -0.3, { pos: [-4.5, -0.9, 0.9], look: [0, -0.9, 0.6] }, [C, QB])
  let m = await measure(page, [[C, 'handR'], [QB, 'handL'], [QB, 'handR'], [C, 'hips']])
  expect(m.ball).not.toBeNull()
  expect(d(m.pts[0], m.ball!)).toBeLessThan(0.22) // wrist a palm's length above the ball
  expect(d(m.pts[1], m.pts[2])).toBeLessThan(0.2) // QB hands together
  expect(Math.hypot(m.pts[1][0] - m.pts[3][0], m.pts[1][2] - m.pts[3][2])).toBeLessThan(0.35) // under the center's seat
  await shot('1-presnap')

  // mid-snap: the ball is between the center and the QB, rising into his hands
  await at(page, 0.1, undefined, [C, QB])
  m = await measure(page, [[QB, 'handR']])
  expect(m.ball![1]).toBeGreaterThan(0.25)
  expect(d(m.pts[0], m.ball!)).toBeLessThan(0.45)
  await shot('2-snap')

  // the mesh: at the exchange the ball is in the back's belly with the QB's two hands on it
  const t1 = give.t + 0.22
  await at(page, t1 - 0.02, { pos: [6.5, -6.5, 1.3], look: [1.5, -5.5, 0.7] }, [QB, RB])
  m = await measure(page, [[QB, 'handL'], [QB, 'handR'], [RB, 'spine1']])
  expect(d(m.pts[0], m.ball!)).toBeLessThan(0.3)
  expect(d(m.pts[1], m.ball!)).toBeLessThan(0.3)
  expect(d(m.pts[2], m.ball!)).toBeLessThan(0.4)
  await shot('3-mesh')

  // blocks: the center and the tackle have their hands on their men
  const blk = ev.find((e) => e.kind === 'engage' && e.a === C)!
  await at(page, blk.t + 0.4, { pos: [-6, -1.5, 1.0], look: [0, 0, 0.7] }, [C, blk.b])
  m = await measure(page, [[C, 'handL'], [C, 'handR'], [blk.b, 'spine3']])
  expect(d(m.pts[0], m.pts[2])).toBeLessThan(0.5)
  expect(d(m.pts[1], m.pts[2])).toBeLessThan(0.5)
  await shot('4-block')

  // whole play from the default (close) camera, everyone on
  await page.evaluate(() => { (window as never as { __sim3d: { current: { setPreset(p: string): void } } }).__sim3d.current.setPreset('coach') })
  await at(page, t1 + 0.1, undefined, undefined)
  await shot('5-default-camera')
})

/** first time from t0 on when `who` holds the ball (sim holder channel) */
async function heldBy(page: Page, who: number, t0: number) {
  return page.evaluate(({ who, t0 }) => {
    const s = (window as never as { __sim3d: { current: { sim: { ball: Float32Array; tStart: number; dt: number; frameCount: number } } } }).__sim3d.current.sim
    for (let f = Math.max(0, Math.round((t0 - s.tStart) / s.dt)); f < s.frameCount; f++) if (s.ball[f * 5 + 3] === who) return s.tStart + f * s.dt
    return NaN
  }, { who, t0 })
}

test('toss, catch, pass breakup and interception: the ball goes hand to hand', async ({ page }, info) => {
  test.setTimeout(300_000)
  const shot = (name: string) => page.screenshot({ path: `docs/screenshots/sim-v3-${info.project.name}-${name}.png` })
  const hands = async (i: number) => { const m = await measure(page, [[i, 'handL'], [i, 'handR']]); return { m, near: m.ball ? Math.min(d(m.pts[0], m.ball), d(m.pts[1], m.ball)) : 99, both: m.ball ? Math.max(d(m.pts[0], m.ball), d(m.pts[1], m.ball)) : 99 } }

  // toss: the QB pitches it with both hands, the back catches it in his hands
  await open(page, 'off:i-right:Toss:R')
  let { ev } = await events(page)
  const pitch = ev.find((e) => e.kind === 'pitch')!
  const caught = await heldBy(page, pitch.b, pitch.t)
  await at(page, pitch.t - 0.03, { pos: [3, -15, 3], look: [1.5, -3, 0.8] }, [pitch.a, pitch.b])
  let h = await hands(pitch.a)
  expect(h.both).toBeLessThan(0.3) // both of the QB's hands on it as he lets it go
  await shot('6-toss-release')
  await at(page, caught - 0.02, { pos: [3, -15, 3], look: [2.5, -4, 0.8] }, [pitch.a, pitch.b])
  h = await hands(pitch.b)
  expect(h.both).toBeLessThan(0.3)
  await shot('7-toss-catch')

  // a deep ball caught in the hands
  await open(page, 'off:gun-doubles:Four Verts:R')
  ;({ ev } = await events(page))
  const c = ev.find((e) => e.kind === 'catch')!
  await at(page, c.t - 0.02, { pos: [19, 16, 1.8], look: [11.2, 15.5, 1.3] }, [c.a])
  h = await hands(c.a)
  expect(h.both).toBeLessThan(0.3)
  await shot('8-catch')

  // Dagger into Cover 3: the strong safety gets a hand on it
  await page.goto(`/lab/sim3d.html?paused=1&lib=${encodeURIComponent('off:gun-doubles:Dagger:R')}&def=43-over:c3s:none`)
  await page.waitForFunction(() => (window as never as { __sim3d?: { current?: { three?: unknown } } }).__sim3d?.current?.three, null, { timeout: 120_000 })
  await page.addStyleTag({ content: '.absolute:not(:has(canvas)){display:none!important}' })
  ;({ ev } = await events(page))
  const bu = ev.find((e) => e.kind === 'breakup')!
  expect(bu).toBeTruthy()
  await at(page, bu.t - 0.03, { pos: [19, 9, 2.2], look: [13.3, 14, 1.1] }, [bu.a, bu.b])
  h = await hands(bu.a)
  expect(h.near).toBeLessThan(0.3) // his hand is at the ball
  await shot('9-breakup')

  // Smash into 2-Man: the safety undercuts it and picks it off
  await page.goto(`/lab/sim3d.html?paused=1&lib=${encodeURIComponent('off:gun-trey-rt:Smash:R')}&def=43-over:c2m:none`)
  await page.waitForFunction(() => (window as never as { __sim3d?: { current?: { three?: unknown } } }).__sim3d?.current?.three, null, { timeout: 120_000 })
  await page.addStyleTag({ content: '.absolute:not(:has(canvas)){display:none!important}' })
  ;({ ev } = await events(page))
  const pick = ev.find((e) => e.kind === 'interception')!
  expect(pick).toBeTruthy()
  await at(page, pick.t - 0.02, { pos: [22, 9, 2.2], look: [15.8, 15.3, 1.1] }, [pick.a, pick.b])
  h = await hands(pick.a)
  expect(h.both).toBeLessThan(0.3)
  await shot('10-interception')
})
