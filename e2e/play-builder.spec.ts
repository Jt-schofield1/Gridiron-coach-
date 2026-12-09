import { expect, test, type Page } from '@playwright/test'

/**
 * Play builder: one-tap routes, Pencil drawing, spin-offs, "run it from another formation",
 * and the three imports (call list, photos to trace, play files). Screenshots for the PR go to
 * docs/screenshots/play-builder/.
 */
const SHOTS = 'docs/screenshots/play-builder'
const shot = (page: Page, name: string) => page.screenshot({ path: `${SHOTS}/${test.info().project.name}-${name}.png` })

async function toScreen(page: Page, x: number, y: number) {
  return page.getByTestId('field').evaluate((svg, [fx, fy]) => {
    const p = new DOMPoint(fx, -fy).matrixTransform((svg as SVGSVGElement).getScreenCTM()!)
    return { x: p.x, y: p.y }
  }, [x, y] as const)
}
async function tapField(page: Page, x: number, y: number) {
  const p = await toScreen(page, x, y)
  await page.mouse.click(p.x, p.y)
}
const routeOf = (page: Page, owner: string) => page.getByTestId('field').locator(`[data-owner="${owner}"]`)

test.beforeEach(async ({ page }) => {
  await page.goto('/lab/playbook.html?reset=1')
  await expect(page.getByTestId('play-grid')).toBeVisible()
})

test('builds a whole pass play with one-tap routes', async ({ page }) => {
  await page.getByTestId('new-play').click()
  await page.locator('[data-formation="Gun Doubles"]').click()
  await expect(page.getByTestId('play-editor')).toBeVisible()

  await tapField(page, -20, -1) // X
  const bar = page.getByTestId('quick-bar')
  await expect(bar).toBeVisible()
  await bar.locator('[data-preset="post"]').click()
  await expect(routeOf(page, 'X')).toHaveCount(1)
  await expect(page.getByTestId('depth')).toHaveText('11 yd')
  await page.getByRole('button', { name: 'Deeper' }).click()
  await page.getByRole('button', { name: 'Deeper' }).click()
  await expect(page.getByTestId('depth')).toHaveText('13 yd')

  // Next walks the formation: H, then the back, then Y, then Z
  await page.getByTestId('quick-next').click(); await bar.locator('[data-preset="seam"]').click()
  await page.getByTestId('quick-next').click(); await bar.locator('[data-preset="check-l"]').click()
  await page.getByTestId('quick-next').click(); await bar.locator('[data-preset="out"]').click()
  await page.getByTestId('quick-next').click(); await bar.locator('[data-preset="go"]').click()
  for (const id of ['X', 'H', 'RB', 'Y', 'Z']) await expect(routeOf(page, id)).toHaveCount(1)
  await shot(page, '01-one-tap-routes')

  // QB drop and a pulling guard, the same way
  await tapField(page, 0, -5)
  await expect(bar.locator('[data-preset="drop3"]')).toBeVisible()
  await bar.locator('[data-preset="drop3"]').click()
  await tapField(page, -2.2, -0.6)
  await bar.locator('[data-preset="pull-r"]').click()
  await expect(page.getByTestId('field').locator('[data-action="block"][data-owner="LG"]')).toHaveCount(1)

  // Draw from the strip: tap-tap a custom route for the back
  await tapField(page, 2, -5)
  await page.getByTestId('quick-draw').click()
  await expect(page.getByTestId('taps-pill')).toBeVisible()
  await tapField(page, 6, -3); await tapField(page, 9, 4)
  await page.keyboard.press('Enter')
  await expect(page.getByTestId('field').locator('[data-action="route"][data-owner="RB"]')).toHaveCount(1)

  // Animate still runs the play
  await page.getByTestId('animate').click()
  await expect(page.getByTestId('scrubber')).toBeVisible()
})

test('Apple Pencil draws straight from a player without picking a tool', async ({ page }) => {
  await page.getByTestId('new-play').click()
  await page.locator('[data-formation="Gun Doubles"]').click()
  const a = await toScreen(page, 20, -1), b = await toScreen(page, 20, 8), c = await toScreen(page, 14, 12)
  // a real Pencil stroke arrives over many frames, so fire one event per frame
  await page.getByTestId('field').evaluate(async (svg, pts) => {
    const frame = () => new Promise((r) => requestAnimationFrame(r))
    const fire = async (type: string, p: { x: number; y: number }) => {
      svg.dispatchEvent(new PointerEvent(type, { bubbles: true, pointerId: 7, pointerType: 'pen', clientX: p.x, clientY: p.y, button: 0, buttons: 1, isPrimary: true }))
      await frame()
    }
    await fire('pointerdown', pts[0])
    for (let i = 1; i <= 10; i++) await fire('pointermove', { x: pts[0].x + (pts[1].x - pts[0].x) * i / 10, y: pts[0].y + (pts[1].y - pts[0].y) * i / 10 })
    for (let i = 1; i <= 10; i++) await fire('pointermove', { x: pts[1].x + (pts[2].x - pts[1].x) * i / 10, y: pts[1].y + (pts[2].y - pts[1].y) * i / 10 })
    await fire('pointerup', pts[2])
  }, [a, b, c])
  await expect(page.getByTestId('field').locator('[data-action="route"][data-owner="Z"]')).toHaveCount(1)
  // and Z did not move
  const z = await page.getByTestId('field').locator('[data-action="route"][data-owner="Z"] path').first().getAttribute('d')
  expect(z).toMatch(/^M20 1/)
})

