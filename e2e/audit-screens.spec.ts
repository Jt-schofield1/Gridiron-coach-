import { expect, test } from '@playwright/test'
import { seed } from './seed'

// Doc screenshots for the audit fixes: iPad portrait (ipad project) and laptop, both at 2x.
test('audit pages: depth, roster, playbook editor, sim', async ({ page }, info) => {
  test.setTimeout(150_000)
  const shot = async (n: string) => { await page.waitForTimeout(700); await page.screenshot({ path: `docs/screenshots/audit-pages-${info.project.name}-${n}.png` }) }
  await seed(page, { players: true })

  await page.goto('/depth')
  await shot('depth-empty')
  await page.getByRole('button', { name: 'Build from roster' }).click()
  await expect(page.getByRole('heading', { name: 'QB', exact: true })).toBeVisible()
  await page.getByRole('region', { name: 'QB', exact: true }).getByTestId('depth-grip').nth(2).focus()
  await page.keyboard.press('ArrowUp')
  await shot('depth')

  await page.goto('/roster')
  await expect(page.getByTestId('roster-list')).toBeVisible()
  await shot('roster')
  await page.getByRole('button', { name: /Christopher Montgomery-Abernathy/ }).click()
  await shot('roster-dialog')
  await page.keyboard.press('Escape')
  await page.getByRole('button', { name: 'Import' }).click()
  await page.getByLabel('Paste from a spreadsheet').fill('#\tFirst\tLast\tPos\tGrade\n2\tMarcus\tHill\tQB/S\t12\n88\tBen\tWatson\tWR/SS\t9\n44\tAiden\tKing\tLB/TE\t11\n7\tNoah\tPrice\tQB/SS\t11')
  await shot('roster-import')
  await page.keyboard.press('Escape')

  await page.goto('/playbook')
  await page.getByRole('button', { name: 'Add starter plays' }).click()
  await page.getByTestId('play-grid').locator('h2').first().click()
  await expect(page.getByTestId('play-editor')).toBeVisible()
  await shot('playbook-editor')

  await page.emulateMedia({ reducedMotion: 'reduce' })
  await page.goto('/sim')
  await expect(page.locator('canvas')).toBeVisible({ timeout: 60_000 })
  await page.waitForTimeout(2500)
  await shot('sim')
})
