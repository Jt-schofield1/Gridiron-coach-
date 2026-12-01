import { expect, test } from '@playwright/test'

test('a play saved during onboarding runs in the 3D sim from the app nav', async ({ page }, info) => {
  test.setTimeout(120_000)
  // Reduced motion: the sim waits for Play. Also keeps CI's GPU-less runner responsive.
  await page.emulateMedia({ reducedMotion: 'reduce' })
  await page.goto('/')
  await page.getByPlaceholder('Coach Miller').fill('Dan Kowalski')
  await page.getByTestId('next').click()
  await page.getByPlaceholder('Lincoln High School').fill('Riverside High School')
  await page.getByPlaceholder('Eagles').fill('Hawks')
  await page.getByRole('button', { name: 'Varsity', exact: true }).click()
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
  await expect(page.getByRole('button', { name: 'Play', exact: true })).toBeVisible()
  await page.waitForTimeout(3000)
  await page.screenshot({ path: `docs/screenshots/${info.project.name}-11-sim.png` })
})
