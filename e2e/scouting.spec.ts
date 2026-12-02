import { writeFileSync } from 'node:fs'
import { expect, test, type Page } from '@playwright/test'

const CLIP = 'src/film/ai/testdata/synth-2plays.mp4'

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

/**
 * Seed the synthetic opponent season (src/film/scout/fixture.ts) as tagged
 * plays: the first game on the film added through the UI, the other two as
 * extra films of the same opponent sharing that video.
 */
async function seedSeason(page: Page, filmId: string) {
  return page.evaluate(async (filmId) => {
    const { db } = await import('/src/data/db.ts')
    const { opponentSeason, FIXTURE_FILMS } = await import('/src/film/scout/fixture.ts')
    const base = (await db.films.get(filmId))!
    const ids = [filmId]
    for (const f of FIXTURE_FILMS.slice(1)) {
      await db.films.put({ ...base, id: f.id, date: f.date, createdAt: Date.now() })
      ids.push(f.id)
    }
    await db.films.update(filmId, { date: FIXTURE_FILMS[0].date })
    const season = opponentSeason()
    const segs = [{ start: 0, snapTime: 4.2, end: 9.2 }, { start: 12, snapTime: 16.2, end: 21.2 }]
    await db.filmPlays.bulkPut(season.map((p) => ({
      id: p.id,
      filmId: ids[FIXTURE_FILMS.findIndex((f) => f.id === p.filmId)],
      index: p.index!,
      segment: { fileIndex: 0, ...segs[p.index! % 2], confidence: 0.9, source: 'motion' as const },
      tags: p.tags,
      drawings: [],
      updatedAt: Date.now(),
    })))
    return season.length
  }, filmId)
}

/** Render a PDF's pages to PNG in the browser with pdf.js (already a dev dependency). */
async function pdfToPngs(page: Page, pdf: Buffer): Promise<Buffer[]> {
  const urls = await page.evaluate(async (b64) => {
    const pdfjs = await import('/node_modules/pdfjs-dist/build/pdf.mjs')
    pdfjs.GlobalWorkerOptions.workerSrc = '/node_modules/pdfjs-dist/build/pdf.worker.min.mjs'
    const data = Uint8Array.from(atob(b64), (c) => c.charCodeAt(0))
    const doc = await pdfjs.getDocument({ data }).promise
    const out: string[] = []
    for (let i = 1; i <= doc.numPages; i++) {
      const p = await doc.getPage(i)
      const vp = p.getViewport({ scale: 2 })
      const canvas = document.createElement('canvas')
      canvas.width = vp.width
      canvas.height = vp.height
      await p.render({ canvas, viewport: vp }).promise
      out.push(canvas.toDataURL('image/png'))
    }
    return out
  }, pdf.toString('base64'))
  return urls.map((u) => Buffer.from(u.split(',')[1], 'base64'))
}

