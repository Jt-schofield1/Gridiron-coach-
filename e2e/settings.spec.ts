import { expect, test, type Page } from '@playwright/test'

async function onboard(page: Page) {
  await page.goto('/welcome')
  await page.getByPlaceholder('Coach Miller').fill('Dan Kowalski')
  await page.getByTestId('next').click()
  await page.getByPlaceholder('Lincoln High School').fill('Riverside High School')
  await page.getByPlaceholder('Eagles').fill('Hawks')
  await page.getByRole('button', { name: 'Varsity', exact: true }).click()
  for (let i = 0; i < 5; i++) await page.getByTestId('next').click()
  await page.getByTestId('enter').click({ timeout: 15000 })
  await expect(page.getByRole('heading', { name: /Coach Kowalski/ })).toBeVisible()
}
const cssVar = (page: Page, name: string) => page.evaluate((n) => getComputedStyle(document.documentElement).getPropertyValue(n).trim(), name)

test('settings: colors, appearance and program changes apply live and survive a reload', async ({ page }) => {
  await onboard(page)
  await expect(page).toHaveTitle('Riverside Hawks')
  await page.getByRole('navigation', { name: 'Main' }).getByRole('link', { name: 'Settings' }).click()
  await expect(page.getByRole('heading', { name: 'Settings', level: 1 })).toBeVisible()
  await expect(page).toHaveTitle('Settings, Riverside Hawks')

  const before = await cssVar(page, '--primary')
  await page.getByRole('button', { name: 'Green & Gold' }).click()
  await expect.poll(() => cssVar(page, '--raw-1')).toBe('#14532D')
  expect(await cssVar(page, '--primary')).not.toBe(before)
  await page.getByRole('radio', { name: 'Dark, for night games' }).click()
  await expect(page.locator('html')).toHaveAttribute('data-mode', 'dark')
  await page.getByLabel('Mascot').fill('Falcons')
  await expect(page.getByText('Saved')).toBeVisible()
  const green = await cssVar(page, '--primary')

  await page.reload()
  await expect(page.getByRole('heading', { name: 'Settings', level: 1 })).toBeVisible()
  await expect(page.locator('html')).toHaveAttribute('data-mode', 'dark')
  expect(await cssVar(page, '--primary')).toBe(green)
  await expect(page.getByLabel('Mascot')).toHaveValue('Falcons')
  await expect(page.getByRole('radio', { name: 'Dark, for night games' })).toHaveAttribute('aria-checked', 'true')
  await expect(page).toHaveTitle('Settings, Riverside Falcons')
})

test('settings: start over asks inline, then erases everything and restarts onboarding', async ({ page }) => {
  await onboard(page)
  await page.goto('/settings')
  let dialogs = 0
  page.on('dialog', (d) => { dialogs++; void d.dismiss() })
  await page.getByRole('button', { name: 'Start over' }).click()
  const confirm = page.getByRole('alertdialog')
  await expect(confirm).toContainText('Erase Riverside High School?')
  await confirm.getByRole('button', { name: 'Keep my program' }).click()
  await expect(confirm).toBeHidden()
  await page.getByRole('button', { name: 'Start over' }).click()
  await page.getByTestId('erase').click()
  await expect(page).toHaveURL(/welcome/)
  expect(dialogs).toBe(0)
  await page.goto('/')
  await expect(page).toHaveURL(/welcome/)
  expect(await page.evaluate(() => new Promise((r) => {
    const req = indexedDB.open('gridiron')
    req.onsuccess = () => { const q = req.result.transaction('players').objectStore('players').count(); q.onsuccess = () => r(q.result) }
  }))).toBe(0)
})

test('onboarding: a reload keeps the draft and the step; finishing clears it', async ({ page }) => {
  await page.goto('/welcome')
  await expect(page).toHaveTitle('Set up your program, Gridiron Coach')
  await expect(page.getByRole('main')).toHaveCount(1)
  await page.getByPlaceholder('Coach Miller').fill('Dan Kowalski')
  await page.getByTestId('next').click()
  await page.getByPlaceholder('Lincoln High School').fill('Riverside High School')
  await page.getByRole('button', { name: 'Varsity', exact: true }).click()
  await page.getByTestId('next').click()
  await page.getByRole('button', { name: 'Crimson & Gold' }).click()

  await page.reload()
  await expect(page.getByText('Step 3 of 7: Colors')).toBeVisible()
  await expect.poll(() => cssVar(page, '--raw-1')).toBe('#9E1B32')
  await page.getByRole('button', { name: 'Back' }).click()
  await expect(page.getByPlaceholder('Lincoln High School')).toHaveValue('Riverside High School')

  for (let i = 0; i < 5; i++) await page.getByTestId('next').click()
  await page.getByTestId('enter').click({ timeout: 15000 })
  await expect(page.getByRole('heading', { name: /Coach Kowalski/ })).toBeVisible()
  expect(await page.evaluate(() => sessionStorage.getItem('gridiron.onboarding'))).toBeNull()
})

