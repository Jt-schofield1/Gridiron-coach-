import { readFileSync } from 'node:fs'
import { expect, test, type Page } from '@playwright/test'

const CLIP = 'src/film/ai/testdata/synth-2plays.mp4'
/** Where detector models come from: Hugging Face (stock tiers) and the app's own /models/ (the football Fast tier). */
const MODEL_HOSTS = /huggingface\.co|hf\.co|\/models\/[^/?]+\.onnx/
const gt = JSON.parse(readFileSync('src/film/ai/testdata/synth-2plays.json', 'utf8')) as {
  width: number; height: number; calibration: { imagePts: { x: number; y: number }[] }
}

async function onboard(page: Page) {
  await page.goto('/welcome')
  await page.getByPlaceholder('Coach Miller').fill('Dan Kowalski')
  await page.getByTestId('next').click()
  await page.getByPlaceholder('Lincoln High School').fill('Riverside High School')
  await page.getByPlaceholder('Eagles').fill('Hawks')
  await page.getByRole('button', { name: 'Varsity', exact: true }).click()
  for (let i = 0; i < 5; i++) await page.getByTestId('next').click()
  await page.getByTestId('enter').click({ timeout: 15000 })
}

/** Onboard, add the synthetic clip, and calibrate on its ground-truth landmarks. */
async function addFilmAndCalibrate(page: Page, shot: (n: string) => Promise<void>) {
  await page.getByRole('link', { name: 'Film' }).first().click()
  await expect(page.getByTestId('film-empty')).toBeVisible()
  await shot('01-empty')

  // Add the synthetic clip through the file input (iPad Safari path: copied into OPFS).
  await page.getByTestId('film-input').setInputFiles(CLIP)
  await page.getByRole('radio', { name: 'Scouting' }).click()
  await page.getByPlaceholder('Central Catholic').fill('Central Catholic')
  await shot('02-add')
  await page.getByTestId('save-film').click()
  await expect(page.getByTestId('breakdown-start')).toBeVisible()
  await expect(page.getByTestId('film-title')).toHaveText('vs Central Catholic')
  await shot('03-start')

  // Field setup: tap the four ground-truth landmarks (30 and 50 at far and near hash).
  await page.getByTestId('calibrate').click()
  const frame = page.getByTestId('calibration-frame')
  await expect(frame).toBeVisible()
  await page.waitForFunction(() => { const v = document.querySelector('[data-testid=calibration-frame] video') as HTMLVideoElement | null; return !!v && v.readyState >= 2 })
  const box = (await frame.boundingBox())!
  for (const p of gt.calibration.imagePts) {
    await page.mouse.click(box.x + (p.x / gt.width) * box.width, box.y + (p.y / gt.height) * box.height)
  }
  await expect(page.getByTestId('calibration-ok')).toBeVisible()
  // Hover shows the loupe for the screenshot.
  await page.mouse.move(box.x + (gt.calibration.imagePts[3].x / gt.width) * box.width + 3, box.y + (gt.calibration.imagePts[3].y / gt.height) * box.height)
  await shot('04-calibrate')
  await page.getByTestId('save-calibration').click()
  await expect(page.getByTestId('step-calibrate')).toContainText('Field map saved')
}

