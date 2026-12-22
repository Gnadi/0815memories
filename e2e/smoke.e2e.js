import { test, expect } from '@playwright/test'
import { MIN_PASSWORD_LENGTH } from '../src/utils/passwordPolicy.js'

// The demo family seeded by scripts/seed-emulator.mjs.
const ADMIN_EMAIL = 'demo@kaydo.app'
const ADMIN_PASSWORD = 'demo123456'
const FAMILY_SLUG = 'the-bennetts'
const VIEWER_PASSWORD = 'bennetts-family'

// Picks the visible match. The login page renders one form; other pages
// still render some controls twice, for phones and desktops.
const visible = (page, selector) => page.locator(`${selector}:visible`).first()

async function signIn(page, password = ADMIN_PASSWORD) {
  await page.goto('/login?admin=1')
  await visible(page, 'input[type="email"]').fill(ADMIN_EMAIL)
  await visible(page, 'input[type="password"]').fill(password)
  await visible(page, 'button[type="submit"]').click()
}

// Pages the test is navigating away from, until the next one has replaced them.
const leaving = new WeakSet()

// Uncaught exceptions and console errors, collected for the whole test.
//
// Except from a page the test is leaving. Leaving cancels whatever that page
// still had in flight — the seeded family's pictures are fetched and decrypted
// like real ones — and the app logs each cancelled fetch as a failure. That is
// the test moving on, not the app failing. Everything the next page does is
// counted again from the moment it replaces the old one.
function collectErrors(page) {
  const errors = []
  page.on('framenavigated', (frame) => {
    if (frame === page.mainFrame()) leaving.delete(page)
  })
  page.on('pageerror', (err) => {
    if (!leaving.has(page)) errors.push(`pageerror: ${err.message}`)
  })
  page.on('console', (msg) => {
    if (msg.type() === 'error' && !leaving.has(page)) errors.push(`console: ${msg.text()}`)
  })
  return errors
}

// page.goto, from a page whose errors collectErrors is collecting.
async function goTo(page, path) {
  leaving.add(page)
  await page.goto(path)
}

test('the landing page renders', async ({ page }) => {
  const errors = collectErrors(page)
  await page.goto('/')
  await expect(page.locator('h1')).toBeVisible()
  expect(errors).toEqual([])
})

// In a browser set to English: the address decides.
test('the landing page renders in German at /de', async ({ page }) => {
  const errors = collectErrors(page)
  await page.goto('/de')
  await expect(page.locator('h1')).toContainText('Zuhause')
  await expect(page.locator('html')).toHaveAttribute('lang', 'de')
  expect(errors).toEqual([])
})

test('a wrong password keeps the admin on the login page', async ({ page }) => {
  await signIn(page, 'not-the-password')
  // The emulator answers auth/wrong-password, which reads the same as an
  // unknown address.
  await expect(page.getByText('Invalid email or password').filter({ visible: true })).toBeVisible()
  await expect(page).toHaveURL(/\/login/)
})

// The whole reset, against the Auth emulator: the login page asks for the mail,
// the emulator keeps the link it would send, and the new password replaces the
// old one. A throwaway account, so the seeded admin keeps its password for the
// other tests.
const AUTH_EMULATOR = 'http://127.0.0.1:9099'
const identityToolkit = (method) =>
  `${AUTH_EMULATOR}/identitytoolkit.googleapis.com/v1/accounts:${method}?key=demo-api-key`

test('an admin resets a forgotten password', async ({ page, request }) => {
  const errors = collectErrors(page)
  const email = `reset-${Date.now()}@example.com`
  const signUp = await request.post(identityToolkit('signUp'), {
    data: { email, password: 'the-old-password', returnSecureToken: true },
  })
  expect(signUp.ok()).toBe(true)

  await page.goto('/login?admin=1')
  await visible(page, 'input[type="email"]').fill(email)
  await page.getByRole('button', { name: 'Forgot password?' }).filter({ visible: true }).click()
  await expect(visible(page, 'input[type="email"]')).toHaveValue(email)
  await page.getByRole('button', { name: 'Send reset link' }).filter({ visible: true }).click()
  await expect(page.getByRole('status').filter({ visible: true })).toContainText(email)

  const listed = await request.get(`${AUTH_EMULATOR}/emulator/v1/projects/demo-kaydo/oobCodes`)
  const code = (await listed.json()).oobCodes
    .find((c) => c.email === email && c.requestType === 'PASSWORD_RESET')
  expect(code).toBeTruthy()

  const reset = await request.post(identityToolkit('resetPassword'), {
    data: { oobCode: code.oobCode, newPassword: 'the-new-password' },
  })
  expect(reset.ok()).toBe(true)

  const signIn = (password) => request.post(identityToolkit('signInWithPassword'), {
    data: { email, password, returnSecureToken: true },
  })
  expect((await signIn('the-old-password')).ok()).toBe(false)
  expect((await signIn('the-new-password')).ok()).toBe(true)
  expect(errors).toEqual([])
})

