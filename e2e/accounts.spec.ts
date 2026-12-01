import { expect, test, type Page } from '@playwright/test'

// The app with NO Firebase config (the default): everything local, sign-in and join screens explain that sync is off.
test.skip(!!process.env.FIREBASE_E2E, 'cloud run uses accounts-cloud.spec.ts')

const shot = (page: Page, name: string, project: string) => page.screenshot({ path: `docs/screenshots/accounts-${project}-${name}.png` })

async function onboard(page: Page) {
  await page.goto('/welcome')
  await page.getByPlaceholder('Coach Miller').fill('Dan Kowalski')
  await page.getByTestId('next').click()
  await page.getByPlaceholder('Lincoln High School').fill('Riverside High School')
  await page.getByPlaceholder('Eagles').fill('Hawks')
  await page.getByRole('button', { name: 'Varsity', exact: true }).click()
  await page.getByTestId('next').click()
  await page.getByTestId('next').click()
  await page.getByTestId('next').click()
  await page.getByRole('button', { name: 'Add a coach' }).click()
  await page.getByLabel('Name').fill('Sam Ortiz')
  await page.getByLabel('Email').fill('sam@example.com')
  await page.getByTestId('next').click()
  await page.getByTestId('next').click()
  await page.getByTestId('enter').click({ timeout: 15000 })
  await expect(page.getByRole('heading', { name: /Coach Kowalski/ })).toBeVisible()
}

test('with no cloud config the app is fully local and the staff page says so', async ({ page }, info) => {
  await onboard(page)
  // no sign-in entry when there's nothing to sign in to, and nothing blocks local use
  await expect(page.getByTestId('sync-entry')).toHaveCount(0)
  await page.getByRole('link', { name: 'Staff' }).first().click()
  await expect(page.getByRole('heading', { name: 'Staff', exact: true })).toBeVisible()
  await expect(page.getByTestId('sync-panel')).toContainText('Cloud sync isn’t set up')
  await expect(page.getByText('Sam Ortiz')).toBeVisible()
  await expect(page.getByText('Dan Kowalski')).toBeVisible()
  await page.waitForTimeout(500)
  await shot(page, 'staff-local', info.project.name)
  // the head coach on their own device can still edit everything
  await page.getByRole('link', { name: 'Playbook' }).first().click()
  await expect(page.getByTestId('new-play')).toBeVisible()
  await page.getByRole('link', { name: 'Depth' }).first().click()
  // No roster in this onboarding, so the chart is empty; the head coach still gets the editable instructions, not view-only.
  await expect(page.getByText('Drag a player by the grip')).toBeVisible()
  await expect(page.getByText(/staff can reorder this side/)).toHaveCount(0)
  await expect(page.getByTestId('depth-empty').getByRole('button', { name: 'Go to the Roster' })).toBeVisible()
})

test('sign-in and join screens render without a cloud', async ({ page }, info) => {
  await page.goto('/signin')
  await expect(page.getByRole('heading', { name: 'Your program lives on this device' })).toBeVisible()
  await expect(page.getByTestId('cloud-off')).toBeVisible()
  await page.waitForTimeout(400)
  await shot(page, 'signin-off', info.project.name)

  await page.goto('/join/team123/ABCDEFGHJK')
  await expect(page.getByRole('heading', { name: 'You’re invited' })).toBeVisible()
  await expect(page.getByTestId('cloud-off')).toBeVisible()
  // and the way back works
  await page.getByRole('button', { name: 'Set up a program instead' }).click()
  await expect(page.getByText('Welcome, Coach.')).toBeVisible()
})
