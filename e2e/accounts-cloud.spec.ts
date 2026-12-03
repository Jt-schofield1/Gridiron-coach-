import { expect, test, type Browser, type Page } from '@playwright/test'

/**
 * Accounts, invites, roles and sync end to end against the Firebase emulators (Auth + Firestore).
 *   npm run test:e2e:cloud
 * Skipped in the normal run (no Firebase config there).
 */
test.skip(!process.env.FIREBASE_E2E, 'needs the Firebase emulators: npm run test:e2e:cloud')
test.setTimeout(180_000)

const PROJECT = 'demo-gridiron'
const AUTH = `http://127.0.0.1:${process.env.FIREBASE_AUTH_PORT ?? 9099}`
const shot = (page: Page, name: string, project: string) => page.screenshot({ path: `docs/screenshots/accounts-${project}-${name}.png` })

/** The auth emulator keeps the sign-in emails it "sent"; open the newest one for this address. */
async function openEmailLink(page: Page, email: string) {
  let link: string | undefined
  await expect.poll(async () => {
    const res = await fetch(`${AUTH}/emulator/v1/projects/${PROJECT}/oobCodes`)
    const { oobCodes } = await res.json() as { oobCodes: { email: string; oobLink: string; requestType: string }[] }
    link = oobCodes.filter((c) => c.email === email && c.requestType === 'EMAIL_SIGNIN').at(-1)?.oobLink
    return !!link
  }, { timeout: 10000 }).toBe(true)
  // The emulator link carries the continue URL; real Firebase redirects there with the code appended.
  const u = new URL(link!)
  const cont = new URL(u.searchParams.get('continueUrl')!)
  for (const k of ['apiKey', 'oobCode', 'mode', 'lang']) if (u.searchParams.get(k)) cont.searchParams.set(k, u.searchParams.get(k)!)
  await page.goto(cont.toString())
}

async function signInByEmail(page: Page, email: string) {
  await page.getByPlaceholder('coach@school.org').fill(email)
  await page.getByTestId('send-link').click()
  await expect(page.getByRole('heading', { name: 'Check your email' })).toBeVisible()
  await openEmailLink(page, email)
}

async function newDevice(browser: Browser, info: { project: { use: object } }) {
  const ctx = await browser.newContext({ ...info.project.use })
  await ctx.grantPermissions(['clipboard-read', 'clipboard-write']).catch(() => {})
  return ctx.newPage()
}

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
  await page.getByTestId('next').click()
  await page.getByRole('button', { name: 'Try a sample roster' }).click()
  await page.getByTestId('next').click()
  await page.getByTestId('enter').click({ timeout: 15000 })
  await expect(page.getByRole('heading', { name: /Coach Kowalski/ })).toBeVisible()
}

async function invite(head: Page, role: string) {
  await head.getByRole('link', { name: 'Staff' }).first().click()
  await head.getByTestId('invite-panel').getByRole('combobox').first().selectOption({ label: role })
  await head.getByTestId('create-invite').click()
  const url = await head.getByTestId('invite-url').inputValue()
  expect(url).toMatch(/\/join\/[^/]+\/[A-Z0-9]{10}$/)
  return url
}

async function join(page: Page, url: string, email: string, name: string) {
  await page.goto(url)
  await expect(page.getByRole('heading', { name: 'You’re invited' })).toBeVisible()
  await signInByEmail(page, email)
  await expect(page.getByRole('heading', { name: /^Join Riverside High School Hawks/ })).toBeVisible({ timeout: 15000 })
  await page.getByPlaceholder('Coach Ortiz').fill(name)
  return page
}

