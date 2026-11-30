import { expect, test } from '@playwright/test'

// Runs against the production build (vite preview) so the service worker is active.
test.use({ baseURL: 'http://localhost:4173' })
test('app shell and local data work with no network (sideline mode)', async ({ page, context }, info) => {
  test.skip(info.project.name !== 'laptop')
  await page.goto('/')
  await page.waitForFunction(() => navigator.serviceWorker?.controller != null || navigator.serviceWorker?.ready, null, { timeout: 15000 })
  await page.evaluate(async () => { await navigator.serviceWorker.ready })
  await page.reload()
  await expect(page.getByText('Welcome, Coach.')).toBeVisible()
  await context.setOffline(true)
  await page.reload()
  await expect(page.getByText('Welcome, Coach.')).toBeVisible()
  await page.screenshot({ path: 'docs/screenshots/laptop-offline.png' })
})