test('spin-offs: copy and change, run it from another formation, grouped in the playbook', async ({ page }) => {
  await page.getByLabel('Search plays').fill('mesh')
  await page.getByTestId('open-play').first().click()
  await expect(page.getByTestId('play-editor')).toBeVisible()
  const baseName = await page.getByLabel('Play name').inputValue()

  await page.getByRole('button', { name: 'Make a spin-off of this play' }).click()
  await expect(page.getByLabel('Play name')).toHaveValue(`${baseName} 2`)
  await page.getByLabel('Play name').fill(`${baseName} Wheel`)
  // change it: the back runs a wheel
  if (!(await page.getByRole('button', { name: /Hide details/ }).isVisible())) await page.getByRole('button', { name: /Show details/ }).click()
  await page.getByRole('radio', { name: 'Play', exact: true }).click()
  await expect(page.getByTestId('family').locator('li')).toHaveCount(2)
  await shot(page, '02-spin-off-family')

  await page.getByLabel('Run it from another formation').selectOption('Gun Bunch Rt')
  await expect(page.getByLabel('Play name')).toHaveValue(/Gun Bunch Rt/)
  if (!(await page.getByRole('button', { name: /Hide details/ }).isVisible())) await page.getByRole('button', { name: /Show details/ }).click()
  await page.getByRole('radio', { name: 'Play', exact: true }).click()
  await expect(page.getByTestId('family').locator('li')).toHaveCount(3)
  await shot(page, '03-other-formation')

  await page.getByRole('button', { name: 'Back to playbook' }).click()
  await page.getByLabel('Search plays').fill('')
  await expect(page.locator('[data-variation="true"]')).toHaveCount(2)
  await expect(page.getByTestId('variation-count').first()).toHaveText('+2 spin-offs')
  await page.locator('[data-variation="true"]').first().scrollIntoViewIfNeeded()
  await shot(page, '04-playbook-families')
})

test('imports a pasted call list as real plays', async ({ page }) => {
  await page.getByTestId('open-import').click()
  await page.getByRole('button', { name: 'Try an example list' }).click()
  const rows = page.getByTestId('calls-preview').locator('li')
  await expect(rows).toHaveCount(7)
  await expect(rows.filter({ hasText: 'Gun Trips Rt Mesh' })).toHaveCount(1)
  await page.getByTestId('calls-input').press('End')
  await page.getByTestId('calls-input').type('\nDoubles Banana')
  await expect(rows).toHaveCount(8)
  await expect(rows.last()).toHaveAttribute('data-kind', 'formation')
  await shot(page, '05-import-call-list')
  await page.getByTestId('import-calls').click()
  await expect(page.getByTestId('playbook-toast')).toContainText('Imported 8 plays')
  await page.getByLabel('Search plays').fill('power left')
  await expect(page.getByTestId('play-grid').locator(':scope > li')).toHaveCount(1)
  await page.getByTestId('open-play').first().click()
  await expect(page.getByTestId('field').locator('[data-action="run"]')).toHaveCount(1)
  await shot(page, '06-imported-power-left')
})

test('turns a photo of a drawn play into a play to trace', async ({ page }) => {
  await page.getByTestId('open-import').click()
  await page.getByRole('radio', { name: 'Photos' }).click()
  await page.getByLabel('Starting formation').selectOption('Gun Doubles')
  await page.getByTestId('photos-input').setInputFiles('e2e/fixtures/whiteboard-play.png')
  await expect(page.getByTestId('play-editor')).toBeVisible()
  await expect(page.getByLabel('Play name')).toHaveValue('whiteboard play')
  await expect(page.getByTestId('field').getByTestId('backdrop')).toHaveCount(1)
  // line it up from the panel
  if (!(await page.getByRole('button', { name: /Hide details/ }).isVisible())) await page.getByRole('button', { name: /Show details/ }).click()
  await page.getByRole('radio', { name: 'Play', exact: true }).click()
  await page.getByTestId('adjust-photo').click()
  await expect(page.getByTestId('photo-pill')).toBeVisible()
  const from = await toScreen(page, 0, 5), to = await toScreen(page, 0, 8.5)
  await page.mouse.move(from.x, from.y); await page.mouse.down(); await page.mouse.move(to.x, to.y, { steps: 6 }); await page.mouse.up()
  await shot(page, '07-photo-line-up')
  await page.getByTestId('photo-done').click()
  // trace: tap X, post
  await tapField(page, -20, -1)
  await page.getByTestId('quick-bar').locator('[data-preset="post"]').click()
  await tapField(page, 20, -1)
  await page.getByTestId('quick-bar').locator('[data-preset="go"]').click()
  await expect(page.getByTestId('field').locator('[data-action="route"]')).toHaveCount(2)
  await shot(page, '08-photo-traced')
})

test('saves the playbook as a file and opens it again', async ({ page }) => {
  const before = await page.getByTestId('play-grid').locator(':scope > li').count()
  await page.getByTestId('open-import').click()
  await page.getByRole('radio', { name: 'Play file' }).click()
  const dl = page.waitForEvent('download')
  await page.getByRole('button', { name: 'Save play file' }).click()
  const path = await (await dl).path()
  await page.getByTestId('file-input').setInputFiles(path!)
  await expect(page.getByTestId('file-found')).toContainText(`${before} plays in this file`)
  await page.getByTestId('import-file').click()
  await expect(page.getByTestId('play-grid').locator(':scope > li')).toHaveCount(before * 2)
})