test('film room: add film, set up the field, break down, tag, telestrate, save to playbook, tendencies', async ({ page }, info) => {
  test.setTimeout(180_000)
  const shot = async (n: string) => { await page.waitForTimeout(700); await page.screenshot({ path: `docs/screenshots/film-room-${info.project.name}-${n}.png` }) }
  // Deterministic: block the model hosts so the built-in detector always runs (CI can reach Hugging Face,
  // and the Fast model is served by the app itself).
  await page.route(MODEL_HOSTS, (r) => r.abort())
  await onboard(page)
  await addFilmAndCalibrate(page, shot)

  // Break down. The model host is blocked, so the basic detector must kick in and say so.
  await page.getByTestId('break-down').click()
  await expect(page.getByTestId('breakdown-progress')).toBeVisible()
  await expect(page.getByTestId('basic-detector')).toBeVisible({ timeout: 20_000 })
  await page.waitForTimeout(1500)
  await shot('05-progress')
  await expect(page.getByTestId('review')).toBeVisible({ timeout: 150_000 })
  const rows = page.getByTestId('play-list').locator('li')
  await expect(rows).toHaveCount(2)

  // Tag play 1: keyboard on laptop, taps on iPad.
  const panel = page.getByTestId('tag-panel')
  await expect(panel.getByTestId('suggest-formation')).toContainText('Suggested')
  await panel.getByTestId('suggest-type').scrollIntoViewIfNeeded()
  await shot('06-suggestions')
  if (info.project.name === 'laptop') await page.keyboard.press('3')
  else await panel.getByRole('radio', { name: '3rd' }).click()
  await panel.getByRole('button', { name: '10', exact: true }).click()
  // The engine's guess (ground truth is Gun Trips Rt; the basic detector can miss on small frames).
  const suggested = (await panel.getByTestId('suggest-formation').locator('b').textContent())!.trim()
  await panel.getByTestId('suggest-formation').getByRole('button', { name: 'Confirm' }).click()
  await panel.getByTestId('suggest-type').getByRole('button', { name: 'Confirm' }).click()
  await panel.getByTestId('suggest-hash').getByRole('button', { name: 'Confirm' }).click()
  for (let i = 0; i < 3; i++) await panel.getByRole('button', { name: 'More yards gained' }).click()
  await expect(page.getByTestId('play-row-1')).toContainText('3rd & 10')
  await expect(page.getByTestId('play-row-1')).toContainText('+3')

  // Telestrate an arrow on the paused frame.
  await page.getByTestId('draw-toggle').click()
  const tele = (await page.getByTestId('telestrator').boundingBox())!
  await page.mouse.move(tele.x + tele.width * 0.3, tele.y + tele.height * 0.6)
  await page.mouse.down()
  for (let i = 1; i <= 10; i++) await page.mouse.move(tele.x + tele.width * (0.3 + i * 0.03), tele.y + tele.height * (0.6 - i * 0.025))
  await page.mouse.up()
  await expect(page.getByTestId('telestrator').locator('[data-stroke=arrow]')).toHaveCount(1)
  await page.getByTestId('review').locator('> div').first().evaluate((el) => el.scrollTo(0, 0))
  await shot('07-review')

  // Save the rebuilt play to the playbook.
  await page.getByTestId('save-to-playbook').click()
  await expect(page.getByRole('status')).toContainText('Saved to playbook')
  await page.getByTestId('draw-toggle').click()

  // Next play carries down & distance forward (3rd & 10, +3 -> 4th & 7).
  if (info.project.name === 'laptop') await page.keyboard.press('k')
  else await page.getByRole('button', { name: 'Next play' }).click()
  await expect(page.getByTestId('play-row-2')).toContainText('4th & 7')
  await page.getByTestId('tag-panel').getByTestId('suggest-type').getByRole('button', { name: 'Confirm' }).click()

  // Tendencies sheet for the opponent.
  await page.getByRole('button', { name: 'Tendencies' }).click()
  await expect(page.getByTestId('tendencies')).toBeVisible()
  await expect(page.getByTestId('tend-dd')).toContainText('3rd & long')
  await expect(page.getByTestId('tend-formation')).toContainText(suggested)
  await shot('08-tendencies')

  // Library row and the from-film play in the playbook.
  await page.getByRole('button', { name: 'Film room' }).click()
  await expect(page.getByTestId('film-list')).toContainText('vs Central Catholic')
  await shot('09-library')
  await page.getByRole('link', { name: 'Playbook' }).first().click()
  await expect(page.getByText(`Central Catholic ${suggested}`, { exact: false }).first()).toBeVisible()
})

test('film room: drag and drop a video onto the library (laptop)', async ({ page }, info) => {
  test.skip(info.project.name !== 'laptop', 'drag and drop is a laptop gesture')
  await onboard(page)
  await page.getByRole('link', { name: 'Film' }).first().click()
  await expect(page.getByTestId('film-empty')).toBeVisible()
  const b64 = readFileSync(CLIP).toString('base64')
  const dt = await page.evaluateHandle((data) => {
    const bytes = Uint8Array.from(atob(data), (c) => c.charCodeAt(0))
    const d = new DataTransfer()
    d.items.add(new File([bytes], 'week9-practice.mp4', { type: 'video/mp4' }))
    return d
  }, b64)
  await page.dispatchEvent('[data-testid=film-empty]', 'dragover', { dataTransfer: dt })
  await expect(page.getByText('Drop to add film')).toBeVisible()
  await page.dispatchEvent('[data-testid=film-empty]', 'drop', { dataTransfer: dt })
  await expect(page.getByRole('dialog', { name: 'Add film' })).toContainText('week9-practice.mp4')
  await page.getByRole('radio', { name: 'Practice' }).click()
  await page.getByTestId('save-film').click()
  await expect(page.getByTestId('film-title')).toHaveText(/Practice/)
})

