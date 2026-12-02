import { expect, test, type Page } from '@playwright/test'
import { seed } from './seed'

/**
 * The second round of coach gaps: adding a player to a depth-chart spot by hand, the recommended
 * starter playbook, plain-language play editor, and the game-day print sheets.
 * Screenshots: docs/screenshots/gaps2-{laptop|ipad}-*.png
 */

const shot = async (page: Page, name: string) => {
  await page.waitForTimeout(500)
  await page.screenshot({ path: `docs/screenshots/gaps2-${test.info().project.name}-${name}.png` })
}

test('depth chart: put an unlisted player in a spot by hand, with Undo, and never twice', async ({ page }) => {
  const errors: string[] = []
  page.on('pageerror', (e) => errors.push(String(e)))
  await seed(page, { players: true, levels: ['middle'], school: 'Jefferson Middle School' })
  await page.goto('/depth')
  await page.getByRole('button', { name: 'Build from roster' }).click()
  await page.getByRole('radio', { name: 'Special teams' }).click()

  // nobody kicks on this roster: the K spot is empty and offers Add player
  const k = page.getByRole('region', { name: 'K', exact: true })
  await expect(k.getByText('Nobody listed yet.')).toBeVisible()
  const addK = page.getByRole('button', { name: 'Add a player at K', exact: true })
  const box = (await addK.boundingBox())!
  expect(box.height).toBeGreaterThanOrEqual(44)
  await addK.click()
  const dialog = page.getByTestId('add-to-slot')
  await expect(dialog).toBeVisible()
  // search by number, then by name
  await dialog.getByLabel('Search players by name or number').fill('4')
  await expect(dialog.getByTestId('pick-player')).toHaveCount(1)
  await expect(dialog.getByTestId('pick-player')).toContainText('Tyler Smith')
  // his other spots are spelled out
  await expect(dialog.getByTestId('pick-player')).toContainText(/Listed at RB \d\w\w, WLB/)
  await dialog.getByLabel('Search players by name or number').fill('')
  for (const r of await dialog.getByTestId('pick-player').all()) expect((await r.boundingBox())!.height).toBeGreaterThanOrEqual(44)
  await shot(page, 'depth-add-picker')
  await dialog.getByLabel('Search players by name or number').fill('smith')
  await dialog.getByTestId('pick-player').click()
  await expect(dialog).toBeHidden()
  await expect(k.getByTestId('depth-row')).toHaveCount(1)
  await expect(k.getByTestId('depth-row')).toContainText('Tyler Smith')
  const toast = page.getByTestId('depth-toast')
  await expect(toast).toContainText('Tyler Smith added at K, 1st')
  await shot(page, 'depth-added')

  // Undo takes it back
  await toast.getByRole('button', { name: 'Undo' }).click()
  await expect(k.getByTestId('depth-row')).toHaveCount(0)

  // add again; then he can't be added to the same spot twice
  await addK.click()
  await dialog.getByLabel('Search players by name or number').fill('Tyler')
  await dialog.getByTestId('pick-player').click()
  await expect(k.getByTestId('depth-row')).toHaveCount(1)
  await addK.click()
  await dialog.getByLabel('Search players by name or number').fill('Tyler')
  await expect(dialog.getByTestId('pick-player')).toBeDisabled()
  await expect(dialog.getByTestId('pick-player')).toContainText('Already 1st at K')
  await page.keyboard.press('Escape')
  await expect(dialog).toBeHidden()

  // the same player can still back up another spot
  await page.getByRole('button', { name: 'Add a player at P', exact: true }).click()
  await dialog.getByLabel('Search players by name or number').fill('Tyler')
  await expect(dialog.getByTestId('pick-player')).toContainText(/Listed at RB \d/)
  await expect(dialog.getByTestId('pick-player')).toContainText('K 1st')
  await dialog.getByTestId('pick-player').click()
  await expect(page.getByRole('region', { name: 'P', exact: true }).getByTestId('depth-row')).toContainText('Tyler Smith')

  // take him off K, then Undo
  await k.getByRole('button', { name: 'Take Tyler Smith off K' }).click()
  await expect(k.getByTestId('depth-row')).toHaveCount(0)
  await expect(toast).toContainText('taken off K')
  await toast.getByRole('button', { name: 'Undo' }).click()
  await expect(k.getByTestId('depth-row')).toHaveCount(1)

  // survives a reload (saved, not just on screen)
  await page.reload()
  await page.getByRole('radio', { name: 'Special teams' }).click()
  await expect(page.getByRole('region', { name: 'K', exact: true }).getByTestId('depth-row')).toContainText('Tyler Smith')
  expect(errors).toEqual([])
})

