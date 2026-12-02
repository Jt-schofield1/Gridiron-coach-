// Visual check + doc screenshots for the playbook. Needs the dev server:
//   npx vite --port 5179 &  node e2e/screenshots.mjs
import { chromium } from 'playwright'
import { mkdirSync } from 'node:fs'

const BASE = process.env.BASE_URL ?? 'http://localhost:5179'
const OUT = 'docs/screenshots'
mkdirSync(OUT, { recursive: true })
const executablePath = process.env.CHROMIUM_PATH ?? (process.env.PW_DEFAULT ? undefined : '/opt/pw-browsers/chromium-1243/chrome-linux64/chrome')

const browser = await chromium.launch({ executablePath })
const ctx = await browser.newContext({ viewport: { width: 1180, height: 820 }, deviceScaleFactor: 2 })
const page = await ctx.newPage()
const errors = []
page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()) })
page.on('pageerror', (e) => errors.push(String(e)))

const mode = process.env.MODE ?? 'light'
await page.goto(`${BASE}/lab/playbook.html?reset=1&mode=${mode}`)
await page.getByTestId('play-grid').waitFor()
await page.waitForTimeout(600)
await page.screenshot({ path: `${OUT}/playbook-grid${mode === 'dark' ? '-dark' : ''}.png` })

// Editor on a drawn play.
await page.getByText('I Rt Z Short 26 Power', { exact: true }).click()
await page.getByTestId('play-editor').waitFor()
await page.waitForTimeout(400)
// Draw an extra route for X with the mouse: drag from the X glyph.
const field = page.getByTestId('field')
const toScreen = async (x, y) => field.evaluate((svg, [x, y]) => {
  const p = new DOMPoint(x, -y).matrixTransform(svg.getScreenCTM())
  return { x: p.x, y: p.y }
}, [x, y])
await page.locator('[data-tool="route"]').click()
const a = await toScreen(-18, -1), b = await toScreen(-18, 8), c = await toScreen(-23, 13)
await page.mouse.move(a.x, a.y)
await page.mouse.down()
for (let i = 1; i <= 10; i++) await page.mouse.move(a.x + (b.x - a.x) * i / 10, a.y + (b.y - a.y) * i / 10)
for (let i = 1; i <= 8; i++) await page.mouse.move(b.x + (c.x - b.x) * i / 8, b.y + (c.y - b.y) * i / 8)
await page.mouse.up()
await page.locator('[data-tool="select"]').click()
// select the RB to show handles + inspector
const rb = await toScreen(0, -7)
await page.mouse.click(rb.x, rb.y)
await page.waitForTimeout(500)
await page.screenshot({ path: `${OUT}/playbook-editor${mode === 'dark' ? '-dark' : ''}.png` })

// Animate and freeze mid-play.
await page.getByTestId('animate').click()
await page.waitForTimeout(300)
await page.getByTestId('animate').click() // pause
await page.getByLabel('Play time').fill('1.6')
await page.waitForTimeout(400)
await page.screenshot({ path: `${OUT}/playbook-animate${mode === 'dark' ? '-dark' : ''}.png` })

// Export sheet.
await page.keyboard.press('Escape')
await page.getByRole('button', { name: 'Back to playbook' }).click()
await page.getByRole('button', { name: 'Print', exact: true }).click()
await page.waitForTimeout(500)
await page.screenshot({ path: `${OUT}/playbook-export-sheet.png` })

// PDFs rendered with pdf.js.
for (const kind of ['wristband', 'callsheet']) {
  const p2 = await ctx.newPage()
  p2.on('pageerror', (e) => errors.push(String(e)))
  await p2.goto(`${BASE}/lab/playbook.html?pdf=${kind}`)
  await p2.locator('img[data-page="1"]').waitFor({ timeout: 60000 })
  const n = await p2.locator('img[data-page]').count()
  await p2.locator('img[data-page="1"]').screenshot({ path: `${OUT}/playbook-${kind}-pdf.png` })
  if (kind === 'wristband' && n > 1) await p2.locator(`img[data-page="${n}"]`).screenshot({ path: `${OUT}/playbook-coachsheet-pdf.png` })
  console.log(kind, 'pages', n)
  await p2.close()
}

// iPad portrait grid.
const portrait = await browser.newContext({ viewport: { width: 820, height: 1180 }, deviceScaleFactor: 2, hasTouch: true })
const pp = await portrait.newPage()
await pp.goto(`${BASE}/lab/playbook.html?mode=${mode}`)
await pp.getByTestId('play-grid').waitFor()
await pp.getByText('Gun Doubles Mesh', { exact: true }).click()
await pp.waitForTimeout(600)
await pp.screenshot({ path: `${OUT}/playbook-editor-portrait.png` })

console.log(errors.length ? 'ERRORS:\n' + errors.join('\n') : 'no console errors')
await browser.close()
