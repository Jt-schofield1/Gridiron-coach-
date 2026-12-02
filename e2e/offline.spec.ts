import { expect, test } from '@playwright/test'
import { seed } from './seed'

// Runs against the production build (vite preview) so the service worker is active.
test.use({ baseURL: `http://localhost:${process.env.PREVIEW_PORT ?? 4173}` })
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

test('game day with no signal: every core screen, a play, the print sheets and the install manifest', async ({ page, context }, info) => {
  test.setTimeout(120_000)
  const errors: string[] = []
  page.on('pageerror', (e) => errors.push(String(e)))
  // a set-up program with a roster, a depth chart and the starter playbook, while still online
  await seed(page, { players: true, levels: ['middle'], school: 'Jefferson Middle School' })
  await page.evaluate(async () => { await navigator.serviceWorker.ready })
  await page.goto('/playbook')
  await page.getByRole('button', { name: 'Add starter plays' }).click()
  await expect(page.getByTestId('play-grid').locator(':scope > li')).toHaveCount(12)
  await page.goto('/depth')
  await page.getByRole('button', { name: 'Build from roster' }).click()
  await expect(page.getByTestId('depth-row').first()).toBeVisible()
  // give the service worker time to finish precaching every lazy screen, then take the network away
  await page.waitForFunction(async () => (await caches.keys()).some((k) => k.includes('precache')))
  await page.waitForTimeout(1500)

  // the install manifest: name, standalone, and icons that load
  const manifest = await page.evaluate(async () => {
    const href = document.querySelector<HTMLLinkElement>('link[rel=manifest]')!.href
    return (await fetch(href)).json()
  })
  expect(manifest.display).toBe('standalone')
  expect(manifest.short_name).toBe('Gridiron')
  expect(manifest.icons.map((i: { purpose: string }) => i.purpose).sort()).toEqual(['any', 'any', 'maskable'])

  await context.setOffline(true)
  await page.reload()
  await expect(page.getByRole('heading', { name: 'Depth chart', level: 1 })).toBeVisible()
  const nav = (name: string) => page.getByRole('navigation', { name: 'Main' }).filter({ visible: true }).getByRole('link', { name, exact: true })
  for (const icon of ['/icon-180.png', '/icon-maskable-512.png', '/icon-512.png']) {
    expect(await page.evaluate(async (u) => (await fetch(u)).ok, icon), icon).toBe(true)
  }

  await nav('Home').click()
  await expect(page.getByRole('heading', { name: /Coach Kowalski/ })).toBeVisible()
  await nav('Playbook').click()
  await expect(page.getByTestId('play-grid').locator(':scope > li')).toHaveCount(12)
  await page.getByTestId('open-play').first().click()
  await expect(page.getByTestId('play-editor')).toBeVisible()
  await page.getByRole('button', { name: 'Back to playbook' }).click()
  await page.getByTestId('open-library').click()
  await expect(page.getByTestId('library-item').first()).toBeVisible()
  await nav('Roster').click()
  await expect(page.getByRole('heading', { name: 'Roster', level: 1 })).toBeVisible()
  await expect(page.getByText('Marcus Hill').first()).toBeVisible()
  await nav(info.project.name === 'ipad' ? 'Depth' : 'Depth chart').click()
  await expect(page.getByTestId('depth-row').first()).toBeVisible()
  await page.getByTestId('print-depth').click()
  await expect(page.getByTestId('print-sheet')).toContainText('M. Hill')
  // a cold load of a deep link while offline comes from the cached shell too
  await page.goto('/print/calls')
  await expect(page.getByTestId('print-sheet')).toContainText('Runs')
  await page.goto('/settings')
  await expect(page.getByRole('heading', { level: 1 })).toBeVisible()
  await page.screenshot({ path: `docs/screenshots/gaps2-${info.project.name}-offline-settings.png` })
  expect(errors).toEqual([])
})
