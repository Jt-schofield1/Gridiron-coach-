import { expect, type Page } from '@playwright/test'

export const CLIP = 'src/film/ai/testdata/synth-2plays.mp4'

/**
 * Drop-in add: pick the clip (it is stored and queued at once, no dialog), open it,
 * and optionally stop the automatic breakdown (tests that seed their own plays).
 * Details (opponent, type) are fixed afterwards in the Details sheet, as a coach would.
 */
export async function addFilm(page: Page, o: { opponent?: string; type?: 'Game' | 'Scouting' | 'Practice'; stop?: boolean } = {}) {
  await page.getByTestId('film-input').setInputFiles(CLIP)
  const row = page.getByTestId('film-row').first()
  await expect(row).toBeVisible({ timeout: 20_000 })
  await row.click()
  if (o.stop) {
    await page.getByRole('button', { name: 'Stop' }).or(page.getByRole('button', { name: 'Don’t break it down' })).click()
    await expect(page.getByTestId('breakdown-start')).toBeVisible()
  }
  if (o.opponent !== undefined || o.type) {
    await page.getByTestId('edit-details').click()
    const sheet = page.getByRole('dialog', { name: 'Film details' })
    if (o.type) await sheet.getByRole('radio', { name: o.type }).click()
    if (o.opponent !== undefined) await sheet.getByPlaceholder(/Central Catholic|Tuesday/).fill(o.opponent)
    await page.getByTestId('save-details').click()
    await expect(sheet).toHaveCount(0)
  }
}
