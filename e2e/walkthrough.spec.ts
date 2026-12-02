import { expect, test, type Page } from '@playwright/test'
import { seed } from './seed'

/**
 * A brand-new middle school coach, start to finish: onboarding, home, playbook (edit + library),
 * roster (add, edit, import), depth chart drag, staff, settings, sign-in and the film room's front door.
 * Screenshots: docs/screenshots/walkthrough-{laptop|ipad}-NN-name.png
 */

async function drag(page: Page, from: { x: number; y: number }, ...to: { x: number; y: number }[]) {
  await page.mouse.move(from.x, from.y)
  await page.mouse.down()
  let cur = from
  for (const t of to) {
    for (let i = 1; i <= 10; i++) await page.mouse.move(cur.x + ((t.x - cur.x) * i) / 10, cur.y + ((t.y - cur.y) * i) / 10)
    cur = t
  }
  await page.mouse.up()
}

const nav = (page: Page, name: string) => page.getByRole('navigation', { name: 'Main' }).filter({ visible: true }).getByRole('link', { name, exact: true })

test('a new middle school coach walks the whole app', async ({ page }, info) => {
  test.setTimeout(180_000)
  const errors: string[] = []
  page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()) })
  page.on('pageerror', (e) => errors.push(String(e)))
  let n = 0
  const shot = async (name: string) => {
    await page.waitForTimeout(700)
    n++
    await page.screenshot({ path: `docs/screenshots/walkthrough-${info.project.name}-${String(n).padStart(2, '0')}-${name}.png` })
  }

  // ---------------------------------------------------------------- onboarding
  await page.goto('/')
  await expect(page).toHaveURL(/welcome/)
  await page.getByPlaceholder('Coach Miller').fill('Dana Whitfield')
  await page.getByRole('button', { name: 'Teach players visually' }).click()
  await shot('welcome')
  await page.getByTestId('next').click()
  await page.getByLabel('School').fill('Jefferson Middle School')
  await page.getByLabel('Mascot').fill('Jaguars')
  await page.getByRole('button', { name: 'Middle school' }).click()
  await shot('program')
  await page.getByTestId('next').click()
  await shot('colors')
  await page.getByTestId('next').click()
  await shot('schemes')
  await page.getByTestId('next').click()
  await page.getByRole('button', { name: 'Add a coach' }).click()
  await page.getByLabel('Name').fill('Luis Ortega')
  await page.getByLabel('Email').fill('luis@example.com')
  await shot('staff')
  await page.getByTestId('next').click()
  await page.getByRole('button', { name: /sample roster/i }).click()
  await expect(page.getByText(/20 players found/)).toBeVisible()
  await shot('roster')
  await page.getByTestId('next').click()
  await expect(page.getByTestId('enter')).toBeVisible({ timeout: 15_000 })
  await shot('build')
  await page.getByTestId('enter').click()

  // ---------------------------------------------------------------- home
  await expect(page.getByRole('heading', { name: /Coach Whitfield/ })).toBeVisible()
  await shot('home')

  // ---------------------------------------------------------------- playbook
  await nav(page, 'Playbook').click()
  await expect(page.getByTestId('playbook')).toBeVisible()
  await shot('playbook')
  await page.getByRole('radiogroup', { name: 'Side of the ball' }).getByRole('radio', { name: 'Offense' }).click()
  await page.getByTestId('open-play').first().click()
  await expect(page.getByTestId('play-editor')).toBeVisible()
  await shot('play-editor')
  // redraw the X receiver's route with a pointer drag (finger or Pencil on iPad)
  const field = page.getByTestId('field')
  await page.locator('[data-tool="route"]').click()
  const x = (await field.locator('[data-player="X"]').first().boundingBox())!
  const from = { x: x.x + x.width / 2, y: x.y + x.height / 2 }
  await drag(page, from, { x: from.x, y: from.y - 120 }, { x: from.x + 70, y: from.y - 170 })
  await expect(field.locator('[data-action="route"][data-owner="X"]').first()).toBeVisible()
  await shot('play-edited')
  await page.getByRole('button', { name: 'Back to playbook' }).click()
  await expect(page.getByTestId('playbook')).toBeVisible()
  await page.getByTestId('open-library').click()
  await expect(page.getByTestId('library')).toBeVisible()
  await shot('library')
  await page.getByTestId('library').getByRole('button', { name: /Back|Close/ }).first().click()
  await expect(page.getByTestId('playbook')).toBeVisible()

  // ---------------------------------------------------------------- roster
  await nav(page, 'Roster').click()
  await expect(page.getByRole('heading', { name: 'Roster', level: 1 })).toBeVisible()
  await shot('roster-page')
  await page.getByRole('button', { name: /Add player/ }).click()
  const dlg = page.getByTestId('player-dialog')
  await dlg.getByLabel('First name').fill('Christopher')
  await dlg.getByLabel('Last name').fill('Montgomery-Abernathy')
  await dlg.getByLabel('Number').fill('2')
  // a jersey number already taken at this level is called out before saving
  await expect(dlg.getByText('Marcus Hill also wears 2')).toBeVisible()
  await dlg.getByLabel('Grade').fill('7')
  await dlg.getByLabel('Positions').fill('QB/LB')
  await shot('add-player')
  await dlg.getByRole('button', { name: 'Add player' }).click()
  await expect(dlg).toHaveCount(0)
  await expect(page.getByTestId('roster-toast')).toContainText('Added Christopher Montgomery-Abernathy')
  await page.getByRole('button', { name: /Marcus Hill/ }).first().click()
  await page.getByTestId('player-dialog').getByRole('button', { name: 'Injured' }).click()
  await shot('edit-player')
  await page.getByTestId('player-dialog').getByRole('button', { name: 'Save', exact: true }).click()
  await expect(page.getByTestId('roster-toast')).toContainText('Saved Marcus Hill')
  await page.getByRole('button', { name: /Import/ }).first().click()
  await page.getByTestId('import-dialog').locator('textarea').fill('#\tFirst\tLast\tPos\tGrade\n14\tSam\tRivera\tWR/CB\t8\n2\tMarcus\tHill\tQB/S\t8\n90\tJordan\tLee\tDL\t7')
  await shot('import')
  await page.getByTestId('import-commit').click()
  await expect(page.getByTestId('roster-toast')).toContainText('New players are at the bottom of the depth chart')
  await shot('imported')

  // ---------------------------------------------------------------- depth chart
  await page.getByTestId('roster-toast').getByRole('button', { name: 'See depth chart' }).click()
  await expect(page.getByRole('heading', { name: 'Depth chart', level: 1 })).toBeVisible()
  await expect(page.getByTestId('depth-hurt')).toContainText('Marcus Hill is injured')
  const qb = page.locator('section[aria-labelledby="slot-QB"]')
  const rows = qb.getByTestId('depth-row')
  // the player added by hand is already on the chart, at the bottom of his slot
  await expect(rows.last()).toContainText('Christopher Montgomery-Abernathy')
  await shot('depth')
  // the injury warning offers the usual fix, and it can be taken back
  await page.getByTestId('depth-hurt').getByRole('button', { name: 'Start Noah Price' }).click()
  await expect(rows.first()).toContainText('Noah Price')
  await expect(page.getByTestId('depth-hurt')).toHaveCount(0)
  await page.getByTestId('depth-toast').getByRole('button', { name: 'Undo' }).click()
  await expect(rows.first()).toContainText('Marcus Hill')
  await expect(page.getByTestId('depth-hurt')).toBeVisible()
  await page.waitForTimeout(600) // let the warning and rows settle before measuring the drag
  const g = (await qb.getByTestId('depth-grip').nth(1).boundingBox())!
  const top = (await rows.nth(0).boundingBox())!
  await drag(page, { x: g.x + g.width / 2, y: g.y + g.height / 2 }, { x: g.x + g.width / 2, y: top.y + 4 })
  await expect(rows.first()).toContainText('Noah Price')
  await shot('depth-dragged')
  // Rebuild throws away hand-made order, so it offers Undo
  await page.getByRole('button', { name: 'Rebuild from roster' }).click()
  await page.getByTestId('depth-toast').getByRole('button', { name: 'Undo' }).click()
  await expect(rows.first()).toContainText('Noah Price')

  // ---------------------------------------------------------------- staff, settings
  await nav(page, 'Staff').click()
  await expect(page.getByRole('heading', { name: 'Staff', exact: true })).toBeVisible()
  await shot('staff-page')
  await nav(page, 'Settings').click()
  await expect(page.getByRole('heading', { name: 'Settings', level: 1 })).toBeVisible()
  await shot('settings')

  // ---------------------------------------------------------------- film (entry only)
  await nav(page, 'Film').click()
  await expect(page.getByTestId('film-room')).toBeVisible()
  await shot('film')

  // ---------------------------------------------------------------- sign in (sync not configured in dev)
  await page.goto('/signin')
  await expect(page.getByRole('heading', { name: 'Your program lives on this device' })).toBeVisible()
  await expect(page.getByText(/Firebase/)).toHaveCount(0)
  await shot('signin')
  await page.getByTestId('cloud-off').getByRole('button', { name: 'Back to Jaguars' }).click()
  await expect(page.getByRole('heading', { name: /Coach Whitfield/ })).toBeVisible()

  // ---------------------------------------------------------------- iPad turned sideways
  if (info.project.name === 'ipad') {
    await page.setViewportSize({ width: 1194, height: 834 })
    await shot('landscape-home')
    await nav(page, 'Playbook').click()
    await page.getByTestId('open-play').first().click()
    await expect(page.getByTestId('play-editor')).toBeVisible()
    const box = (await page.getByTestId('field').boundingBox())!
    expect(box.width).toBeGreaterThan(500)
    await shot('landscape-editor')
  }

  expect(errors, errors.join('\n')).toEqual([])
})