// An address without an account is answered like one with an account, and no
// mail is sent for it.
test('a password reset does not tell whether an account exists', async ({ page, request }) => {
  const email = `nobody-${Date.now()}@example.com`
  await page.goto('/login?admin=1')
  await visible(page, 'input[type="email"]').fill(email)
  await page.getByRole('button', { name: 'Forgot password?' }).filter({ visible: true }).click()
  await page.getByRole('button', { name: 'Send reset link' }).filter({ visible: true }).click()
  await expect(page.getByRole('status').filter({ visible: true }))
    .toContainText(`If ${email} belongs to a Kaydo admin account`)

  const listed = await request.get(`${AUTH_EMULATOR}/emulator/v1/projects/demo-kaydo/oobCodes`)
  expect((await listed.json()).oobCodes.some((c) => c.email === email)).toBe(false)
})

// A new admin founds a family only once the email address is confirmed: the
// rules refuse it before, and the app has to fetch a token that says so. The
// emulator keeps the confirmation link it would have sent.
test('a new admin confirms the email address before the family is founded', async ({ page, request }) => {
  const errors = collectErrors(page)
  const stamp = Date.now()
  const email = `founder-${stamp}@example.com`
  const familyName = `The Founders ${stamp}`

  await page.goto('/signup')
  await visible(page, 'input[placeholder="e.g., Sarah Miller"]').fill('Fran Founder')
  await visible(page, 'input[placeholder="e.g., The Millers"]').fill(familyName)
  await visible(page, 'input[type="email"]').fill(email)
  await visible(page, `input[placeholder="At least ${MIN_PASSWORD_LENGTH} characters"]`).fill('founder-password')
  await visible(page, 'button[type="submit"]').click()

  await expect(page.getByText('Confirm your email address').filter({ visible: true })).toBeVisible()
  // The page shows this as soon as the account exists, while the email is
  // still being sent: wait for it to be out, or the reload below cancels the
  // request and no code is ever made.
  const verifyCode = async () => {
    const listed = await request.get(`${AUTH_EMULATOR}/emulator/v1/projects/demo-kaydo/oobCodes`)
    return (await listed.json()).oobCodes
      .find((c) => c.email === email && c.requestType === 'VERIFY_EMAIL')
  }
  await expect.poll(verifyCode).toBeTruthy()
  const code = await verifyCode()

  // Nothing to open before the confirmation: every protected page sends the
  // account back here.
  await page.goto('/home')
  await expect(page).toHaveURL(/\/signup$/)
  await expect(page.getByText('Confirm your email address').filter({ visible: true })).toBeVisible()

  const confirm = await request.post(identityToolkit('update'), { data: { oobCode: code.oobCode } })
  expect(confirm.ok()).toBe(true)

  await page.getByRole('button', { name: "I've confirmed it" }).filter({ visible: true }).click()
  // The family name typed before the reload is gone; it is asked again.
  await visible(page, 'input[placeholder="e.g., The Millers"]').fill(familyName)
  await page.getByRole('button', { name: 'Create family' }).filter({ visible: true }).click()

  // The welcome steps can be skipped; the home page then says the family
  // still has no shared password, and leads back to setting one, with the
  // link to send right after it.
  await expect(page).toHaveURL(/\/welcome$/, { timeout: 20_000 })
  await page.getByRole('button', { name: 'Skip setup' }).click()
  await expect(page).toHaveURL(/\/home$/)
  await page.getByRole('link', { name: 'Set the password' }).click({ timeout: 20_000 })
  await expect(page).toHaveURL(/\/welcome\?step=password$/)
  // The field, not any region of that name: while the home page was still on
  // screen, its notice card about the shared password matched getByLabel too.
  await page.getByRole('textbox', { name: 'Shared password' }).fill('our garden gate')
  await page.getByRole('button', { name: 'Save password' }).click()
  await expect(page.getByRole('link', { name: 'Share the link on WhatsApp' })).toBeVisible({ timeout: 20_000 })
  await expect(page.getByText('our garden gate')).toBeVisible()
  await page.getByRole('button', { name: 'Next' }).click()
  await page.getByRole('button', { name: 'Upload a photo' }).click()
  await expect(page).toHaveURL(/\/home$/)
  await expect(page.getByRole('heading', { name: 'Post a Memory' })).toBeVisible()
  // A reload neither opens the form again nor brings the hint back.
  await page.reload()
  await expect(page.getByText('Daily Moments').first()).toBeVisible({ timeout: 20_000 })
  await expect(page.getByRole('heading', { name: 'Post a Memory' })).toHaveCount(0)
  await expect(page.getByRole('heading', { name: 'Set a shared password' })).toHaveCount(0)
  expect(errors).toEqual([])
})

