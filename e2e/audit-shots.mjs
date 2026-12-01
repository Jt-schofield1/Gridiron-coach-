// Shell, Home and Settings screenshots at the target sizes, plus a check that the active
// nav slab keeps its slant after navigating. Needs the dev server:
//   npx vite --port 5321 &  BASE_URL=http://localhost:5321 node e2e/audit-shots.mjs
import { chromium } from 'playwright'
import { mkdirSync } from 'node:fs'

const BASE = process.env.BASE_URL ?? 'http://localhost:5321'
const OUT = 'docs/screenshots'
mkdirSync(OUT, { recursive: true })
const executablePath = process.env.CHROMIUM_PATH ?? (process.env.PW_DEFAULT ? undefined : '/opt/pw-browsers/chromium-1243/chrome-linux64/chrome')
const browser = await chromium.launch({ executablePath })
const errors = []

const SIZES = {
  'ipad-portrait': { width: 834, height: 1194, hasTouch: true },
  'ipad-landscape': { width: 1194, height: 834, hasTouch: true },
  laptop: { width: 1440, height: 900 },
}

async function onboard(page, { roster = true } = {}) {
  await page.goto(`${BASE}/welcome`)
  await page.getByPlaceholder('Coach Miller').fill('Dan Kowalski')
  await page.getByRole('button', { name: 'Install plays faster' }).click()
  await page.getByRole('button', { name: 'Save time on film' }).click()
  await page.getByTestId('next').click()
  await page.getByPlaceholder('Lincoln High School').fill('Riverside High School')
  await page.getByPlaceholder('Eagles').fill('Hawks')
  await page.getByRole('button', { name: 'Varsity', exact: true }).click()
  await page.getByTestId('next').click()
  await page.getByRole('button', { name: 'Crimson & Gold' }).click()
  for (let i = 0; i < 3; i++) await page.getByTestId('next').click()
  if (roster) await page.getByRole('button', { name: 'Try a sample roster' }).click()
  await page.getByTestId('next').click()
  await page.getByTestId('enter').click({ timeout: 15000 })
  await page.getByRole('heading', { name: /Coach Kowalski/ }).waitFor()
}

async function ctxFor(size, state) {
  const { width, height, hasTouch } = SIZES[size]
  const ctx = await browser.newContext({ viewport: { width, height }, deviceScaleFactor: 2, hasTouch: !!hasTouch, storageState: state })
  const page = await ctx.newPage()
  page.on('pageerror', (e) => errors.push(String(e)))
  page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()) })
  return { ctx, page }
}
const shot = async (page, name) => { await page.waitForTimeout(700); await page.screenshot({ path: `${OUT}/${name}.png` }); console.log('wrote', name) }

// One onboarded program, shared by every size via storage state (IndexedDB included).
const seed = await ctxFor('laptop')
await onboard(seed.page)
// Mark a few players hurt so Home shows the injury banner with "and N more".
await seed.page.evaluate(async () => {
  const open = indexedDB.open('gridiron')
  const dbh = await new Promise((r) => { open.onsuccess = () => r(open.result) })
  const tx = dbh.transaction('players', 'readwrite')
  const store = tx.objectStore('players')
  const all = await new Promise((r) => { const q = store.getAll(); q.onsuccess = () => r(q.result) })
  all.slice(0, 5).forEach((p, i) => store.put({ ...p, status: i % 2 ? 'limited' : 'injured' }))
  await new Promise((r) => { tx.oncomplete = r })
})
const state = await seed.ctx.storageState({ indexedDB: true })
await seed.ctx.close()

for (const size of Object.keys(SIZES)) {
  const { ctx, page } = await ctxFor(size, state)
  const pre = size === 'ipad-landscape' ? 'audit-shell-ipad-landscape' : `audit-shell-${size}`
  await page.goto(`${BASE}/`)
  await page.getByRole('heading', { name: /Coach Kowalski/ }).waitFor()
  await shot(page, `${pre}-home`)
  const nav = page.getByRole('navigation', { name: 'Main' }).first()
  await nav.getByRole('link', { name: 'Roster' }).click()
  await shot(page, `${pre}-roster`)
  await nav.getByRole('link', { name: 'Depth' }).click()
  await nav.getByRole('link', { name: 'Settings' }).click()
  await page.getByRole('heading', { name: 'Settings', level: 1 }).waitFor()
  await page.waitForTimeout(600)
  // The slab must still be slanted after several layout animations.
  const tf = await page.locator('nav[aria-label="Main"] a[aria-current="page"] > span').first().evaluate((el) => getComputedStyle(el).transform)
  console.log(size, 'active slab transform after navigating:', tf)
  await shot(page, size === 'laptop' ? 'settings-laptop' : size === 'ipad-portrait' ? 'settings-ipad-portrait' : 'settings-ipad-landscape')
  if (size === 'laptop') {
    console.log('title:', await page.title())
    // Keyboard focus on the active item.
    await page.locator('nav[aria-label="Main"] a[aria-current="page"]').first().focus()
    await page.keyboard.press('Shift+Tab'); await page.keyboard.press('Tab'); await page.waitForTimeout(250)
    await page.screenshot({ path: `${OUT}/audit-shell-laptop-focus.png`, clip: { x: 0, y: 620, width: 300, height: 280 } })
    // Dark mode + colors section.
    await page.getByRole('radio', { name: 'Dark, for night games' }).click()
    await page.getByRole('heading', { name: 'Team colors' }).scrollIntoViewIfNeeded()
    await shot(page, 'settings-dark')
    await page.locator('nav[aria-label="Main"] a[aria-current="page"]').first().focus()
    await page.keyboard.press('Shift+Tab'); await page.keyboard.press('Tab'); await page.waitForTimeout(250)
    await page.screenshot({ path: `${OUT}/audit-shell-laptop-focus-dark.png`, clip: { x: 0, y: 620, width: 300, height: 280 } })
    await page.getByRole('radio', { name: 'Light' }).click()
    await page.getByRole('button', { name: 'Start over' }).click()
    await page.getByRole('alertdialog').scrollIntoViewIfNeeded()
    await shot(page, 'settings-start-over')
  }
  if (size === 'ipad-portrait') {
    await nav.getByRole('link', { name: 'Home' }).click()
    await page.getByRole('heading', { name: /Coach Kowalski/ }).waitFor()
    await page.mouse.wheel(0, 600)
    await shot(page, `${pre}-home-scrolled`)
  }
  await ctx.close()
}

// Empty program (roster skipped): Home leads with the next step.
for (const size of ['laptop', 'ipad-portrait']) {
  const { ctx, page } = await ctxFor(size)
  await onboard(page, { roster: false })
  await page.waitForTimeout(500)
  await shot(page, `audit-shell-${size}-home-empty`)
  await ctx.close()
}

console.log(errors.length ? 'ERRORS:\n' + [...new Set(errors)].join('\n') : 'no console errors')
await browser.close()
