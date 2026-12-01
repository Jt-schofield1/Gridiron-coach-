import { expect, test, type Page } from '@playwright/test'
import { seed } from './seed'

const slotNames = (page: Page, slot: string) =>
  page.getByRole('region', { name: slot, exact: true }).getByTestId('depth-row').evaluateAll((rows) => rows.map((r) => r.querySelector('[title]')?.getAttribute('title') ?? ''))

test('depth chart: empty state leads to the roster', async ({ page }) => {
  await seed(page)
  await page.goto('/depth')
  const empty = page.getByTestId('depth-empty')
  await expect(empty).toContainText('Nobody on the roster yet')
  await expect(page.getByText('Nobody listed')).toHaveCount(0)
  await empty.getByRole('button', { name: 'Go to the Roster' }).click()
  await expect(page).toHaveURL(/\/roster$/)
})

test('depth chart: reorder with the keyboard, announced', async ({ page }) => {
  await seed(page, { players: true })
  await page.goto('/depth')
  await page.getByRole('button', { name: 'Build from roster' }).click()
  await expect(page.getByRole('heading', { name: 'QB', exact: true })).toBeVisible()
  const before = await slotNames(page, 'QB')
  expect(before.length).toBeGreaterThanOrEqual(2)
  const second = before[1]
  const grip = page.getByRole('region', { name: 'QB', exact: true }).getByTestId('depth-grip').nth(1)
  await grip.focus()
  await page.keyboard.press('ArrowUp')
  await expect.poll(() => slotNames(page, 'QB').then((n) => n[0])).toBe(second)
  await expect(page.getByRole('status').filter({ hasText: /is now 1st at QB/ })).toHaveCount(1)
  // Focus stays on the player that moved, so a second press keeps moving him.
  await expect(page.getByRole('region', { name: 'QB', exact: true }).getByTestId('depth-grip').first()).toBeFocused()
  await page.keyboard.press('ArrowDown')
  await expect.poll(() => slotNames(page, 'QB').then((n) => n[1])).toBe(second)
  // Rows themselves don't block touch scrolling; only the grip does.
  const rowTouch = await page.getByTestId('depth-row').first().evaluate((el) => getComputedStyle(el).touchAction)
  expect(rowTouch).not.toBe('none')
})

test('depth chart: drag by the grip still reorders', async ({ page }) => {
  await seed(page, { players: true })
  await page.goto('/depth')
  await page.getByRole('button', { name: 'Build from roster' }).click()
  const qb = page.getByRole('region', { name: 'QB', exact: true })
  // the build writes to IndexedDB and the list fills in a moment later; read it once both QBs are listed
  await expect.poll(() => slotNames(page, 'QB').then((n) => n.length)).toBeGreaterThanOrEqual(2)
  const before = await slotNames(page, 'QB')
  const from = (await qb.getByTestId('depth-grip').nth(1).boundingBox())!
  const to = (await qb.getByTestId('depth-row').first().boundingBox())!
  await page.mouse.move(from.x + from.width / 2, from.y + from.height / 2)
  await page.mouse.down()
  for (let i = 1; i <= 10; i++) await page.mouse.move(from.x + from.width / 2, from.y + from.height / 2 - ((from.y - to.y + 8) * i) / 10)
  await page.mouse.up()
  await expect.poll(() => slotNames(page, 'QB').then((n) => n[0])).toBe(before[1])
})

