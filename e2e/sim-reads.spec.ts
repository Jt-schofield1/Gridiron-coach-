import { expect, test, type Page } from '@playwright/test'

/** The sim as a teaching tool: the QB's reads, option keys and the coverage look, drawn on the field. */
async function open(page: Page, lib: string, def: string, cam = 'broadcast') {
  await page.goto(`/lab/sim3d.html?paused=1&cam=${cam}&lib=${encodeURIComponent(lib)}&def=${def}`)
  await page.waitForFunction(() => (window as never as { __sim3d?: { current?: { three?: unknown } } }).__sim3d?.current?.three, null, { timeout: 120_000 })
}
async function at(page: Page, t: number) {
  await page.evaluate((t) => (window as never as { __sim3d: { current: { setTime(t: number): void } } }).__sim3d.current.setTime(t), t)
  await page.waitForTimeout(1500)
}

test('reads: the progression against Cover 3, an option key, and the coverage look', async ({ page }, info) => {
  test.setTimeout(240_000)
  const shot = (name: string) => page.screenshot({ path: `docs/screenshots/sim-reads-${info.project.name}-${name}.png` })

  // Curl / Flat vs Cover 3: the curl is covered, he comes off it to the flat
  await open(page, 'off:gun-doubles:Curl-Flat:R', '43-over:c3s:none')
  await expect(page.getByRole('button', { name: 'Reads' })).toHaveAttribute('aria-pressed', 'true')
  await at(page, 1.8)
  await expect(page.getByText(/Read 1: .* - reading/)).toBeVisible()
  await at(page, 2.6)
  await expect(page.getByText(/Read 1: .* - covered/)).toBeVisible()
  await expect(page.getByText(/Read 2: .* - open, throw it/)).toBeVisible()
  // field badges are drawn by the 3D frame loop: give a software-rendered CI runner time to paint them
  await expect(page.getByText('2 ✓', { exact: true })).toBeVisible({ timeout: 20_000 })
  await shot('1-progression')

  // zone read: the unblocked end is tagged, and what he did decides it
  await open(page, 'off:gun-trips-rt:Zone Read:L', '43-over:c3s:none')
  await at(page, -0.4)
  await expect(page.getByText('READ KEY', { exact: true })).toBeVisible({ timeout: 20_000 })
  await at(page, 1.2)
  await expect(page.getByText(/He (stays home|takes the back)/)).toBeVisible()
  await shot('2-option-key')

  // Cover 1: every defender's job and the man matchups, from the defense's eyes
  await open(page, 'off:gun-doubles:Smash:R', '43-over:c1r:none', 'all22')
  await page.getByRole('button', { name: 'Coverage' }).click()
  await at(page, -0.3)
  await expect(page.getByText('Robber', { exact: true })).toBeVisible({ timeout: 20_000 })
  await expect(page.getByText(/^Man #1/).first()).toBeVisible({ timeout: 20_000 })
  await shot('3-coverage')

  // Cover 3 vs Cover 2 before the snap: the shell in words, the zones shaded on the turf
  await open(page, 'off:gun-doubles:Curl-Flat:R', '43-over:c3s:none', 'all22')
  await page.getByRole('button', { name: 'Coverage' }).click()
  await at(page, -0.3)
  await expect(page.getByText(/^Pre-snap: 1-high/)).toBeVisible()
  await expect(page.getByText(/in the box vs \d+ blockers/)).toBeVisible()
  await shot('4-zones-cover3')
  await open(page, 'off:gun-doubles:Curl-Flat:R', '43-over:c2:none', 'all22')
  await page.getByRole('button', { name: 'Coverage' }).click()
  await at(page, -0.3)
  await expect(page.getByText(/^Pre-snap: 2-high/)).toBeVisible()
  await shot('5-zones-cover2')
})