test('film room: player detector picker (Auto / Fast / Balanced / Accurate)', async ({ page }, info) => {
  await page.route(MODEL_HOSTS, (r) => r.abort())
  await onboard(page)
  await page.getByRole('link', { name: 'Film' }).first().click()
  await page.getByTestId('film-input').setInputFiles(CLIP)
  await page.getByTestId('save-film').click()
  const picker = page.getByTestId('detector-picker')
  await expect(picker.getByRole('radio', { name: 'Auto' })).toHaveAttribute('aria-checked', 'true')
  // iPad always gets Fast; a laptop gets Balanced only when the browser exposes a WebGPU adapter.
  await expect(page.getByTestId('detector-tier')).toContainText(info.project.name === 'ipad' ? /Auto picks Fast on a tablet/ : /Auto picks (Fast|Balanced)/)
  await expect(page.getByTestId('detector-cache')).toContainText('Downloads once')
  await picker.getByRole('radio', { name: 'Fast' }).click()
  await expect(page.getByTestId('detector-tier')).toHaveText('RF-DETR Nano, football, 34 MB.')
  await expect(page.getByTestId('detector-cache')).toContainText('Downloads once (34 MB)')
  await picker.getByRole('radio', { name: 'Accurate' }).click()
  await expect(page.getByTestId('detector-tier')).toHaveText('RF-DETR Medium, 121 MB.')
  if (info.project.name === 'ipad') await expect(picker.getByRole('note')).toContainText('tablet')
  await page.waitForTimeout(700) // let the slanted pill finish sliding
  await page.screenshot({ path: `docs/screenshots/film-room-${info.project.name}-detector-picker.png` })
  // The choice is remembered.
  await page.reload()
  await expect(page.getByTestId('detector-picker').getByRole('radio', { name: 'Accurate' })).toHaveAttribute('aria-checked', 'true')
  // Model host blocked and nothing stored: the breakdown says so and uses the basic detector.
  await page.getByTestId('break-down').click()
  await expect(page.getByTestId('basic-detector')).toBeVisible({ timeout: 20_000 })
  await page.getByRole('button', { name: 'Stop' }).click()
})

// Opt-in (REAL_MODEL=1): a real RF-DETR model from Hugging Face, run in the browser (WASM on CI
// runners, which have no GPU). REAL_MODEL_TIER=fast|balanced|accurate picks the tier through the
// film-room picker, exactly as a coach would.
test('film room: breakdown with the real AI model', async ({ page }, info) => {
  test.skip(!process.env.REAL_MODEL || info.project.name !== 'laptop', 'needs REAL_MODEL=1 (and network access to huggingface.co for Balanced/Accurate)')
  test.setTimeout(1_500_000)
  const tier = process.env.REAL_MODEL_TIER ?? 'fast'
  const label = { fast: 'Fast', balanced: 'Balanced', accurate: 'Accurate' }[tier]!
  const shot = async (n: string) => { await page.waitForTimeout(700); await page.screenshot({ path: `docs/screenshots/film-room-model-${tier}-${n}.png` }) }
  const log: string[] = []
  page.on('console', (m) => log.push(`[${m.type()}] ${m.text()}`))
  await onboard(page)
  await addFilmAndCalibrate(page, async () => {})
  await page.getByTestId('detector-picker').getByRole('radio', { name: label }).click()
  await expect(page.getByTestId('detector-cache')).toContainText('Downloads once')
  const t0 = Date.now()
  await page.getByTestId('break-down').click()
  await expect(page.getByTestId('breakdown-progress')).toBeVisible()
  await expect(page.getByTestId('model-status')).toContainText(label)
  await expect(page.getByTestId('review')).toBeVisible({ timeout: 1_440_000 })
  await expect(page.getByTestId('basic-detector')).toHaveCount(0)
  await expect(page.getByTestId('play-list').locator('li')).not.toHaveCount(0)
  const analysis = await page.evaluate(() => new Promise<unknown>((resolve, reject) => {
    const req = indexedDB.open('gridiron')
    req.onerror = () => reject(req.error)
    req.onsuccess = () => {
      const all = req.result.transaction('films').objectStore('films').getAll()
      all.onsuccess = () => resolve((all.result as { analysis?: unknown }[])[0]?.analysis)
    }
  }))
  console.log(`REAL_MODEL ${JSON.stringify({ tier, seconds: Math.round((Date.now() - t0) / 1000), analysis })}`)
  expect(analysis).toMatchObject({ tier, basic: false })
  console.log('plays:', await page.getByTestId('play-list').locator('li').allInnerTexts())
  console.log(log.filter((l) => /model|onnx|webgpu|wasm|detector/i.test(l)).slice(0, 20).join('\n'))
  await shot('review')

  // The model is now stored: the picker says so, and a re-run loads it from the cache with the host blocked.
  await page.getByTestId('detector-settings').click()
  await expect(page.getByTestId('detector-cache')).toContainText('Downloaded, works offline')
  await page.route(MODEL_HOSTS, (r) => r.abort())
  await page.getByRole('dialog').getByRole('button', { name: 'Run again' }).click()
  await expect(page.getByTestId('model-status')).toContainText(label)
  await expect(page.getByTestId('basic-detector')).toHaveCount(0)
})