// The only way a second admin gets into a family, and with it the family key:
// an admin makes an invite link, the invitee opens it in a browser of their
// own, signs up, confirms the address and joins through redeemFamilyInvite in
// the Functions emulator. The family's memories then open decrypted for them.
test('an invited admin joins the family and reads its memories', async ({ page, browser, request }) => {
  const errors = collectErrors(page)
  await signIn(page)
  await expect(page).toHaveURL(/\/home$/, { timeout: 20_000 })
  await goTo(page, '/settings')
  await page.getByRole('button', { name: 'Generate invite link' }).click()
  const link = await page.locator('input[readonly][value*="/invite?"]').inputValue({ timeout: 20_000 })
  expect(link).toMatch(/\/invite\?family=.+&token=.+/)
  expect(errors).toEqual([])

  const invitee = await browser.newContext({ locale: 'en-US' })
  try {
    const guest = await invitee.newPage()
    const guestErrors = collectErrors(guest)
    const email = `invitee-${Date.now()}@example.com`

    await guest.goto(link)
    await expect(guest.getByRole('heading', { name: /^Join / }).filter({ visible: true })).toBeVisible({ timeout: 20_000 })
    await visible(guest, 'input[placeholder="e.g., Sarah Miller"]').fill('Ivy Invitee')
    await visible(guest, 'input[type="email"]').fill(email)
    await visible(guest, `input[placeholder="At least ${MIN_PASSWORD_LENGTH} characters"]`).fill('invitee-password')
    await guest.getByRole('button', { name: 'Join family' }).filter({ visible: true }).click()

    await expect(guest.getByText('Confirm your email address').filter({ visible: true })).toBeVisible({ timeout: 20_000 })
    // The step shows while the confirmation is still being sent.
    let code
    await expect.poll(async () => {
      const listed = await request.get(`${AUTH_EMULATOR}/emulator/v1/projects/demo-kaydo/oobCodes`)
      code = (await listed.json()).oobCodes
        .find((c) => c.email === email && c.requestType === 'VERIFY_EMAIL')
      return Boolean(code)
    }, { timeout: 10_000 }).toBe(true)
    const confirm = await request.post(identityToolkit('update'), { data: { oobCode: code.oobCode } })
    expect(confirm.ok()).toBe(true)
    await guest.getByRole('button', { name: "I've confirmed it" }).filter({ visible: true }).click()

    await guest.getByRole('button', { name: /^Join / }).filter({ visible: true }).click({ timeout: 20_000 })
    await expect(guest).toHaveURL(/\/home$/, { timeout: 20_000 })
    // Decrypted with the family key the invite handed over.
    await expect(guest.getByText('Summer at Monterey Bay').first()).toBeVisible({ timeout: 20_000 })

    // The link is spent.
    await goTo(guest, link)
    await expect(guest.getByText('This invite link has already been used.')).toBeVisible({ timeout: 20_000 })
    expect(guestErrors).toEqual([])
  } finally {
    await invitee.close()
  }
})

