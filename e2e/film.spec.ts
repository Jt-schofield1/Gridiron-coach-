import { readFileSync } from 'node:fs'
import { expect, test, type Page } from '@playwright/test'
import { applyH, invertH, type H3 } from '../src/film/ai/homography'
import { addFilm, CLIP } from './filmHelpers'

/** Where detector models come from: Hugging Face (stock tiers) and the app's own /models/ (the football Fast tier). */
const MODEL_HOSTS = /huggingface\.co|hf\.co|\/models\/[^/?]+\.onnx/

const gt = JSON.parse(readFileSync('src/film/ai/testdata/synth-2plays.json', 'utf8')) as {
  width: number; height: number; fieldToImage: H3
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

type StoredPlay = { index: number; segment: { snapTime: number }; field?: { keys: { t: number; h: number[]; c: number }[]; confidence: number; manual?: boolean }; trace?: { frameSize: { width: number; height: number } } }
const storedPlays = (page: Page) => page.evaluate(() => new Promise<StoredPlay[]>((resolve, reject) => {
  const req = indexedDB.open('gridiron')
  req.onerror = () => reject(req.error)
  req.onsuccess = () => {
    const all = req.result.transaction('filmPlays').objectStore('filmPlays').getAll()
    all.onsuccess = () => resolve((all.result as StoredPlay[]).sort((a, b) => a.index - b.index))
  }
}))

/** Field error (yards) of an automatic fit against the clip's ground truth, up to the 5-yard numbering. */
function fieldErrorYd(h: number[], frame: { width: number; height: number }) {
  const ti = invertH(gt.fieldToImage)
  const errs: number[] = []
  for (let v = 0.25; v < 0.95; v += 0.1)
    for (let u = 0.1; u < 0.95; u += 0.1) {
      const img = { x: u * gt.width, y: v * gt.height }
      const t = applyH(ti, img)
      if (Math.abs(t.x) > 26 || t.y < 0 || t.y > 100) continue
      const e = applyH(h as H3, { x: (img.x * frame.width) / gt.width, y: (img.y * frame.height) / gt.height })
      errs.push({ x: t.x - e.x, y: t.y - e.y } as never)
    }
  const pts = errs as unknown as { x: number; y: number }[]
  const k = Math.round(pts.reduce((s, p) => s + p.y, 0) / pts.length / 5) * 5
  const d = pts.map((p) => Math.hypot(p.x, p.y - k))
  return d.reduce((a, b) => a + b, 0) / d.length
}

test('film room: drop in a video and get suggestions with no field setup', async ({ page }, info) => {
  test.setTimeout(240_000)
  const proj = info.project.name
  const shot = async (n: string) => { await page.waitForTimeout(700); await page.screenshot({ path: `docs/screenshots/film-auto-${proj}-${n}.png` }) }
  // Deterministic: block the model host so the built-in detector always runs (CI can reach Hugging Face).
  await page.route(MODEL_HOSTS, (r) => r.abort())
  await onboard(page)
  await page.getByRole('link', { name: 'Film' }).first().click()
  await expect(page.getByTestId('film-empty')).toBeVisible()
  await shot('01-empty')

  // One step: pick the file (iPad Safari path: copied into OPFS). No dialog, no field setup.
  await page.getByTestId('film-input').setInputFiles(CLIP)
  const row = page.getByTestId('film-row').first()
  await expect(row).toBeVisible({ timeout: 20_000 })
  await expect(page.getByRole('dialog')).toHaveCount(0)
  await expect(row).toContainText(/Breaking down|Opening|Loading|Finding|Tracking|Waiting/)
  await page.waitForTimeout(1500)
  await shot('02-library-working')

  // Keep working: open the film while it runs.
  await row.click()
  await expect(page.getByTestId('breakdown-progress')).toBeVisible()
  await expect(page.getByTestId('basic-detector')).toBeVisible({ timeout: 20_000 })
  await expect(page.getByTestId('breakdown-progress')).toContainText('Lining up the field')
  await page.waitForTimeout(1500)
  await shot('03-progress')

  await expect(page.getByTestId('review')).toBeVisible({ timeout: 200_000 })
  await expect(page.getByTestId('play-list').locator('li')).toHaveCount(2)
  await expect(page.getByTestId('field-found')).toContainText('every play')

  // The automatic fit matches the clip's true field (the clip was rendered from a known camera).
  const stored = await storedPlays(page)
  expect(stored).toHaveLength(2)
  for (const p of stored) {
    expect(p.field?.confidence ?? 0).toBeGreaterThan(0.5)
    const key = p.field!.keys.reduce((a, b) => (Math.abs(b.t - p.segment.snapTime) < Math.abs(a.t - p.segment.snapTime) ? b : a))
    const err = fieldErrorYd(key.h, p.trace!.frameSize)
    console.log(`play ${p.index + 1}: auto field confidence ${p.field!.confidence}, mean error ${err.toFixed(3)} yd at the snap`)
    expect(err).toBeLessThan(0.5)
  }

  // Suggestions are there without any calibration.
  const panel = page.getByTestId('tag-panel')
  await expect(panel.getByTestId('field-status')).toHaveAttribute('data-field', 'found')
  await expect(panel.getByTestId('suggest-formation')).toContainText('Suggested')
  await expect(panel.getByTestId('suggest-hash')).toContainText('Suggested')
  await panel.getByTestId('suggest-type').scrollIntoViewIfNeeded()
  await shot('04-suggestions')

  // Name it afterwards (it was guessed from the file name).
  await page.getByTestId('edit-details').click()
  const sheet = page.getByRole('dialog', { name: 'Film details' })
  await sheet.getByRole('radio', { name: 'Scouting' }).click()
  await sheet.getByPlaceholder('Central Catholic').fill('Central Catholic')
  await page.getByTestId('save-details').click()
  await expect(page.getByTestId('film-title')).toHaveText('vs Central Catholic')

  // Tag play 1: keyboard on laptop, taps on iPad.
  if (proj === 'laptop') await page.keyboard.press('3')
  else await panel.getByRole('radio', { name: '3rd' }).click()
  await panel.getByRole('button', { name: '10', exact: true }).click()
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
  await shot('05-review')

  // Save the rebuilt play to the playbook.
  await page.getByTestId('save-to-playbook').click()
  await expect(page.getByRole('status')).toContainText('Saved to playbook')
  await page.getByTestId('draw-toggle').click()

  // The fallback: check the field on a play. Handles sit on the automatic fit; drag one off and snap it back.
  await panel.getByTestId('adjust-field').click()
  await expect(page.getByTestId('field-adjust')).toBeVisible()
  await page.waitForFunction(() => { const v = document.querySelector('[data-testid=field-frame] video') as HTMLVideoElement | null; return !!v && v.readyState >= 2 })
  const frame = (await page.getByTestId('field-frame').boundingBox())!
  const handle = (await page.locator('[data-handle="0"]').boundingBox())!
  const hx = handle.x + handle.width / 2, hy = handle.y + handle.height / 2
  await page.mouse.move(hx, hy)
  await page.mouse.down()
  await page.mouse.move(hx + frame.width * 0.02, hy + frame.height * 0.02, { steps: 6 })
  await page.mouse.up()
  await page.getByTestId('snap-field').click()
  await expect(page.getByRole('status').filter({ hasText: 'Snapped onto the painted lines' })).toBeVisible()
  await shot('06-adjust')
  await page.getByTestId('save-field').click()
  await expect(page.getByTestId('review')).toBeVisible()
  await expect(page.getByTestId('tag-panel').getByTestId('field-status')).toHaveAttribute('data-field', 'manual')

  // Next play carries down & distance forward (3rd & 10, +3 -> 4th & 7).
  if (proj === 'laptop') await page.keyboard.press('k')
  else await page.getByRole('button', { name: 'Next play' }).click()
  await expect(page.getByTestId('play-row-2')).toContainText('4th & 7')
  await page.getByTestId('tag-panel').getByTestId('suggest-type').getByRole('button', { name: 'Confirm' }).click()

  // Tendencies sheet for the opponent.
  await page.getByRole('button', { name: 'Tendencies' }).click()
  await expect(page.getByTestId('tendencies')).toBeVisible()
  await expect(page.getByTestId('tend-dd')).toContainText('3rd & long')
  await expect(page.getByTestId('tend-formation')).toContainText(suggested)

  // Library row and the from-film play in the playbook.
  await page.getByRole('button', { name: 'Film room' }).click()
  await expect(page.getByTestId('film-list')).toContainText('vs Central Catholic')
  await expect(page.getByTestId('film-list')).toContainText('All plays tagged')
  await shot('07-library-done')
  await page.getByRole('link', { name: 'Playbook' }).first().click()
  await expect(page.getByText(`Central Catholic ${suggested}`, { exact: false }).first()).toBeVisible()
})

test('film room: drop several files at once; duplicates and non-videos are explained (Finder, or Files in iPad split view)', async ({ page }, info) => {
  test.setTimeout(120_000)
  await page.route(MODEL_HOSTS, (r) => r.abort())
  await onboard(page)
  await page.getByRole('link', { name: 'Film' }).first().click()
  await expect(page.getByTestId('film-empty')).toBeVisible()
  const b64 = readFileSync(CLIP).toString('base64')
  const dt = await page.evaluateHandle((data) => {
    const bytes = Uint8Array.from(atob(data), (c) => c.charCodeAt(0))
    const d = new DataTransfer()
    d.items.add(new File([bytes], 'week9-practice.mp4', { type: 'video/mp4' }))
    d.items.add(new File([bytes], 'week9-practice.mp4', { type: 'video/mp4' }))
    d.items.add(new File(['not a video'], 'roster.txt', { type: 'text/plain' }))
    return d
  }, b64)
  await page.dispatchEvent('[data-testid=film-empty]', 'dragover', { dataTransfer: dt })
  await expect(page.getByText('Drop to add film')).toBeVisible()
  await page.dispatchEvent('[data-testid=film-empty]', 'drop', { dataTransfer: dt })
  // One film added (its type guessed from the name), the duplicate and the text file explained.
  await expect(page.getByTestId('film-row')).toHaveCount(1, { timeout: 20_000 })
  await expect(page.getByTestId('film-row')).toContainText('Practice')
  const skipped = page.getByTestId('film-skipped')
  await expect(skipped).toContainText('week9-practice.mp4 is already in the film room')
  await expect(skipped).toContainText('roster.txt isn’t a video')
  await page.waitForTimeout(800)
  await page.screenshot({ path: `docs/screenshots/film-auto-${info.project.name}-08-multi-drop.png` })

  // Survives a reload: the breakdown picks itself back up and finishes.
  await page.reload()
  await expect(page.getByTestId('film-row')).toContainText(/Breaking down|Opening|Loading|Finding|Tracking|Waiting/, { timeout: 20_000 })
  await page.getByTestId('film-row').click()
  await expect(page.getByTestId('review')).toBeVisible({ timeout: 100_000 })
})

test('film room: a video that can’t be read says what to do', async ({ page }) => {
  test.setTimeout(90_000)
  await page.route(MODEL_HOSTS, (r) => r.abort())
  await onboard(page)
  await page.getByRole('link', { name: 'Film' }).first().click()
  await page.getByTestId('film-input').setInputFiles({ name: 'broken-export.mp4', mimeType: 'video/mp4', buffer: Buffer.alloc(4096, 7) })
  await page.getByTestId('film-row').first().click()
  const failed = page.getByTestId('breakdown-failed')
  await expect(failed).toBeVisible({ timeout: 60_000 })
  await expect(failed).toContainText('couldn’t be read')
  await expect(failed).toContainText('MP4 (H.264)')
  await expect(page.getByTestId('replace-video')).toBeVisible()
  await page.waitForTimeout(600)
  await page.screenshot({ path: `docs/screenshots/film-auto-${test.info().project.name}-09-failed.png` })
})

test('film room: player detector picker (Auto / Fast / Balanced / Accurate)', async ({ page }, info) => {
  await page.route(MODEL_HOSTS, (r) => r.abort())
  await onboard(page)
  await page.getByRole('link', { name: 'Film' }).first().click()
  await addFilm(page, { stop: true })
  await page.getByText('Player detector', { exact: true }).click()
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
  await page.getByText('Player detector', { exact: true }).click()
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
  await page.getByRole('link', { name: 'Film' }).first().click()
  await addFilm(page, { stop: true })
  await page.getByText('Player detector', { exact: true }).click()
  await page.getByTestId('detector-picker').getByRole('radio', { name: label }).click()
  // Adding film starts a breakdown at once; on a fast runner the model can finish downloading before
  // Stop lands. Remove it so this run still measures a first download, as a coach would see it.
  const cache = page.getByTestId('detector-cache')
  await expect(cache).toContainText(/Downloads once|Downloaded, works offline/)
  if (/Downloaded/.test(await cache.innerText())) await cache.getByRole('button', { name: 'Remove download' }).click()
  await expect(cache).toContainText('Downloads once')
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