test('roster: import pasted rows with a preview, merging matches', async ({ page }) => {
  await seed(page, { players: true })
  await page.goto('/roster')
  await expect(page.getByTestId('roster-list').locator('li')).toHaveCount(10)
  await page.getByRole('button', { name: 'Import' }).click()
  const dialog = page.getByRole('dialog', { name: 'Import roster' })
  await expect(dialog).toBeVisible()
  await dialog.getByLabel('Paste from a spreadsheet').fill('#\tFirst\tLast\tPos\tGrade\n2\tMarcus\tHill\tQB/S\t12\n88\tBen\tWatson\tWR/SS\t9\n44\tAiden\tKing\tLB/TE\t11')
  const preview = dialog.getByTestId('import-preview')
  await expect(preview.locator('li')).toHaveCount(3)
  await expect(preview.locator('li').filter({ hasText: 'Marcus Hill' })).toContainText('Update')
  await expect(preview.locator('li').filter({ hasText: 'Ben Watson' })).toContainText('New')
  await dialog.getByTestId('import-commit').click()
  await expect(dialog).toBeHidden()
  await expect(page.getByTestId('roster-list').locator('li')).toHaveCount(12)
  // no depth chart in this seed, so nothing is placed and the toast says the order didn't change
  await expect(page.getByTestId('roster-toast')).toContainText('Added 2 and updated 1. The depth chart order is unchanged.')
  // Filters: position chip.
  await page.getByRole('group', { name: 'Position filter' }).getByRole('button', { name: 'TE', exact: true }).click()
  await expect(page.getByTestId('roster-list').locator('li')).toHaveCount(1)
})

test('roster: the player sheet is a real modal', async ({ page }) => {
  await seed(page, { players: true })
  await page.goto('/roster')
  const opener = page.getByRole('button', { name: /Marcus Hill/ })
  await opener.click()
  const dialog = page.getByRole('dialog', { name: 'Marcus Hill' })
  await expect(dialog).toBeVisible()
  expect(await dialog.evaluate((d) => d.matches(':modal'))).toBe(true)
  await page.keyboard.press('Escape')
  await expect(dialog).toBeHidden()
  await expect(opener).toBeFocused()
})

test('playbook: reload and Back keep the open play in the URL', async ({ page }) => {
  await seed(page)
  await page.goto('/playbook')
  await page.getByRole('button', { name: 'Add starter plays' }).click()
  const name = (await page.getByTestId('play-grid').locator('h2').first().textContent())!
  await page.getByTestId('play-grid').locator('h2').first().click()
  await expect(page.getByTestId('play-editor')).toBeVisible()
  await expect(page).toHaveURL(/\/playbook\?play=/)
  await expect(page.getByRole('heading', { level: 1, name })).toBeAttached()
  await expect(page.locator('main main')).toHaveCount(0)
  await page.reload()
  await expect(page.getByTestId('play-editor')).toBeVisible()
  await expect(page.getByLabel('Play name')).toHaveValue(name)
  // Back after a reload leaves the editor for the list.
  await page.getByRole('button', { name: 'Back to playbook' }).click()
  await expect(page.getByTestId('play-grid')).toBeVisible()
  await expect(page).toHaveURL(/\/playbook$/)
  // Opened from the list, browser Back closes it.
  await page.getByTestId('play-grid').locator('h2').first().click()
  await expect(page.getByTestId('play-editor')).toBeVisible()
  await page.goBack()
  await expect(page.getByTestId('play-grid')).toBeVisible()
})

test('sim: Close never leaves the app on a direct load', async ({ page }) => {
  test.setTimeout(120_000)
  await page.emulateMedia({ reducedMotion: 'reduce' })
  await seed(page)
  await page.goto('/sim')
  await expect(page.getByRole('heading', { name: 'No plays yet' })).toBeVisible()
  await page.getByRole('button', { name: 'Open the Playbook' }).click()
  await page.getByRole('button', { name: 'Add starter plays' }).click()
  await expect(page.getByTestId('play-grid')).toBeVisible()

  // Direct load: nothing in the app behind /sim, so Close goes to the Playbook.
  await page.goto('/sim')
  await expect(page.locator('canvas')).toBeVisible({ timeout: 60_000 })
  await expect(page.getByRole('heading', { level: 1 })).toHaveText(/ in 3D$/)
  await page.getByRole('button', { name: 'Close simulation' }).click()
  await expect(page).toHaveURL(/\/playbook$/)

  // Reached from another page: Close goes back there.
  await page.goto('/roster')
  await page.getByRole('link', { name: /Sim/ }).first().click()
  await expect(page).toHaveURL(/\/sim/)
  await expect(page.locator('canvas')).toBeVisible({ timeout: 60_000 })
  await page.getByRole('button', { name: 'Close simulation' }).click()
  await expect(page).toHaveURL(/\/roster$/)
})