test('levels: a middle school coach sees middle school everywhere, and dropping a level moves its players', async ({ page }, info) => {
  await page.goto('/welcome')
  await page.getByPlaceholder('Coach Miller').fill('Dan Kowalski')
  await page.getByTestId('next').click()
  await page.getByPlaceholder('Lincoln High School').fill('Riverside Middle School')
  await page.getByPlaceholder('Eagles').fill('Hawks')
  // Nothing is picked for the coach: no level, no going on.
  await expect(page.getByTestId('next')).toBeDisabled()
  await page.getByRole('button', { name: 'Middle school' }).click()
  await page.getByRole('button', { name: 'Varsity', exact: true }).click()
  for (let i = 0; i < 4; i++) await page.getByTestId('next').click()
  await page.getByRole('button', { name: 'Try a sample roster' }).click()
  await page.getByTestId('next').click()
  await page.getByTestId('enter').click({ timeout: 15000 })

  // Sample grades follow the levels picked: half 7th/8th graders, half juniors/seniors.
  await page.getByRole('link', { name: 'Roster' }).first().click()
  await page.getByRole('radio', { name: 'Middle school' }).click()
  await expect(page.getByRole('button', { name: /Jaylen Brooks/ })).toBeVisible()

  // Turn varsity off: its players move to middle school and the screens stop offering varsity.
  await page.getByRole('navigation', { name: 'Main' }).getByRole('link', { name: 'Settings' }).click()
  await page.getByRole('button', { name: 'Varsity', exact: true }).click()
  await expect(page.getByRole('status').filter({ hasText: /players? moved to Middle school/ })).toBeVisible()
  await page.screenshot({ path: `docs/screenshots/${info.project.name}-levels-settings.png` })
  await page.getByRole('link', { name: 'Depth' }).first().click()
  await expect(page.getByRole('heading', { name: 'QB' })).toBeVisible()
  await expect(page.getByRole('radio', { name: 'Varsity' })).toHaveCount(0)
  await page.getByRole('link', { name: 'Roster' }).first().click()
  await expect(page.getByText('20', { exact: true }).first()).toBeVisible()
  await expect(page.getByText('Varsity', { exact: true })).toHaveCount(0)
  await page.screenshot({ path: `docs/screenshots/${info.project.name}-levels-roster.png` })
})

test('settings: credits name the football detector and its CC BY 4.0 training data', async ({ page }, info) => {
  await onboard(page)
  await page.getByRole('navigation', { name: 'Main' }).getByRole('link', { name: 'Settings' }).click()
  const credits = page.getByTestId('credits')
  await credits.scrollIntoViewIfNeeded()
  await expect(credits).toContainText('RF-DETR Nano, football')
  const ccby = credits.getByTestId('credit-dataset').filter({ hasText: 'CC BY 4.0' })
  await expect(ccby).toContainText('High School Football')
  await expect(ccby).toContainText('Jonathan Kerbelis')
  await expect(ccby.getByRole('link', { name: 'High School Football' })).toHaveAttribute('href', 'https://universe.roboflow.com/jonathan-kerbelis-h8vqg/high-school-football-yyjqo')
  await expect(ccby.getByRole('link', { name: 'CC BY 4.0' })).toHaveAttribute('href', 'https://creativecommons.org/licenses/by/4.0/')
  // the attribution and model card files the links point to are really served
  for (const name of ['attribution', 'model card']) {
    const href = await credits.getByRole('link', { name, exact: true }).getAttribute('href')
    expect((await page.request.get(href!)).ok()).toBe(true)
  }
  await page.waitForTimeout(500)
  await credits.screenshot({ path: `docs/screenshots/detector-ft/settings-credits-${info.project.name}.png` })
})
