import { expect, test, type Page } from '@playwright/test'
import AxeBuilder from '@axe-core/playwright'

const ADMIN_TOKEN = 'e2e-admin-token-e2e-admin-token-e2e-0001'
const WCAG_TAGS = ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa']
const THEMES = ['dark', 'light'] as const

async function createShare(page: Page, name: string): Promise<string> {
  const form = new FormData()
  form.append('files', new Blob(['suspicious'], { type: 'text/plain' }), name)
  const res = await page.request.post('/api/upload', { multipart: form })
  expect(res.status()).toBe(200)
  return (await res.json()).data.token as string
}

async function expectNoProblems(page: Page, where: string) {
  const { violations } = await new AxeBuilder({ page }).withTags(WCAG_TAGS).analyze()
  expect(violations.map((v) => `${v.id}: ${v.help}`), `accessibility problems on ${where}`).toEqual([])
}

test('a visitor reports a link, the admin removes it, and the link then says it was removed', async ({ page }) => {
  const token = await createShare(page, 'free-prize.txt')

  await page.goto(`/${token}`)
  await page.getByRole('button', { name: 'Report this link' }).click()
  await page.getByRole('radio', { name: 'Malware, phishing or a scam' }).check()
  await page.getByRole('textbox', { name: 'Details (optional)' }).fill('Asks for my bank password')
  await page.getByRole('button', { name: 'Send report' }).click()
  await expect(page.getByRole('status')).toHaveText('Thanks for reporting. This link will be reviewed.')

  await page.goto('/admin')
  await page.getByLabel('Admin key').fill('not-the-key')
  await page.getByRole('button', { name: 'Sign in' }).click()
  await expect(page.getByRole('alert')).toHaveText('Wrong admin key.')
  await page.getByLabel('Admin key').fill(ADMIN_TOKEN)
  await page.getByRole('button', { name: 'Sign in' }).click()

  const row = page.getByRole('listitem', { name: `Link ${token}` })
  await expect(row.getByText('free-prize.txt')).toBeVisible()
  await expect(row.getByText('Asks for my bank password')).toBeVisible()
  await row.getByRole('button', { name: 'Remove link' }).click()
  await row.getByRole('button', { name: 'Yes, remove' }).click()
  await expect(page.getByRole('status')).toContainText(`Link ${token} was removed`)

  await page.reload()
  await expect(page.getByRole('heading', { name: 'Reported links' })).toBeVisible()
  await expect(page.getByRole('listitem', { name: `Link ${token}` })).toHaveCount(0)

  await page.goto(`/${token}`)
  await expect(page.getByRole('heading', { name: 'This link was removed' })).toBeVisible()
  expect((await page.request.get(`/api/file/${token}/download`)).status()).toBe(410)
})

test('the footer links to the terms page', async ({ page }) => {
  await page.goto('/')
  await page.getByRole('link', { name: 'Terms & privacy' }).click()
  await expect(page).toHaveURL(/\/terms$/)
  await expect(page.getByRole('heading', { name: 'Terms & privacy' })).toBeVisible()
  await expect(page.getByRole('heading', { name: 'What you may not share' })).toBeVisible()
})

for (const theme of THEMES) {
  test(`${theme} theme: report form, admin page and terms page have no accessibility problems`, async ({ page }) => {
    await page.addInitScript((t) => localStorage.setItem('templink:theme', t), theme)
    await page.emulateMedia({ reducedMotion: 'reduce' })
    const token = await createShare(page, `check-${theme}.txt`)

    await page.goto(`/${token}`)
    await page.getByRole('button', { name: 'Report this link' }).click()
    await page.getByRole('radio', { name: 'Something else' }).check()
    await expectNoProblems(page, 'the report form')

    await page.goto('/admin')
    await expectNoProblems(page, 'the admin sign-in')
    await page.getByLabel('Admin key').fill(ADMIN_TOKEN)
    await page.getByRole('button', { name: 'Sign in' }).click()
    await expect(page.getByRole('heading', { name: 'Reported links' })).toBeVisible()
    await expectNoProblems(page, 'the admin list')

    await page.goto('/terms')
    await expectNoProblems(page, 'the terms page')
  })
}
