import { expect, test, type Page } from '@playwright/test'
import { addFilm, CLIP } from './filmHelpers'

/**
 * Playbook from film: drop in film -> every play rebuilt (routes, concept) -> grouped into the
 * opponent's playbook -> one tap into our playbook as a base play + spin-offs -> run it in 3D.
 */
const MODEL_HOSTS = /huggingface\.co|hf\.co|\/models\/[^/?]+\.onnx/
const DIR = 'docs/screenshots/playbook-from-film'

/** Seek the film to `dt` seconds after the current play's snap (the map follows the video's time). */
async function seekAfterSnap(page: Page, dt: number) {
  const n = Number((await page.getByTestId('play-badge').textContent())?.replace(/\D/g, '') || '1')
  const snap = await page.evaluate(async (n) => (await (await import('/src/data/db.ts')).db.filmPlays.toArray()).find((p) => p.index === n - 1)!.segment.snapTime, n)
  await page.getByTestId('film-video').evaluate((v: HTMLVideoElement, t) => new Promise<void>((res) => { v.pause(); v.addEventListener('seeked', () => res(), { once: true }); v.currentTime = t }), snap + dt)
  await page.waitForTimeout(300)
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

/**
 * An opponent's game, as the tracker would hand it over: 20 plays from the play library (with
 * repeats, both hands), simulated as film-like tracks (jitter, broken tracks, a missed player now and
 * then), projected through the test clip's real camera into pixel boxes. Suggestions are then
 * computed by the app's own engine (refreshSuggestions), exactly as after a breakdown.
 */
async function seedGame(page: Page, filmId: string) {
  return page.evaluate(async (filmId) => {
    const { db } = await import('/src/data/db.ts')
    const { simulatePlay } = await import('/src/film/ai/simTracks.ts')
    const { offenseById } = await import('/src/playbook/library/offense.ts')
    const { FieldCalibration } = await import('/src/film/ai/homography.ts')
    const { calibrationPlan, fieldPointsFor } = await import('/src/film/analysis.ts')
    const { refreshSuggestions } = await import('/src/film/runner.ts')
    const gt = await (await fetch('/src/film/ai/testdata/synth-2plays.json')).json()
    const cal = new FieldCalibration(gt.calibration.imagePts, gt.calibration.fieldPts)
    const plan = calibrationPlan(30, 50)
    await db.films.update(filmId, {
      calibration: {
        taps: gt.calibration.imagePts.map((p: { x: number; y: number }) => ({ u: p.x / gt.width, v: p.y / gt.height })),
        field: fieldPointsFor(plan, 'hs'), labels: plan.map((p) => p.label), hashSpec: 'hs', t: 3, error: 0, at: 0,
      },
    })
    const script = [
      'off:gun-trips-rt:Inside Zone:R', 'off:gun-doubles:Smash:R', 'off:i-right:Power:R', 'off:gun-trips-rt:Stick:R', 'off:gun-doubles:Smash:R',
      'off:i-left:Power:L', 'off:gun-doubles:Mesh:R', 'off:gun-trips-rt:Inside Zone:R', 'off:gun-doubles:Smash:R', 'off:i-right:Counter GT:R',
      'off:gun-trips-lt:Stick:R', 'off:i-right:Power:R', 'off:gun-doubles:Mesh:R', 'off:gun-trips-rt:Four Verts:R', 'off:gun-trips-rt:Inside Zone:R',
      'off:i-right:Counter GT:R', 'off:gun-doubles:Smash:R', 'off:i-right:Power:R', 'off:gun-trips-rt:Stick:R', 'off:gun-trips-lt:Four Verts:R',
    ]
    const segs = [{ start: 0, snapTime: 4.2, end: 9.2 }, { start: 12, snapTime: 16.2, end: 21.2 }]
    const rows = script.map((lib, i) => {
      const seg = segs[i % 2]
      const tracks = simulatePlay(offenseById(lib)!, { seed: 40 + i, ball: { x: 0, y: 40 }, attack: 1, snap: seg.snapTime, secs: 4.5 })
      const histories = tracks.map((t) => ({
        id: t.id, cls: 'player' as const,
        points: t.pts.map((q) => {
          const f = cal.toImage(q.p)
          return { t: q.t, box: { x: f.x - 8, y: f.y - 40, w: 16, h: 40, score: 0.9, cls: 'player' as const } }
        }),
      }))
      return {
        id: `seed-${i}`, filmId, index: i,
        segment: { fileIndex: 0, ...seg, confidence: 0.9, source: 'motion' as const },
        trace: { frameSize: { width: gt.width, height: gt.height }, teams: tracks.map((t) => [t.id, t.team] as [number, 'A' | 'B' | 'REF' | 'UNK']), histories },
        tags: {}, drawings: [], updatedAt: Date.now(),
      }
    })
    await db.filmPlays.where('filmId').equals(filmId).delete()
    await db.filmPlays.bulkPut(rows)
    await refreshSuggestions(filmId)
    const stored = await db.filmPlays.where('filmId').equals(filmId).toArray()
    return stored.map((p) => ({ i: p.index, lib: script[p.index], concept: p.suggestion?.concept?.name, formation: p.suggestion?.formation?.name }))
  }, filmId)
}

test('playbook from film: an opponent game becomes their playbook, then ours, then 3D', async ({ page }, info) => {
  test.setTimeout(240_000)
  const proj = info.project.name
  const shot = async (n: string) => { await page.waitForTimeout(600); await page.screenshot({ path: `${DIR}/${proj}-${n}.png` }) }
  await page.route(MODEL_HOSTS, (r) => r.abort())
  await onboard(page)
  await page.getByRole('link', { name: 'Film' }).first().click()
  await addFilm(page, { opponent: 'Central Catholic', type: 'Scouting', stop: true })
  const filmId = await page.evaluate(async () => (await (await import('/src/data/db.ts')).db.films.toArray())[0].id)
  const reads = await seedGame(page, filmId)
  const right = reads.filter((r) => r.concept && r.lib.includes(`:${r.concept}:`)).length
  console.log(`[${proj}] concept reads matching the script: ${right}/${reads.length}`)
  console.log(JSON.stringify(reads))

  // Film view -> Their playbook
  await page.reload()
  await page.getByTestId('open-theirbook').click()
  const book = page.getByTestId('their-playbook')
  await expect(book).toBeVisible()
  await expect(book.getByRole('heading', { name: 'Central Catholic' })).toBeVisible()
  const fam1 = page.getByTestId('family-1')
  await expect(fam1).toBeVisible()
  // the most-run family first, with its reps as chips back to the film
  const count = Number((await fam1.getByLabel(/seen \d+ times/).textContent())!.replace('×', ''))
  expect(count).toBeGreaterThanOrEqual(3)
  await shot('01-their-playbook')
  await page.getByTestId('families').scrollIntoViewIfNeeded()

  // Add the top family: base play + spin-offs land in our playbook, tagged from-film
  await fam1.getByTestId('add-family').click()
  const toast = page.getByTestId('theirbook-toast')
  await expect(toast).toContainText('to the playbook')
  await shot('02-added')
  const added = await page.evaluate(async () => (await (await import('/src/data/db.ts')).db.plays.toArray()).filter((p) => p.tags.includes('from-film')).map((p) => ({ id: p.id, name: p.name, parentId: p.parentId, n: p.players.length })))
  const bases = added.filter((p) => !p.parentId)
  expect(bases).toHaveLength(1)
  expect(bases[0].name).toContain('Central Catholic')
  for (const v of added.filter((p) => p.parentId)) expect(v.parentId).toBe(bases[0].id)

  // Rep chip opens that play in the film view; the bird's-eye view shows what the AI tracked
  await fam1.getByTestId('family-rep').first().click()
  await expect(page.getByTestId('review')).toBeVisible()
  await page.getByTestId('birdseye-toggle').click()
  await expect(page.getByTestId('tracking-map')).toBeVisible()
  await expect(page.getByTestId('concept-read')).toBeVisible()
  // scrub to 2 s after the snap: dots, trails and route labels
  await seekAfterSnap(page, 2.2)
  await page.getByTestId('birdseye').scrollIntoViewIfNeeded()
  await shot('03-birdseye')
  await page.getByTestId('concept-read').scrollIntoViewIfNeeded()
  await shot('04-rebuilt-play')

  // Back to their playbook -> run the added play in 3D
  await page.goBack()
  await expect(page.getByTestId('their-playbook')).toBeVisible()
  await page.getByTestId('family-1').getByTestId('add-family').click()
  await page.getByTestId('theirbook-toast').getByRole('button', { name: 'Run it in 3D' }).click()
  await expect(page).toHaveURL(/\/sim\?play=/)
  await page.waitForTimeout(4000)
  await shot('05-in-3d')

  // Playbook shows the family with its spin-offs
  await page.goto(`/playbook?play=${bases[0].id}`)
  await page.waitForTimeout(1500)
  await shot('06-in-playbook')
})

test('playbook from film: real breakdown of the test clip, bird’s-eye view of what was tracked', async ({ page }, info) => {
  test.setTimeout(300_000)
  const proj = info.project.name
  await page.route(MODEL_HOSTS, (r) => r.abort())
  await onboard(page)
  await page.getByRole('link', { name: 'Film' }).first().click()
  await page.getByTestId('film-input').setInputFiles(CLIP)
  await page.getByTestId('film-row').first().click()
  await expect(page.getByTestId('review')).toBeVisible({ timeout: 240_000 })
  await page.getByTestId('birdseye-toggle').click()
  await expect(page.getByTestId('tracking-map')).toBeVisible()
  await seekAfterSnap(page, 1.8)
  await page.getByTestId('birdseye').scrollIntoViewIfNeeded()
  await page.waitForTimeout(700)
  await page.screenshot({ path: `${DIR}/${proj}-07-real-clip-birdseye.png` })
  const n = await page.getByTestId('tracking-map').locator('[data-side="O"]').count()
  console.log(`[${proj}] offensive players drawn on the real clip: ${n}`)
  expect(n).toBeGreaterThanOrEqual(7)
})
