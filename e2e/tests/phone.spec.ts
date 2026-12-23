import { expect, test, type Page } from '@playwright/test'
import AxeBuilder from '@axe-core/playwright'

test.use({ viewport: { width: 375, height: 667 } })

async function createShare(page: Page, maxDownloads: string): Promise<string> {
  const form = new FormData()
  for (const name of ['notes.txt', 'a-rather-long-quarterly-report-file-name-2026-final.csv']) {
    form.append('files', new Blob(['x'], { type: 'text/plain' }), name)
  }
  form.append('maxDownloads', maxDownloads)
  const res = await page.request.post('/api/upload', { multipart: form })
  expect(res.status()).toBe(200)
  return (await res.json()).data.token as string
}

for (const width of [320, 375]) {
  test(`download buttons stay inside the file list on a ${width}px phone`, async ({ page }) => {
    await page.setViewportSize({ width, height: 667 })
    for (const max of ['3', '10']) {
      await page.goto(`/${await createShare(page, max)}`)
      const list = page.getByRole('list', { name: 'Files' })
      await expect(list).toBeVisible()
      const box = (await list.boundingBox())!
      for (const link of await list.getByRole('link').all()) {
        const b = (await link.boundingBox())!
        expect(b.x).toBeGreaterThanOrEqual(box.x)
        expect(b.x + b.width).toBeLessThanOrEqual(box.x + box.width)
      }
    }
  })
}

test('extra options are folded away on a phone and work when opened', async ({ page }) => {
  await page.emulateMedia({ reducedMotion: 'reduce' })
  await page.goto('/')
  const password = page.getByLabel('Password (optional)')
  await expect(password).toBeHidden()
  await expect(page.getByRole('checkbox', { name: 'End-to-end encryption' })).toBeHidden()
  await page.getByRole('button', { name: /^More options/ }).click()
  await password.fill('secret123')
  await expect(page.getByRole('checkbox', { name: 'End-to-end encryption' })).toBeVisible()
  const { violations } = await new AxeBuilder({ page }).withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa']).analyze()
  expect(violations.map((v) => `${v.id}: ${v.help}`)).toEqual([])

  await page.locator('input[type="file"]').setInputFiles({ name: 'a.txt', mimeType: 'text/plain', buffer: Buffer.from('x') })
  await page.getByRole('button', { name: 'Upload file' }).click()
  await expect(page.getByText(/^Password protected/)).toBeVisible()
})

test('pages open at the top with their own title, and Back returns to where you were', async ({ page }) => {
  await page.goto('/')
  await expect(page).toHaveTitle('TempLink - temporary file sharing')
  await page.getByRole('link', { name: 'Terms & privacy' }).click()
  await expect(page).toHaveTitle('Terms & privacy · TempLink')
  expect(await page.evaluate(() => window.scrollY)).toBe(0)
  await page.goBack()
  await expect(page).toHaveTitle('TempLink - temporary file sharing')
  await expect.poll(() => page.evaluate(() => window.scrollY)).toBeGreaterThan(0)
})