test('a middle school program starts with an age-appropriate playbook; others can add the rest', async ({ page }) => {
  await seed(page, { levels: ['middle'], school: 'Jefferson Middle School' })
  await page.goto('/playbook')
  await page.getByRole('button', { name: 'Add starter plays' }).click()
  const rows = page.getByTestId('play-grid').locator(':scope > li')
  await expect(rows).toHaveCount(12)
  await expect(page.getByTestId('play-grid')).toContainText('Gun Trips Rt Inside Zone Rt')
  await expect(page.getByTestId('play-grid')).toContainText('4-3 Over Cover 3 Sky')
  // nothing that asks a 7th grader to read a defender or run a full-field progression
  await expect(page.getByTestId('play-grid')).not.toContainText(/Zone Read|Speed Option|Y-Cross|Quarters/)
  await expect(page.getByTestId('recommended-hint')).toHaveCount(0)
  await shot(page, 'playbook-middle')

  // delete one, and the hint offers just that one back (no duplicates of the rest)
  await page.getByRole('button', { name: 'More actions for Gun Doubles Four Verts' }).click()
  await page.getByRole('menuitem', { name: 'Delete' }).click()
  await expect(rows).toHaveCount(11)
  await expect(page.getByTestId('recommended-hint')).toContainText("1 play recommended for middle school isn't in your playbook yet.")
  await page.getByTestId('recommended-hint').getByRole('button', { name: 'Review' }).click()
  const sheet = page.getByRole('dialog', { name: 'Recommended plays' })
  await expect(sheet.getByTestId('recommended-row')).toHaveCount(12)
  await expect(sheet.getByRole('checkbox', { name: /Gun Trips Rt Inside Zone Rt/ })).toBeDisabled()
  await expect(sheet.getByRole('checkbox', { name: /Gun Doubles Four Verts/ })).toHaveAttribute('aria-checked', 'true')
  await shot(page, 'recommended-sheet')
  await sheet.getByTestId('add-recommended').click()
  await expect(rows).toHaveCount(12)
  await expect(page.getByTestId('playbook-toast')).toContainText('Added 1 play')
  await expect(page.getByTestId('recommended-hint')).toHaveCount(0)
  // call numbers stay unique
  const nums = await page.getByTestId('play-grid').locator(':scope > li .font-jersey').allTextContents()
  expect(new Set(nums).size).toBe(nums.length)
})

test('a varsity program with older plays gets a one-tap review that keeps the coach\'s edits', async ({ page }) => {
  await seed(page)
  await page.goto('/playbook')
  await page.getByRole('button', { name: 'Add starter plays' }).click()
  const rows = page.getByTestId('play-grid').locator(':scope > li')
  await expect(rows.first()).toBeVisible()
  await page.waitForTimeout(500)
  const total = await rows.count()
  expect(total).toBeGreaterThan(25)
  // rename one: the coach's version stays and isn't offered again
  await page.getByTestId('open-play').filter({ hasText: 'Gun Bunch Rt Stick' }).click()
  await page.getByLabel('Play name').fill('Bunch Stick Alert')
  await page.getByRole('button', { name: 'Back to playbook' }).click()
  await expect(page.getByTestId('play-grid')).toContainText('Bunch Stick Alert')
  await expect(page.getByTestId('recommended-hint')).toHaveCount(0)
  await expect(rows).toHaveCount(total)
})

test('play editor: plain-language timing and lengths, flip with Undo, rename and delete', async ({ page }, info) => {
  await seed(page, { levels: ['middle'], school: 'Jefferson Middle School' })
  await page.goto('/playbook')
  await page.getByRole('button', { name: 'Add starter plays' }).click()
  await page.getByTestId('open-play').filter({ hasText: 'Gun Trips Rt Inside Zone Rt' }).click()
  await expect(page.getByTestId('play-editor')).toBeVisible()
  // the name reads as editable without hovering
  const name = page.getByLabel('Play name')
  await expect(name).toHaveCSS('border-bottom-style', 'dashed')
  await expect(page.getByTestId('save-state')).toBeVisible()

  if (info.project.name === 'ipad') await page.getByRole('button', { name: /Show details/ }).click()
  // select the running back
  const rb = page.getByTestId('field').locator('[data-player="RB"]').first()
  const b = (await rb.boundingBox())!
  await page.mouse.click(b.x + b.width / 2, b.y + b.height / 2)
  const panel = page.getByRole('complementary', { name: 'Play details' })
  await expect(panel.getByText('When to start').first()).toBeVisible()
  const when = panel.getByRole('radiogroup', { name: 'When RB goes' }).first()
  await expect(when.getByRole('radio', { name: 'At the snap' })).toBeVisible()
  await expect(panel.getByText(/\d+ yd/).first()).toBeVisible()
  await expect(panel).not.toContainText(/\d pts?\b/)
  await expect(panel).not.toContainText('+.3s')
  for (const r of await when.getByRole('radio').all()) expect((await r.boundingBox())!.height).toBeGreaterThanOrEqual(44)
  await when.getByRole('radio', { name: '0.3 sec later' }).click()
  await expect(panel.getByTestId('start-explain').first()).toContainText('Waits 0.3 sec after the snap')
  await shot(page, 'editor-timing')

  // flip: the toast carries Undo
  const rbNow = () => page.getByTestId('field').locator('[data-player="RB"]').first().innerHTML()
  const before = await rbNow()
  await page.getByRole('button', { name: /Flip play/ }).click()
  await expect(page.getByRole('status').filter({ hasText: 'Play flipped left to right' })).toBeVisible()
  expect(await rbNow()).not.toBe(before)
  await page.getByRole('status').filter({ hasText: 'Play flipped' }).getByRole('button', { name: 'Undo' }).click()
  await expect.poll(rbNow).toBe(before)

  // rename, then find it again in the list
  await name.fill('Trips 21 Zone')
  await name.press('Enter')
  await page.getByRole('button', { name: 'Back to playbook' }).click()
  await page.getByLabel('Search plays').fill('21 zone')
  await expect(page.getByTestId('play-grid').locator(':scope > li')).toHaveCount(1)
  await page.getByTestId('open-play').click()

  // delete from the details panel, then Undo from the list
  if (info.project.name === 'ipad') await page.getByRole('button', { name: /Show details/ }).click()
  await panel.getByRole('radio', { name: 'Play', exact: true }).click()
  await panel.getByRole('button', { name: 'Delete play' }).click()
  await expect(page.getByTestId('playbook')).toBeVisible()
  await expect(page.getByTestId('playbook-toast')).toContainText('Deleted Trips 21 Zone')
  await page.getByTestId('playbook-toast').getByRole('button', { name: 'Undo' }).click()
  await expect(page.getByTestId('play-grid').locator(':scope > li')).toHaveCount(1)
})

