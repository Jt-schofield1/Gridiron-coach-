// Visual check + doc screenshots for the 3D sim v2 (characters, line play, defense picker).
// Needs the dev server:  npx vite --port 5341 &  node e2e/sim-v2-shots.mjs [shot ...]
// Headless Chromium renders WebGL in software (slow): every shot seeks the sim to a moment
// instead of playing in real time. Draw calls / triangles are logged per shot.
import { chromium } from 'playwright'
import { mkdirSync } from 'node:fs'

const BASE = process.env.BASE_URL ?? 'http://localhost:5341'
const OUT = process.env.OUT ?? 'docs/screenshots'
mkdirSync(OUT, { recursive: true })
const executablePath = process.env.CHROMIUM_PATH ?? '/opt/pw-browsers/chromium-1243/chrome-linux64/chrome'
const only = process.argv.slice(2)

const browser = await chromium.launch({ executablePath, args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'] })
const errors = []

async function open(query, viewport = { width: 1440, height: 900 }) {
  const ctx = await browser.newContext({ viewport, deviceScaleFactor: 2 })
  const page = await ctx.newPage()
  page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()) })
  page.on('pageerror', (e) => errors.push(String(e) + ' ' + (e.stack ?? '').split('\n').slice(3, 12).join(' | ')))
  await page.goto(`${BASE}/sim3d.html?paused=1&${query}`)
  await page.waitForFunction(() => window.__sim3d?.current?.three, null, { timeout: 120000 })
  await page.waitForTimeout(1500)
  return { page, ctx }
}

/** seek, optionally place a free camera (yards, sim coordinates: x lateral, y downfield, h up) */
async function frame(page, { t, preset, cam, look, select }) {
  await page.evaluate(({ t, preset, cam, look, select }) => {
    const api = window.__sim3d.current
    if (select !== undefined) api.select(typeof select === 'string' ? api.findPlayer(select) : select)
    if (cam) api.setCamera({ pos: cam, look, fov: 30 })
    else api.setPreset(preset ?? 'broadcast')
    api.setTime(t)
  }, { t, preset, cam, look, select })
  await page.waitForTimeout(800)
  await page.waitForTimeout(2500)
  return page.evaluate(() => {
    const i = window.__sim3d.current.three.gl.info
    return { calls: i.render.calls, triangles: i.render.triangles }
  })
}

const shots = {
  async stance() {
    const { page, ctx } = await open('play=0')
    const info = await frame(page, { t: -0.6, cam: [9, -7, 2.2], look: [0, -1.5, 0.9] })
    await page.screenshot({ path: `${OUT}/sim-v2-stance.png` })
    console.log('stance', info)
    const info2 = await frame(page, { t: -0.6, cam: [-4, 5, 1.6], look: [0, 0.5, 0.8] })
    await page.screenshot({ path: `${OUT}/sim-v2-stance-front.png` })
    console.log('stance-front', info2)
    await ctx.close()
  },
  async run() {
    const { page, ctx } = await open('play=1')
    const info = await frame(page, { t: 1.0, cam: [-9, 6, 2.0], look: [-17, 4, 1] })
    await page.screenshot({ path: `${OUT}/sim-v2-run.png` })
    console.log('run', info)
    await ctx.close()
  },
  async broadcast() {
    const { page, ctx } = await open('play=0')
    const info = await frame(page, { t: 0.9, preset: 'broadcast' })
    await page.screenshot({ path: `${OUT}/sim-v2-broadcast.png` })
    console.log('broadcast', info)
    await ctx.close()
  },
}

for (const [name, fn] of Object.entries(shots)) {
  if (only.length && !only.includes(name)) continue
  await fn()
}
await browser.close()
if (errors.length) { console.log('ERRORS:\n' + errors.slice(0, 10).join('\n')); process.exitCode = 1 }
