#!/usr/bin/env node
/**
 * Headless end-to-end run of film-lab.html with Playwright + Chromium.
 *   node src/film/ai/labRun.mjs [--detector=blob|rfdetr] [--model=URL] [--isolate] [--shots=prefix] [--maxsec=N]
 * --isolate serves with COOP/COEP so ORT can use WASM threads.
 * Prints the harness metrics as JSON. Set CHROMIUM_PATH if Playwright's bundled browser is missing.
 */
import { chromium } from 'playwright'
import { createServer } from 'vite'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const root = resolve(dirname(fileURLToPath(import.meta.url)), '../../..')
const arg = (k, d) => process.argv.find((a) => a.startsWith(`--${k}=`))?.split('=').slice(1).join('=') ?? d
const has = (k) => process.argv.includes(`--${k}`)
const isolate = has('isolate')

const server = await createServer({
  root,
  logLevel: 'error',
  server: { port: 0, headers: isolate ? { 'Cross-Origin-Opener-Policy': 'same-origin', 'Cross-Origin-Embedder-Policy': 'require-corp' } : {}, fs: { allow: [root, ...(arg('allow') ? [arg('allow')] : [])] } },
})
await server.listen()
const base = server.resolvedUrls.local[0]
const params = new URLSearchParams({ auto: '1', detector: arg('detector', 'blob') })
for (const k of ['model', 'maxsec', 'fps', 'backend', 'whole', 'reader']) if (arg(k)) params.set(k, arg(k))
const browser = await chromium.launch({ executablePath: process.env.CHROMIUM_PATH || undefined })
const page = await browser.newPage({ viewport: { width: 1440, height: 1000 }, deviceScaleFactor: 2 })
const logs = []
page.on('console', (m) => logs.push(`[${m.type()}] ${m.text()}`))
page.on('pageerror', (e) => logs.push(`[pageerror] ${e.message}`))
await page.goto(`${base}lab/film-lab.html?${params}`)
const timeout = Number(arg('timeout', '900000'))
await page.waitForFunction(() => window.__filmLab?.metrics || window.__filmLab?.error, null, { timeout, polling: 500 })
const out = await page.evaluate(() => ({ metrics: window.__filmLab.metrics, error: window.__filmLab.error, wallMs: window.__filmLab.wallMs, isolated: crossOriginIsolated, gpu: 'gpu' in navigator, cores: navigator.hardwareConcurrency, ua: navigator.userAgent }))
const shots = arg('shots')
if (shots) {
  await page.waitForTimeout(600)
  await page.screenshot({ path: `${shots}-overview.png`, fullPage: true })
  // Scrub to mid-play of segment 1 and 2 for overlay shots.
  for (const [i, label] of [[0, 'play1'], [1, 'play2']]) {
    const btn = page.locator('aside button').nth(i)
    if (!(await btn.count())) continue
    await btn.click()
    const slider = page.locator('input[aria-label="frame"]')
    const max = Number(await slider.getAttribute('max'))
    await slider.fill(String(Math.round(max * 0.55)))
    await page.waitForTimeout(800)
    await page.screenshot({ path: `${shots}-${label}.png`, fullPage: true })
  }
}
console.log(JSON.stringify(out, null, 1))
if (has('logs')) console.log(logs.join('\n'))
await browser.close()
await server.close()