// The way in from the landing page: a visitor makes a birth sky without an
// account, signs up to order it, and once the family exists the child is
// taken over and the birth sky opens with its order dialog. The confirmation
// of the address reloads the page in between, as opening the mail in another
// tab would, so the poster has to survive in the browser.
test('a visitor orders a birth sky after signing up', async ({ page, request }) => {
  const errors = collectErrors(page)
  const stamp = Date.now()
  const email = `sky-${stamp}@example.com`
  const familyName = `The Stargazers ${stamp}`

  await page.goto('/birth-sky')
  await page.getByLabel("Child's name").fill('Lena')
  await page.getByLabel('Date').fill('2026-11-20')
  await page.getByLabel('Time of birth').fill('04:17')
  await page.getByPlaceholder('Search a town or city…').fill('Linz')
  await page.getByRole('button', { name: /^Linz/ }).first().click()
  await page.getByLabel('A line of your own').fill('Welcome, little star')
  await page.getByRole('button', { name: 'Create a free account and order' }).click()

  await expect(page).toHaveURL(/\/signup$/)
  await visible(page, 'input[placeholder="e.g., Sarah Miller"]').fill('Sam Stargazer')
  await visible(page, 'input[placeholder="e.g., The Millers"]').fill(familyName)
  await visible(page, 'input[type="email"]').fill(email)
  await visible(page, `input[placeholder="At least ${MIN_PASSWORD_LENGTH} characters"]`).fill('stargazer-password')
  await visible(page, 'button[type="submit"]').click()
  await expect(page.getByText('Confirm your email address').filter({ visible: true })).toBeVisible()

  const listed = await request.get(`${AUTH_EMULATOR}/emulator/v1/projects/demo-kaydo/oobCodes`)
  const code = (await listed.json()).oobCodes
    .find((c) => c.email === email && c.requestType === 'VERIFY_EMAIL')
  const confirm = await request.post(identityToolkit('update'), { data: { oobCode: code.oobCode } })
  expect(confirm.ok()).toBe(true)
  await page.getByRole('button', { name: "I've confirmed it" }).filter({ visible: true }).click()
  await visible(page, 'input[placeholder="e.g., The Millers"]').fill(familyName)
  await page.getByRole('button', { name: 'Create family' }).filter({ visible: true }).click()

  // Skipping the welcome steps leads on to the birth sky.
  await expect(page).toHaveURL(/\/welcome$/, { timeout: 20_000 })
  await page.getByRole('button', { name: 'Skip setup' }).click()
  await expect(page).toHaveURL(/\/birth-sky\/continue$/, { timeout: 20_000 })
  await expect(page.getByText('Add Lena to the family')).toBeVisible()
  await page.getByRole('button', { name: 'Continue to the birth sky' }).click()

  await expect(page).toHaveURL(/\/journal\/[^/]+\/sky$/, { timeout: 20_000 })
  const dialog = page.getByRole('dialog', { name: 'Order the birth sky' })
  await expect(dialog).toBeVisible()
  await expect(dialog.getByRole('button', { name: 'Prepare the print file' })).toBeEnabled({ timeout: 20_000 })
  // The caption made before signing up came along; the child's record keeps
  // the time and place, encrypted.
  await dialog.getByRole('button', { name: 'Close' }).click()
  await expect(page.getByLabel('A line of your own')).toHaveValue('Welcome, little star')
  await expect(page.getByLabel('Time of birth')).toHaveValue('04:17')
  await expect(page.getByText('Linz, Austria')).toBeVisible()
  expect(await page.evaluate(() => localStorage.getItem('kaydo_sky_draft'))).toBeNull()
  expect(errors).toEqual([])
})

// A signed-in admin who makes a birth sky for someone else's child orders it
// without adding the child to the family.
test('an admin orders a birth sky for the poster only', async ({ page }) => {
  const errors = collectErrors(page)
  await signIn(page)
  await expect(page).toHaveURL(/\/home$/, { timeout: 20_000 })

  await goTo(page, '/birth-sky')
  await page.getByLabel("Child's name").fill('Mia')
  await page.getByLabel('Date').fill('2026-10-02')
  await page.getByPlaceholder('Search a town or city…').fill('Graz')
  await page.getByRole('button', { name: /^Graz/ }).first().click()
  await page.getByRole('button', { name: 'Create a free account and order' }).click()

  await expect(page).toHaveURL(/\/birth-sky\/continue$/, { timeout: 20_000 })
  await page.getByLabel(/Only for the poster/).check()
  await page.getByRole('button', { name: 'Continue to the birth sky' }).click()

  await expect(page).toHaveURL(/\/birth-sky\/poster$/)
  const dialog = page.getByRole('dialog', { name: 'Order the birth sky' })
  await expect(dialog.getByRole('button', { name: 'Prepare the print file' })).toBeEnabled({ timeout: 20_000 })
  await dialog.getByRole('button', { name: 'Close' }).click()
  await page.getByRole('button', { name: 'Discard the poster' }).click()
  await expect(page).toHaveURL(/\/home$/)

  // Mia is in no journal: nothing about her birth was stored.
  await goTo(page, '/journal')
  await expect(page.getByRole('heading', { name: 'A Gift for Their Future' }).first()).toBeVisible()
  await expect(page.getByText('Mia', { exact: true })).toHaveCount(0)
  expect(errors).toEqual([])
})