test('head coach turns on sync, invites staff and a player; roles and sync work across devices', async ({ browser }, info) => {
  const p = info.project.name
  const stamp = `${p}-${Date.now()}`
  const head = await newDevice(browser, info)

  // ---- head coach: local program, then sign in and turn on sync
  await onboard(head)
  await expect(head.getByTestId('sync-entry')).toBeVisible()
  await head.getByTestId('sync-entry').click()
  await expect(head.getByRole('heading', { name: 'Sign in to sync' })).toBeVisible()
  await head.waitForTimeout(400)
  await shot(head, 'signin', p)
  await head.getByPlaceholder('coach@school.org').fill(`head-${stamp}@example.com`)
  await head.getByTestId('send-link').click()
  await expect(head.getByRole('heading', { name: 'Check your email' })).toBeVisible()
  await shot(head, 'check-email', p)
  await openEmailLink(head, `head-${stamp}@example.com`)
  await expect(head.getByTestId('turn-on-sync')).toBeVisible({ timeout: 15000 })
  await shot(head, 'turn-on-sync', p)
  await head.getByTestId('turn-on-sync').click()
  await expect(head.getByTestId('sync-status')).toHaveText(/Synced/, { timeout: 20000 })

  // ---- invite an offensive coordinator
  const ocUrl = await invite(head, 'Offensive coordinator')
  await expect(head.getByText('Open invites')).toBeVisible()
  await head.waitForTimeout(500)
  await shot(head, 'staff-invite', p)

  const oc = await newDevice(browser, info)
  await oc.goto(ocUrl)
  await expect(oc.getByRole('heading', { name: 'You’re invited' })).toBeVisible()
  await oc.waitForTimeout(400)
  await shot(oc, 'join-signed-out', p)
  await signInByEmail(oc, `oc-${stamp}@example.com`)
  await expect(oc.getByRole('heading', { name: /^Join Riverside High School Hawks/ })).toBeVisible({ timeout: 15000 })
  await oc.getByPlaceholder('Coach Ortiz').fill('Sam Ortiz')
  await oc.waitForTimeout(300)
  await shot(oc, 'join', p)
  await oc.getByTestId('join').click()
  await expect(oc.getByRole('heading', { name: /Good (morning|afternoon|evening), Coach Ortiz/ })).toBeVisible({ timeout: 30000 })
  await expect(oc.getByTestId('sync-status')).toHaveText(/Synced/, { timeout: 20000 })

  // the invite is used up: someone else can't reuse the link
  const eve = await newDevice(browser, info)
  await join(eve, ocUrl, `eve-${stamp}@example.com`, 'Eve')
  await expect(eve.getByText('This invite has already been used.')).toBeVisible()
  await expect(eve.getByTestId('join')).toBeDisabled()

  // OC: offense editable, defense view only, roster view only
  await oc.getByRole('link', { name: 'Playbook' }).first().click()
  await expect(oc.getByText(/Gun Trips Rt Inside Zone/).first()).toBeVisible({ timeout: 15000 })
  await expect(oc.getByTestId('new-play')).toBeVisible()
  await oc.getByRole('radio', { name: 'Defense' }).click()
  await oc.getByTestId('open-play').first().click()
  // details panel on a laptop, a banner over the field on a portrait iPad
  await expect(oc.getByText('Only the defense staff can change this play.').first()).toBeVisible()
  await expect(oc.getByRole('navigation', { name: 'Drawing tools' })).toHaveCount(0)
  await oc.getByRole('button', { name: 'Back to playbook' }).click()
  await oc.getByRole('link', { name: 'Roster' }).first().click()
  await expect(oc.getByRole('button', { name: 'Add player' })).toHaveCount(0)

  // ---- sync: head marks a player injured; the OC's roster updates live
  await head.getByRole('link', { name: 'Roster' }).first().click()
  await head.getByText('Marcus Hill').click()
  await head.getByRole('button', { name: 'Injured' }).click()
  await head.getByRole('button', { name: 'Save', exact: true }).click()
  await expect(oc.getByRole('button', { name: /Marcus Hill/ })).toContainText(/injured/i, { timeout: 20000 })

  // ---- a player joins: read-only playbook and depth chart, no roster or film
  const playerUrl = await invite(head, 'Player')
  const player = await newDevice(browser, info)
  await join(player, playerUrl, `qb-${stamp}@example.com`, 'Jordan Reed')
  await player.getByTestId('join').click()
  await expect(player.getByRole('heading', { name: /Good (morning|afternoon|evening), Jordan/ })).toBeVisible({ timeout: 30000 })
  await expect(player.getByRole('link', { name: 'Roster' })).toHaveCount(0)
  await expect(player.getByRole('link', { name: 'Film' })).toHaveCount(0)
  await player.getByRole('link', { name: 'Playbook' }).first().click()
  await expect(player.getByText(/Gun Trips Rt Inside Zone/).first()).toBeVisible({ timeout: 15000 })
  await expect(player.getByTestId('new-play')).toHaveCount(0)
  await player.getByTestId('open-play').filter({ hasText: 'Inside Zone' }).first().click()
  await expect(player.getByText(/Your coaches draw the plays/).first()).toBeVisible()
  await player.waitForTimeout(500)
  await shot(player, 'player-play', p)
  await player.getByRole('button', { name: 'Back to playbook' }).click()
  await player.getByRole('link', { name: 'Depth' }).first().click()
  await expect(player.getByRole('heading', { name: 'QB' })).toBeVisible()
  await expect(player.getByText('Marcus Hill')).toBeVisible({ timeout: 15000 }) // names come with the synced chart
  await expect(player.getByRole('button', { name: 'Rebuild from roster' })).toHaveCount(0)
  await player.waitForTimeout(400)
  await shot(player, 'player-depth', p)

  // ---- head sees the whole staff
  await head.getByRole('link', { name: 'Staff' }).first().click()
  await expect(head.getByText('Jordan Reed')).toBeVisible()
  await expect(head.getByText(`oc-${stamp}@example.com`)).toBeVisible()
  await head.waitForTimeout(500)
  await shot(head, 'staff-synced', p)
})