test('edge cases a real season throws at it: 80 players, long names, shared numbers, then an empty roster', async ({ page }, info) => {
  test.setTimeout(120_000)
  let n = 0
  const shot = async (name: string) => {
    await page.waitForTimeout(700)
    n++
    await page.screenshot({ path: `docs/screenshots/walkthrough-${info.project.name}-edge-${String(n).padStart(2, '0')}-${name}.png` })
  }
  const go = (name: RegExp) => page.getByRole('navigation', { name: 'Main' }).filter({ visible: true }).getByRole('link', { name }).click()
  await seed(page)
  await page.evaluate(async () => {
    const { db } = await import('/src/data/db.ts')
    const { autoDepth } = await import('/src/roster/autoDepth.ts')
    await db.team.update('team', { levels: ['middle'], school: 'Jefferson Middle School', mascot: 'Jaguars' })
    const pos = [['QB', 'LB'], ['RB', 'CB'], ['WR', 'FS'], ['OL', 'DT'], ['OL', 'DE'], ['TE', 'LB'], ['WR', 'CB'], ['RB', 'SS'], ['K', 'P'], ['DL']]
    const players = Array.from({ length: 80 }, (_, i) => ({
      id: `e${i}`, number: (i % 60) + 1,
      first: i === 3 ? 'Maximilian-Alexander' : `Player${i}`, last: i === 3 ? 'Vanderbilt-Oyelaran-Castellanos' : `Lastname${i}`,
      positions: pos[i % pos.length], level: 'middle', status: i % 17 === 0 ? 'injured' : i % 11 === 0 ? 'limited' : 'active', grade: 7 + (i % 2),
    }))
    await db.players.clear(); await db.players.bulkPut(players as never)
    await db.depth.clear(); await db.depth.bulkPut(autoDepth(players as never, 'middle'))
  })
  await page.goto('/roster')
  await expect(page.getByRole('heading', { name: 'Roster', level: 1 })).toBeVisible()
  await expect(page.getByTestId('roster-list').locator('li')).toHaveCount(80)
  await shot('roster-80')
  // nothing spills sideways on a crowded roster
  expect(await page.evaluate(() => { const m = document.querySelector('main')!; return m.scrollWidth - m.clientWidth })).toBeLessThanOrEqual(1)
  // the long name; #4 is shared with player 63 (numbers wrap at 60)
  await page.getByRole('button', { name: /Maximilian-Alexander/ }).click()
  await expect(page.getByTestId('player-dialog').getByText(/Player63 Lastname63 also wears 4/)).toBeVisible()
  await shot('long-name-shared-number')
  await page.keyboard.press('Escape')
  await expect(page.getByTestId('player-dialog')).toHaveCount(0)
  await page.locator('main').evaluate((m) => m.scrollTo({ top: 99999 }))
  await go(/^Depth/)
  await expect(page.getByRole('heading', { name: 'Depth chart', level: 1 })).toBeVisible()
  // a new screen opens at the top, not wherever the roster was scrolled to
  await expect.poll(() => page.evaluate(() => document.querySelector('main')!.scrollTop)).toBe(0)
  await shot('depth-80')

  // an empty roster: every screen says what to do next
  await page.evaluate(async () => { const { db } = await import('/src/data/db.ts'); await db.players.clear(); await db.depth.clear() })
  await expect(page.getByTestId('depth-empty')).toBeVisible()
  await shot('depth-empty')
  await page.getByTestId('depth-empty').getByRole('button', { name: 'Go to the Roster' }).click()
  await expect(page.getByTestId('roster-empty')).toBeVisible()
  await shot('roster-empty')
  await go(/^Home$/)
  await expect(page.getByRole('heading', { name: 'Get your roster in' })).toBeVisible()
  await shot('home-empty')
})