// Firebase keeps the session in IndexedDB, per page — so one sign-in, then
// every section in the same page. The app keeps a Firestore connection open,
// so the network never goes idle: wait for content, never for 'networkidle'.
test('an admin signs in and every section opens', async ({ page }) => {
  const errors = collectErrors(page)

  await signIn(page)
  await expect(page).toHaveURL(/\/home$/, { timeout: 20_000 })
  await expect(page.getByText('Summer at Monterey Bay').first()).toBeVisible()

  const sections = [
    ['/timeline', 'Smart Timeline'],
    ['/recipes', 'The Recipe Vault'],
    ['/scrapbook', 'Scrapbooks'],
    ['/blackbox', 'The Vault'],
    ['/collages', 'Collages'],
    ['/highlights', 'Highlight video'],
    ['/our-year', 'Our Year'],
    ['/journal', 'A Gift for Their Future'],
    ['/settings', 'Settings'],
  ]
  for (const [path, heading] of sections) {
    await test.step(path, async () => {
      await goTo(page, path)
      await expect(page).toHaveURL(new RegExp(`${path}$`))
      await expect(page.getByRole('heading', { name: heading }).first()).toBeVisible()
    })
  }

  expect(errors).toEqual([])
})

// A link into the app opened while signed out goes through the login page and
// back to where it pointed. /login names no family, so it first explains where
// the family login is and offers the admin login.
test('signing in from a link into the app comes back to it', async ({ page }) => {
  const errors = collectErrors(page)

  await page.goto('/recipes')
  await expect(page).toHaveURL(/\/login\?next=%2Frecipes$/, { timeout: 20_000 })
  await expect(page).toHaveTitle('Sign in – Kaydo')
  await expect(page.getByText("Open your family's link")).toBeVisible()
  await expect(page.locator('input[type="password"]')).toHaveCount(0)

  await page.getByRole('button', { name: 'Sign in as admin' }).click()
  await page.getByLabel('Family Email').fill(ADMIN_EMAIL)
  await page.getByLabel('Private Key').fill(ADMIN_PASSWORD)
  await page.getByRole('button', { name: /Enter the Home/ }).click()

  await expect(page).toHaveURL(/\/recipes$/, { timeout: 20_000 })
  await expect(page.getByRole('heading', { name: 'The Recipe Vault' }).first()).toBeVisible()
  expect(errors).toEqual([])
})

// Viewers have no account: the viewerLogin Cloud Function checks the shared
// family password and hands out a token for the family. So this runs through
// the Functions emulator as well as Firestore and Auth.
test('a viewer enters with the family password', async ({ page }) => {
  // The login page finds the family through familyPublic, which the
  // mirrorFamilyPublic trigger writes shortly after the seed.
  await expect(async () => {
    await page.goto(`/family/${FAMILY_SLUG}`)
    await expect(page.getByText('Welcome to The Bennett Family').filter({ visible: true })).toBeVisible({ timeout: 2_000 })
  }).toPass({ timeout: 30_000 })

  const password = visible(page, 'input[type="password"]')
  await password.fill('not-the-password')
  await visible(page, 'button[type="submit"]').click()
  await expect(page.getByText('Invalid private key').filter({ visible: true })).toBeVisible()
  await expect(page).toHaveURL(new RegExp(`/family/${FAMILY_SLUG}$`))

  await password.fill(VIEWER_PASSWORD)
  await visible(page, 'button[type="submit"]').click()
  await expect(page).toHaveURL(/\/home$/, { timeout: 20_000 })
  await expect(page.getByText('Summer at Monterey Bay').first()).toBeVisible()

  // The seed shares its recipe with the viewers: they read it, every version
  // of it, and are offered nothing that would write.
  await test.step('/recipes', async () => {
    const errors = collectErrors(page)
    await goTo(page, '/recipes')
    await expect(page.getByRole('heading', { name: 'The Recipe Vault' }).first()).toBeVisible()
    await expect(page.getByRole('button', { name: 'Add a Recipe' })).toHaveCount(0)

    await page.getByText("Grandma Rose's Apple Pie").first().click()
    await expect(page).toHaveURL(/\/recipes\/recipe-root$/)
    await expect(page.getByText("Emma's Mini Pies").first()).toBeVisible()
    await expect(page.getByRole('button', { name: 'Fork This Recipe' })).toHaveCount(0)
    await expect(page.getByText('Visible to viewers')).toHaveCount(0)
    expect(errors).toEqual([])
  })

  // Their own device's settings, and none of the family's.
  await test.step('/settings', async () => {
    const errors = collectErrors(page)
    await goTo(page, '/settings')
    await expect(page).toHaveURL(/\/settings$/)
    await expect(page.getByRole('heading', { name: 'Your settings' })).toBeVisible()
    await expect(page.getByRole('heading', { name: 'Admin Settings' })).toHaveCount(0)
    expect(errors).toEqual([])
  })
})
