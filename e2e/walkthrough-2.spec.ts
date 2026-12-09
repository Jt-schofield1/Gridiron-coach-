import { expect, test } from '@playwright/test'
import { seed } from './seed'
import { addFilm } from './filmHelpers'

/**
 * Second new-coach walkthrough: a middle school head coach on a 12.9-inch iPad in portrait
 * (1024 wide, where the full sidebar leaves the least room) and on a laptop.
 * Before/after screenshots of these fixes: docs/screenshots/walkthrough2/.
 */

test.describe('12.9-inch iPad, portrait', () => {
  test.use({ viewport: { width: 1024, height: 1366 } })
  test.beforeEach(() => { test.skip(test.info().project.name !== 'ipad', 'one tablet size is enough') })

  test('the play editor gives the field the room; details slide over it', async ({ page }) => {
    await seed(page, { levels: ['middle'], school: 'Jefferson Middle School' })
    await page.goto('/playbook')
    await page.getByRole('button', { name: 'Add starter plays' }).click()
    await page.getByTestId('open-play').first().click()
    const field = page.getByTestId('field')
    await expect(field).toBeVisible()
    const panel = page.getByRole('complementary', { name: 'Play details' })
    await expect(panel).toHaveCount(0)
    const before = (await field.boundingBox())!
    expect(before.width).toBeGreaterThan(600)
    // a receiver is big enough to put a finger on
    const x = (await field.locator('[data-player]').first().boundingBox())!
    expect(x.width).toBeGreaterThanOrEqual(20)
    await page.getByRole('button', { name: /Show details/ }).click()
    await expect(panel).toBeVisible()
    // the panel overlays: the field keeps its size
    expect((await field.boundingBox())!.width).toBeCloseTo(before.width, 0)
  })

  test('depth chart names are readable, not cut to two letters', async ({ page }) => {
    await seed(page, { players: true, levels: ['middle'], school: 'Jefferson Middle School' })
    await page.goto('/depth')
    await page.getByRole('button', { name: 'Build from roster' }).click()
    const qb = page.getByRole('region', { name: 'QB', exact: true })
    await expect(qb.getByTestId('depth-row').first()).toContainText('Marcus Hill')
    const name = qb.getByTestId('depth-row').first().getByText('Marcus Hill')
    const clipped = await name.evaluate((el) => el.scrollWidth > el.clientWidth)
    expect(clipped).toBe(false)
  })

  test('film review stacks the plays under the video so the tags get the full width', async ({ page }) => {
    await seed(page, { levels: ['middle'], school: 'Jefferson Middle School' })
    await page.goto('/film')
    await addFilm(page, { stop: true })
    const filmId = new URL(page.url()).searchParams.get('film')!
    await page.evaluate(async (filmId) => {
      const { db } = await import('/src/data/db.ts')
      await db.filmPlays.bulkPut(Array.from({ length: 2 }, (_, i) => ({
        id: `w${i}`, filmId, index: i, segment: { fileIndex: 0, start: i * 8, snapTime: i * 8 + 2, end: i * 8 + 7, confidence: 0.9, source: 'motion' as const },
        tags: {}, drawings: [], updatedAt: Date.now(),
      })))
    }, filmId)
    const tags = page.getByTestId('tag-panel')
    await expect(tags).toBeVisible()
    expect((await tags.boundingBox())!.width).toBeGreaterThan(700)
    await expect(page.getByTestId('play-list')).toBeHidden()
    await expect(page.getByRole('region', { name: 'Plays' }).or(page.locator('[aria-label="Plays"]')).filter({ visible: true }).first()).toBeVisible()
  })
})

test('the library opens on what fits middle school, and marks the rest', async ({ page }) => {
  await seed(page, { levels: ['middle'], school: 'Jefferson Middle School' })
  await page.goto('/playbook?library=O')
  const lib = page.getByTestId('library')
  const which = lib.getByRole('radiogroup', { name: 'Which plays' })
  await expect(which.getByRole('radio', { name: 'Fits middle school' })).toHaveAttribute('aria-checked', 'true')
  await expect(lib.getByRole('heading', { name: 'Zone Read', level: 2 })).toHaveCount(0)
  await expect(lib.getByRole('heading', { name: 'Inside Zone', level: 2 })).toBeVisible()
  await expect(lib.getByTestId('library-above')).toHaveCount(0)
  await which.getByRole('radio', { name: 'Everything' }).click()
  await expect(lib.getByRole('heading', { name: 'Zone Read', level: 2 })).toBeVisible()
  const zoneRead = lib.getByTestId('library-item').filter({ hasText: 'Zone Read' }).first()
  await expect(zoneRead.getByTestId('library-above')).toHaveText('JV and up')
  // the defense side follows the same switch
  await lib.getByTestId('library-D').click()
  await which.getByRole('radio', { name: 'Fits middle school' }).click()
  await expect(lib.getByRole('button', { name: /Preview .*Quarters/ })).toHaveCount(0)
  await expect(lib.getByRole('button', { name: /Preview .*Cover 3 Sky/ }).first()).toBeVisible()
})

test('a varsity program sees the whole library with no level switch', async ({ page }) => {
  await seed(page)
  await page.goto('/playbook?library=O')
  await expect(page.getByTestId('library')).toBeVisible()
  await expect(page.getByTestId('library-level')).toHaveCount(0)
})

test('middle school carries into onboarding copy; plain, neutral editor language; real tags only', async ({ page }) => {
  await page.goto('/welcome')
  await page.getByPlaceholder('Coach Miller').fill('Dana Whitfield')
  await page.getByTestId('next').click()
  await page.getByLabel('School').fill('Jefferson Middle School')
  await page.getByRole('button', { name: 'Middle school' }).click()
  for (let i = 0; i < 4; i++) await page.getByTestId('next').click()
  const placeholder = await page.getByLabel('Roster').getAttribute('placeholder')
  const grades = placeholder!.split('\n').slice(1).map((r) => Number(r.split('\t').at(-1)))
  expect(grades.every((g) => g === 7 || g === 8)).toBe(true)
  await page.getByRole('button', { name: /sample roster/i }).click()
  await page.getByTestId('next').click()
  await expect(page.getByText('Built your depth chart: offense, defense and special teams')).toBeVisible({ timeout: 15_000 })
  await page.getByTestId('enter').click()

  await page.goto('/playbook')
  await expect(page.getByTestId('playbook')).toBeVisible()
  const chips = page.getByLabel('Tag filter')
  await expect(chips.getByRole('button', { name: 'run' })).toBeVisible()
  await expect(chips.getByRole('button', { name: 'library' })).toHaveCount(0)
  await page.getByTestId('open-play').first().click()
  await page.locator('[data-tool="motion"]').click()
  await expect(page.getByText('Drag from the player to where they are at the snap.')).toBeVisible()
  if (test.info().project.name === 'ipad') await page.getByRole('button', { name: /Show details/ }).click()
  const remove = page.getByRole('button', { name: 'Remove tag run' })
  const box = (await remove.boundingBox())!
  expect(box.width).toBeGreaterThanOrEqual(44)
  expect(box.height).toBeGreaterThanOrEqual(44)

  // an old or mistyped print link lands on a real sheet
  await page.goto('/print/playbook')
  await expect(page).toHaveURL(/\/print\/calls/)
  await expect(page.getByRole('heading', { name: 'Print call sheet' })).toBeVisible()
  await expect(page.locator('option', { hasText: 'Tagged library' })).toHaveCount(0)
})