test('scouting report: tells from tagged film, tap to filter, jump to film, tag, print', async ({ page, browser }, info) => {
  test.setTimeout(120_000)
  const proj = info.project.name
  const shot = async (n: string) => { await page.waitForTimeout(500); await page.screenshot({ path: `docs/screenshots/scouting-${proj}-${n}.png` }) }
  await onboard(page)

  // Add the opponent's film (no breakdown needed: the coach's tags are what count).
  await page.getByRole('link', { name: 'Film' }).first().click()
  await page.getByTestId('film-input').setInputFiles(CLIP)
  await page.getByRole('radio', { name: 'Scouting' }).click()
  await page.getByPlaceholder('Central Catholic').fill('Central Catholic')
  await page.getByTestId('save-film').click()
  await expect(page.getByTestId('breakdown-start')).toBeVisible()
  const filmId = new URL(page.url()).searchParams.get('film')!
  const n = await seedSeason(page, filmId)
  expect(n).toBeGreaterThanOrEqual(60)

  // Open the report.
  await page.getByRole('button', { name: 'Tendencies' }).click()
  await expect(page.getByTestId('tendencies')).toBeVisible()
  const look = page.getByTestId('look-for')
  await expect(look).toContainText('runs went to the motion side')
  await expect(look).toContainText("From offset I: 12 of 13 runs went to the back's side")
  await expect(look).toContainText('were power')
  await expect(page.getByTestId('tend-dd')).toContainText('3rd & short')
  await expect(page.getByTestId('tend-zone')).toContainText('Red zone')
  await expect(page.getByTestId('tend-formation')).toContainText('Gun Trips Rt')
  await shot('01-report')

  // Scroll through the sheet for the doc screenshots.
  await page.getByTestId('tend-dd').scrollIntoViewIfNeeded()
  await shot('02-situations')
  await page.getByTestId('tend-personnel').scrollIntoViewIfNeeded()
  await shot('03-personnel')
  await page.getByTestId('tend-hash-field').scrollIntoViewIfNeeded()
  await shot('04-hash')

  // Tap the motion tell: its supporting plays appear, then jump to film filtered to them.
  const motionTell = look.locator('li').filter({ hasText: 'runs went to the motion side' }).first()
  await motionTell.locator('button').first().click()
  const supporting = motionTell.getByTestId('tell-play')
  const k = Number((await motionTell.locator('button').first().innerText()).match(/(\d+) of (\d+)/)![1])
  await expect(supporting).toHaveCount(k)
  await motionTell.scrollIntoViewIfNeeded()
  await shot('05-tell-open')
  // The URL keeps the open tell, so the back button returns to it.
  expect(new URL(page.url()).searchParams.get('tell')).toBeTruthy()

  // Plays from the first film only.
  const firstFilmPlays = await motionTell.locator('div.mt-2').first().getByTestId('tell-play').count()
  await motionTell.getByTestId('watch-tell').click()
  await expect(page.getByTestId('review')).toBeVisible()
  await expect(page.getByTestId('review-filter').filter({ visible: true })).toContainText(`${firstFilmPlays} of`)
  if (proj === 'laptop') await expect(page.getByTestId('play-list').locator('li')).toHaveCount(firstFilmPlays)
  await shot('06-film-filtered')

  // The richer tags on the current play: taps on iPad, keys on laptop.
  const panel = page.getByTestId('tag-panel')
  await panel.getByRole('radiogroup', { name: 'Personnel' }).getByRole('radio', { name: '12' }).click()
  await panel.getByRole('radiogroup', { name: 'Motion', exact: true }).getByRole('radio', { name: 'Orbit' }).click()
  await panel.getByRole('radiogroup', { name: 'Motion heading' }).getByRole('radio', { name: 'To right' }).click()
  await panel.getByRole('radiogroup', { name: 'Backfield' }).getByRole('radio', { name: 'Pistol' }).click()
  await panel.getByRole('radiogroup', { name: 'Run concept' }).getByRole('radio', { name: 'Counter' }).click()
  if (proj === 'laptop') {
    await page.keyboard.press('p')
    await expect(panel.getByRole('radiogroup', { name: 'Play type' }).getByRole('radio', { name: 'Pass' })).toHaveAttribute('aria-checked', 'true')
    await page.keyboard.press('r')
    await page.keyboard.press('c')
  } else {
    await panel.getByRole('radiogroup', { name: 'Direction' }).getByRole('radio', { name: 'Right' }).click()
  }
  await expect(panel.getByRole('radiogroup', { name: 'Play type' }).getByRole('radio', { name: 'Run' })).toHaveAttribute('aria-checked', 'true')
  await expect(panel.getByRole('radiogroup', { name: 'Direction' }).getByRole('radio', { name: 'Right' })).toHaveAttribute('aria-checked', 'true')
  await panel.getByRole('radiogroup', { name: 'Personnel' }).scrollIntoViewIfNeeded()
  await shot('07-tagging')

  // Clear the filter: the whole film comes back.
  await page.getByTestId('review-filter').filter({ visible: true }).getByRole('button', { name: 'Show all' }).click()
  await expect(page.getByTestId('review-filter')).toHaveCount(0)

  // Back to the report and print it.
  await page.getByRole('button', { name: 'Tendencies' }).click()
  await expect(page.getByTestId('tendencies')).toBeVisible()
  await page.evaluate(() => { (window as unknown as { printed: number }).printed = 0; window.print = () => { (window as unknown as { printed: number }).printed++ } })
  await page.getByTestId('print-report').click()
  expect(await page.evaluate(() => (window as unknown as { printed: number }).printed)).toBe(1)

  // The print view is the only thing on the page when printing, and fits on two pages.
  await page.emulateMedia({ media: 'print' })
  await expect(page.getByTestId('scout-print')).toBeVisible()
  await expect(page.getByTestId('film-room')).toBeHidden()
  await page.emulateMedia({ media: 'screen' })
  await expect(page.getByTestId('scout-print')).toBeHidden()

  if (proj === 'laptop') {
    // page.pdf() is Chromium-only; one render is enough (the sheet is the same on any device).
    await page.emulateMedia({ media: 'print' })
    const pdf = await page.pdf({ format: 'Letter', printBackground: true, preferCSSPageSize: true })
    writeFileSync('docs/screenshots/scouting-report.pdf', pdf)
    const viewer = await browser.newPage()
    await viewer.goto('/welcome')
    const pngs = await pdfToPngs(viewer, pdf)
    expect(pngs.length).toBeGreaterThanOrEqual(1)
    expect(pngs.length).toBeLessThanOrEqual(2)
    pngs.forEach((png, i) => writeFileSync(`docs/screenshots/scouting-print-page${i + 1}.png`, png))
    await viewer.close()
  }
})

test('scouting report: empty and untagged states', async ({ page }) => {
  await onboard(page)
  await page.getByRole('link', { name: 'Film' }).first().click()
  await page.getByTestId('film-input').setInputFiles(CLIP)
  await page.getByRole('radio', { name: 'Scouting' }).click()
  await page.getByPlaceholder('Central Catholic').fill('Lakeview')
  await page.getByTestId('save-film').click()
  await expect(page.getByTestId('breakdown-start')).toBeVisible()
  // Plays found but nothing tagged: suggestions alone never make the sheet.
  const filmId = new URL(page.url()).searchParams.get('film')!
  await page.evaluate(async (filmId) => {
    const { db } = await import('/src/data/db.ts')
    await db.filmPlays.bulkPut(Array.from({ length: 6 }, (_, i) => ({
      id: `u${i}`, filmId, index: i, segment: { fileIndex: 0, start: 0, snapTime: 4.2, end: 9.2, confidence: 0.9, source: 'motion' as const },
      suggestion: { playType: { type: 'run' as const, confidence: 0.9 }, formation: { name: 'I Right', confidence: 0.8, fit: 0.8 }, warnings: [] },
      tags: {}, drawings: [], updatedAt: Date.now(),
    })))
  }, filmId)
  await page.getByRole('button', { name: 'Tendencies' }).click()
  await expect(page.getByTestId('tendencies')).toContainText('Tag a few plays to start the report')
  await expect(page.getByTestId('print-report')).toHaveCount(0)
})
