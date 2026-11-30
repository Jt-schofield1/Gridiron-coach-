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
  await page.getByRole('radio', { name: 'Slant' }).click()
  await page.waitForTimeout(4000)
  await page.screenshot({ path: `docs/screenshots/${info.project.name}-11-sim.png` })
})
