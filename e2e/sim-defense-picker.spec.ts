import { expect, test } from '@playwright/test'

test('the sim runs an offensive play against the team base defense and the picked call', async ({ page }) => {
  test.setTimeout(120_000)
  const t0 = Date.now()
  const mark = (what: string) => console.log(`[sim e2e] ${what} at ${((Date.now() - t0) / 1000).toFixed(1)}s`)
  await page.emulateMedia({ reducedMotion: 'reduce' })
  await page.goto('/')
  await page.getByPlaceholder('Coach Miller').fill('Dan Kowalski')
  await page.getByTestId('next').click()
  await page.getByPlaceholder('Lincoln High School').fill('Riverside High School')
  await page.getByPlaceholder('Eagles').fill('Hawks')
  await page.getByRole('button', { name: 'Varsity', exact: true }).click()
  for (let i = 0; i < 5; i++) await page.getByTestId('next').click()
  await page.getByTestId('enter').click({ timeout: 15000 })
  await page.getByRole('link', { name: /3D Sim|Sim/ }).first().click()
  await expect(page.locator('canvas')).toBeVisible({ timeout: 60000 })
  // what the GPU is, and whether the sim dropped to lite mode: CI runners render in software
  const gl = await page.evaluate(() => {
    const c = document.createElement('canvas').getContext('webgl2')
    const ext = c?.getExtension('WEBGL_debug_renderer_info')
    return ext ? String(c!.getParameter(ext.UNMASKED_RENDERER_WEBGL)) : 'unknown'
  })
  test.info().annotations.push({ type: 'renderer', description: gl })
  console.log(`[sim e2e] renderer: ${gl}`)
  mark('canvas up')
  // onboarding default defense is the 4-3: the library call is 4-3 Over, Cover 3 Sky
  await expect(page.getByText(/^vs 4-3 Over Cover 3/)).toBeVisible()
  await page.getByRole('button', { name: 'Run it against' }).click()
  const picker = page.getByTestId('defense-picker')
  await expect(picker).toBeVisible()
  // software-rendered CI runners can be busy drawing the field for a while after the click: allow for it
  await expect(picker.getByRole('button', { name: 'Our base defense' })).toHaveAttribute('aria-pressed', 'true', { timeout: 20000 })
  await picker.getByRole('radiogroup', { name: 'Coverage' }).getByRole('radio', { name: 'Cover 2', exact: true }).click()
  await expect(page.getByText(/^vs 4-3 Over Cover 2$/)).toBeVisible({ timeout: 10000 })
  mark('first pick shown')
  await picker.getByRole('radiogroup', { name: 'Front' }).getByRole('radio', { name: '3-4 Okie' }).click()
  await picker.getByRole('radiogroup', { name: 'Pressure' }).getByRole('radio', { name: 'Mike blitz' }).click()
  await expect(page.getByText(/^vs 3-4 Okie Cover 2 Mike blitz$/)).toBeVisible({ timeout: 10000 })
  await expect(picker.getByRole('button', { name: 'Our base defense' })).toHaveAttribute('aria-pressed', 'false')
  // touch targets
  for (const r of await picker.getByRole('radio').all()) expect((await r.boundingBox())!.height).toBeGreaterThanOrEqual(44)
})
