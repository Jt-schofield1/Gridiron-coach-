import { expect, test, type Page } from '@playwright/test'
import { seed } from './seed'

const shot = async (page: Page, project: string, name: string) => {
  await page.waitForTimeout(400)
  await page.screenshot({ path: `docs/screenshots/library-${project}-${name}.png` })
}

test('browse the library, add an offense play and a defensive call, then edit one', async ({ page }, info) => {
  test.setTimeout(90_000)
  const project = info.project.name
  await page.emulateMedia({ reducedMotion: 'reduce' })
  await seed(page)
  await page.goto('/playbook')
  await expect(page.getByTestId('playbook')).toBeVisible()

  // open the library: offense first, grouped by concept
  await page.getByTestId('open-library').click()
  const lib = page.getByTestId('library')
  await expect(lib).toBeVisible()
  await expect(page).toHaveURL(/library=O/)
  await expect(lib.getByRole('tab', { name: /Offense/ })).toHaveAttribute('aria-selected', 'true')
  await expect(lib.getByRole('heading', { name: 'Inside Zone', level: 2 })).toBeVisible()
  await shot(page, project, 'offense')

  // filter: passes only, then search
  await lib.getByRole('radiogroup', { name: 'Run or pass' }).getByRole('radio', { name: 'Passes' }).click()
  await expect(lib.getByRole('heading', { name: 'Inside Zone', level: 2 })).toHaveCount(0)
  await expect(lib.getByRole('heading', { name: 'Mesh', level: 2 })).toBeVisible()
  await lib.getByLabel('Search the library').fill('mesh doubles')
  const items = lib.getByTestId('library-item')
  await expect(items).toHaveCount(1)
  await expect(items.first()).toContainText('Gun Doubles Mesh')

  // touch targets
  for (const b of await lib.getByRole('button').all()) {
    if (!(await b.isVisible())) continue
    const box = (await b.boundingBox())!
    expect(box.height, await b.innerText()).toBeGreaterThanOrEqual(44)
  }

  // preview, then add from the preview
  await items.first().getByRole('button', { name: 'Preview Gun Doubles Mesh' }).click()
  const dialog = page.getByRole('dialog', { name: 'Gun Doubles Mesh' })
  await expect(dialog).toBeVisible()
  await shot(page, project, 'preview')
  await dialog.getByTestId('library-detail-add').click()
  await expect(dialog).toHaveCount(0)
  await expect(page.getByTestId('library-toast')).toContainText('Added Gun Doubles Mesh as call 1')
  await expect(items.first()).toContainText('In playbook')

  // defense: filter by front and coverage, add straight from the tile
  await lib.getByRole('tab', { name: /Defense/ }).click()
  await expect(page).toHaveURL(/library=D/)
  await expect(lib.getByTestId('library-group')).toHaveCount(8)
  await shot(page, project, 'defense')
  await lib.getByRole('group', { name: 'Front' }).getByRole('button', { name: '3-4 Okie' }).click()
  await lib.getByRole('group', { name: 'Coverage' }).getByRole('button', { name: 'Cover 2', exact: true }).click()
  await lib.getByRole('group', { name: 'Pressure' }).getByRole('button', { name: 'Mike blitz' }).click()
  await expect(items).toHaveCount(1)
  await expect(items.first()).toContainText('3-4 Okie Cover 2 Mike blitz')
  await items.first().getByTestId('library-add').click()
  await expect(page.getByTestId('library-toast')).toContainText('Added 3-4 Okie Cover 2 Mike blitz as call 2')
  await expect(items.first()).toContainText('In playbook')
  await shot(page, project, 'added')

  // back in the playbook, both are there
  await lib.getByRole('button', { name: 'Back to playbook' }).click()
  await expect(page.getByTestId('playbook')).toBeVisible()
  const rows = page.getByTestId('play-grid').locator(':scope > li')
  await expect(rows).toHaveCount(2)
  await expect(rows.filter({ hasText: 'Gun Doubles Mesh' })).toHaveCount(1)
  await expect(rows.filter({ hasText: '3-4 Okie Cover 2 Mike blitz' })).toHaveCount(1)
  await shot(page, project, 'playbook')

  // the copy is an ordinary, editable play
  await rows.filter({ hasText: '3-4 Okie Cover 2 Mike blitz' }).getByTestId('open-play').click()
  await expect(page.getByTestId('play-editor')).toBeVisible()
  await expect(page.getByTestId('field').locator('[data-player]').first()).toBeVisible()
  await shot(page, project, 'editor')

  // and "Open it" from the library goes straight to the editor
  await page.goto('/playbook?library=O')
  await page.getByLabel('Search the library').fill('i right power')
  await page.getByTestId('library-item').first().getByTestId('library-add').click()
  await page.getByTestId('library-toast').getByRole('button', { name: 'Open it' }).click()
  await expect(page.getByTestId('play-editor')).toBeVisible()
  await expect(page).toHaveURL(/play=/)
})
