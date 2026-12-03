import { expect, test, type Page } from '@playwright/test'

/** Field yards -> page pixels, using the SVG's own transform. */
async function toScreen(page: Page, x: number, y: number) {
  return page.getByTestId('field').evaluate((svg, [fx, fy]) => {
    const p = new DOMPoint(fx, -fy).matrixTransform((svg as SVGSVGElement).getScreenCTM()!)
    return { x: p.x, y: p.y }
  }, [x, y] as const)
}

async function drag(page: Page, from: { x: number; y: number }, ...to: { x: number; y: number }[]) {
  await page.mouse.move(from.x, from.y)
  await page.mouse.down()
  let cur = from
  for (const t of to) {
    for (let i = 1; i <= 8; i++) await page.mouse.move(cur.x + ((t.x - cur.x) * i) / 8, cur.y + ((t.y - cur.y) * i) / 8)
    cur = t
  }
  await page.mouse.up()
}

test.beforeEach(async ({ page }) => {
  await page.goto('/lab/playbook.html?reset=1')
  await expect(page.getByTestId('play-grid')).toBeVisible()
})

test('lists, filters and searches plays', async ({ page }) => {
  const rows = page.getByTestId('play-grid').locator(':scope > li')
  await expect(rows).toHaveCount(13)
  await page.getByRole('radio', { name: 'Defense' }).first().click()
  await expect(rows).toHaveCount(2)
  await page.getByRole('radio', { name: 'All' }).first().click()
  await page.getByLabel('Search plays').fill('mesh')
  await expect(rows).toHaveCount(1)
  await expect(rows.first()).toContainText('Gun Doubles Mesh')
})

test('creates a play, draws a route, undoes, flips and animates', async ({ page }) => {
  await page.getByTestId('new-play').click()
  await page.locator('[data-formation="Gun Doubles"]').click()
  await expect(page.getByTestId('play-editor')).toBeVisible()
  const field = page.getByTestId('field')

  // Drag a route from X (-20, -1) up and in.
  await page.locator('[data-tool="route"]').click()
  await drag(page, await toScreen(page, -20, -1), await toScreen(page, -20, 10), await toScreen(page, -15, 14))
  await expect(field.locator('[data-action="route"][data-owner="X"]')).toHaveCount(1)

  // Tap-tap polyline on Z.
  await page.mouse.click(...Object.values(await toScreen(page, 20, -1)) as [number, number])
  await expect(page.getByTestId('taps-pill')).toBeVisible()
  const p1 = await toScreen(page, 20, 6)
  await page.mouse.click(p1.x, p1.y)
  const p2 = await toScreen(page, 24, 10)
  await page.mouse.click(p2.x, p2.y)
  await page.keyboard.press('Enter')
  await expect(field.locator('[data-action="route"][data-owner="Z"]')).toHaveCount(1)

  // Undo / redo (keyboard).
  await page.keyboard.press('ControlOrMeta+z')
  await expect(field.locator('[data-action="route"][data-owner="Z"]')).toHaveCount(0)
  await page.keyboard.press('ControlOrMeta+Shift+z')
  await expect(field.locator('[data-action="route"][data-owner="Z"]')).toHaveCount(1)

  // Move the X receiver with the move tool; snapping keeps him on the line.
  await page.locator('[data-tool="select"]').click()
  await drag(page, await toScreen(page, -20, -1), await toScreen(page, -17.1, -0.9))

  // Flip: Z's route ends up on the left.
  await page.getByRole('button', { name: /Flip play/ }).click()
  const zEnd = await field.locator('[data-action="route"][data-owner="Z"] path').first().getAttribute('d')
  expect(zEnd).toMatch(/^M-20 1/)

  // Animate shows the scrubber and advances time.
  await page.getByTestId('animate').click()
  await expect(page.getByTestId('scrubber')).toBeVisible()
  await page.waitForTimeout(600)
  const t = await page.getByLabel('Play time').inputValue()
  expect(Number(t)).toBeGreaterThan(0)

  // Back to the playbook: the new play was saved to Dexie.
  await page.keyboard.press('Escape')
  await page.getByRole('button', { name: 'Back to playbook' }).click()
  await expect(page.getByTestId('play-grid').locator(':scope > li')).toHaveCount(14)
})

test('exports a wristband PDF', async ({ page }) => {
  await page.getByRole('button', { name: 'Print', exact: true }).click()
  const download = page.waitForEvent('download')
  await page.getByTestId('download-pdf').click()
  const d = await download
  expect(d.suggestedFilename()).toBe('wristband-3x5.pdf')
})
