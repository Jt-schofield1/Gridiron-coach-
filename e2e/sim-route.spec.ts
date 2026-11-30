import { expect, test } from '@playwright/test'

test('a play saved during onboarding runs in the 3D sim from the app nav', async ({ page }, info) => {
  test.setTimeout(120_000)
  await page.goto('/')
  await page.getByPlaceholder('Coach Miller').fill('Dan Kowalski')
  await page.getByTestId('next').click()
  await page.getByPlaceholder('Lincoln High School').fill('Riverside High School')
  await page.getByPlaceholder('Eagles').fill('Hawks')
  for (let i = 0; i < 4; i++) await page.getByTestId('next').click()
  await page.getByTestId('next').click()
  await page.getByTestId('enter').click({ timeout: 15000 })
  await page.getByRole('link', { name: /3D Sim|Sim/ }).first().click()
  await expect(page).toHaveURL(/\/sim/)
  await expect(page.locator('canvas')).toBeVisible({ timeout: 60000 })
  // Switch to whichever offensive play isn't showing yet; the tap must take effect immediately.
  const other = page.locator('[role=radio][aria-checked=false]', { hasText: 'Gun Trips' })
  const name = (await other.textContent())!
  await other.click()
  await expect(page.getByRole('radio', { name, exact: true })).toHaveAttribute('aria-checked', 'true', { timeout: 2000 })
  await expect(page).toHaveURL(/play=/)
  await page.waitForTimeout(4000)
  // Pause: the canvas then renders on demand, which also keeps CI's software renderer responsive.
  await expect(page.getByText('vs 4-3 Cover 3')).toBeVisible()
  await expect(async () => {
    const pause = page.getByRole('button', { name: 'Pause', exact: true })
    if (await pause.count()) await pause.click()
    await expect(page.getByRole('button', { name: 'Play', exact: true })).toBeVisible({ timeout: 1000 })
  }).toPass({ timeout: 20000 })
  await page.waitForTimeout(3000)
  await page.screenshot({ path: `docs/screenshots/${info.project.name}-11-sim.png` })
})