test('game-day print sheets: depth chart, roster and call sheet fit the page in black and white', async ({ page, browserName }, info) => {
  test.setTimeout(90_000)
  await seed(page, { players: true, levels: ['middle'], school: 'Jefferson Middle School' })
  await page.goto('/depth')
  await page.getByRole('button', { name: 'Build from roster' }).click()
  await expect(page.getByTestId('depth-row').first()).toBeVisible()
  await page.goto('/playbook')
  await page.getByRole('button', { name: 'Add starter plays' }).click()
  await expect(page.getByTestId('play-grid').locator(':scope > li')).toHaveCount(12)

  // from the depth chart's Print button
  await page.goto('/depth')
  await page.getByTestId('print-depth').click()
  await expect(page).toHaveURL(/\/print\/depth/)
  const sheet = page.getByTestId('print-sheet')
  await expect(sheet).toContainText('Depth chart')
  await expect(sheet).toContainText('Jefferson Hawks')
  await expect(sheet).toContainText('M. Hill')
  await expect(sheet).toContainText('Limited') // availability as a word, not a color
  await shot(page, 'print-depth-screen')

  // from the roster's Print button, and the playbook's Print > Call sheet
  await page.goto('/roster')
  await page.getByTestId('print-roster').click()
  await expect(page).toHaveURL(/\/print\/roster/)
  await expect(sheet).toContainText('Montgomery-Abernathy, Christopher')
  await page.goto('/playbook')
  await page.getByRole('button', { name: 'Print' }).click()
  await page.getByRole('radio', { name: 'Call sheet' }).click()
  await page.getByTestId('download-pdf').click()
  await expect(page).toHaveURL(/\/print\/calls/)
  await expect(sheet).toContainText('Runs')
  await expect(sheet).toContainText('Coverages')

  // the downloadable PDFs: wristband (cards + coach sheet) and play diagrams
  for (const [kind, file] of [['QB wristband', 'wristband-3x5.pdf'], ['Play diagrams', 'play-diagrams.pdf']] as const) {
    await page.goto('/playbook')
    await page.getByRole('button', { name: 'Print' }).click()
    await page.getByRole('radio', { name: kind }).click()
    const download = page.waitForEvent('download')
    await page.getByTestId('download-pdf').click()
    const d = await download
    expect(d.suggestedFilename()).toBe(file)
    if (info.project.name === 'laptop') await d.saveAs(`test-results/gaps2-${file}`)
  }

  if (browserName !== 'chromium') return
  await page.emulateMedia({ media: 'print' })
  for (const kind of ['depth', 'roster', 'calls']) {
    await page.goto(`/print/${kind}`)
    await expect(sheet).toBeVisible()
    await expect(page.getByTestId('print-now')).toBeHidden() // the toolbar doesn't print
    // nothing runs off the side of the page
    const overflow = await sheet.evaluate((el) => [...el.querySelectorAll('*')].filter((c) => c.getBoundingClientRect().right > el.getBoundingClientRect().right + 1).length)
    expect(overflow, kind).toBe(0)
    // no ink-heavy fills: every background inside the sheet is white or transparent
    const fills = await sheet.evaluate((el) => [...el.querySelectorAll('*'), el].map((c) => getComputedStyle(c).backgroundColor).filter((c) => c !== 'rgba(0, 0, 0, 0)' && c !== 'rgb(255, 255, 255)'))
    expect(fills, kind).toEqual([])
    if (info.project.name === 'laptop') await page.pdf({ path: `test-results/gaps2-print-${kind}.pdf`, format: 'Letter', printBackground: true })
  }
})
