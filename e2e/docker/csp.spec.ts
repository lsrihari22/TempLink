import fs from 'node:fs/promises'
import { expect, test as base, type Page } from '@playwright/test'

const test = base.extend<{ blocked: string[] }>({
  blocked: [
    async ({ context }, use) => {
      const blocked: string[] = []
      await context.exposeBinding('reportBlocked', (_source, what: string) => {
        blocked.push(what)
      })
      await context.addInitScript(() => {
        document.addEventListener('securitypolicyviolation', (e) => {
          const { reportBlocked } = window as unknown as { reportBlocked: (what: string) => void }
          reportBlocked(`${e.effectiveDirective} blocked ${e.blockedURI} on ${location.pathname}`)
        })
      })
      context.on('console', (message) => {
        if (/content security policy/i.test(message.text())) blocked.push(message.text())
      })
      await use(blocked)
    },
    { auto: true },
  ],
})

const TINY_PDF = Buffer.from(
  [
    '%PDF-1.4',
    '1 0 obj << /Type /Catalog /Pages 2 0 R >> endobj',
    '2 0 obj << /Type /Pages /Kids [3 0 R] /Count 1 >> endobj',
    '3 0 obj << /Type /Page /Parent 2 0 R /MediaBox [0 0 200 100] /Contents 4 0 R >> endobj',
    '4 0 obj << /Length 26 >> stream',
    '1 0 0 rg 20 20 160 60 re f',
    'endstream endobj',
    'trailer << /Root 1 0 R >>',
    '%%EOF',
  ].join('\n'),
)

async function pickFiles(page: Page) {
  await page.goto('/')
  const png = await page.locator('header').screenshot()
  await page.locator('input[type="file"]').setInputFiles([
    { name: 'notes.txt', mimeType: 'text/plain', buffer: Buffer.from('hello from docker') },
    { name: 'photo.png', mimeType: 'image/png', buffer: png },
    { name: 'report.pdf', mimeType: 'application/pdf', buffer: TINY_PDF },
  ])
  await expectPreviews(page, ['photo.png'])
}

async function expectPreviews(page: Page, names: string[]) {
  for (const name of names) {
    const preview = page.getByAltText(`Preview of ${name}`)
    await expect(preview).toBeVisible()
    await expect.poll(() => preview.evaluate((img: HTMLImageElement) => img.naturalWidth)).toBeGreaterThan(0)
  }
}

async function upload(page: Page): Promise<string> {
  await page.getByRole('button', { name: 'Upload 3 files' }).click()
  const link = page.getByRole('link', { name: /^https?:\/\/[^/]+\/[a-f0-9]{20}(#[\w-]{43})?$/ })
  await expect(link).toBeVisible()
  return (await link.textContent())!.trim()
}

test('the detector notices a blocked script', async ({ page, blocked }) => {
  const response = await page.goto('/')
  expect(response!.headers()['content-security-policy']).toContain("script-src 'self'")
  await page.evaluate(() => {
    const script = document.createElement('script')
    script.textContent = 'window.name = "inline script ran"'
    document.head.append(script)
  })
  await expect.poll(() => blocked.join('\n')).toContain('script-src-elem blocked inline on /')
  expect(await page.evaluate(() => window.name)).toBe('')
})

test.describe('the security policy blocks nothing the site needs', () => {
  test.afterEach(({ blocked }) => {
    expect(blocked).toEqual([])
  })

  test('uploading, previews, QR code and downloading', async ({ page }) => {
    await pickFiles(page)
    const link = await upload(page)
    await page.getByRole('button', { name: 'Show QR' }).click()
    const qr = page.getByAltText('QR code for the share link')
    await expect.poll(() => qr.evaluate((img: HTMLImageElement) => img.naturalWidth)).toBeGreaterThan(0)

    await page.goto(link)
    await expectPreviews(page, ['photo.png', 'report.pdf'])
    const [download] = await Promise.all([
      page.waitForEvent('download'),
      page.getByRole('link', { name: 'Download all (.zip)' }).click(),
    ])
    expect((await fs.readFile(await download.path())).subarray(0, 2).toString()).toBe('PK')
  })

  test('an end-to-end encrypted link', async ({ page }) => {
    await pickFiles(page)
    await page.getByRole('checkbox', { name: 'End-to-end encryption' }).check()
    const link = await upload(page)
    expect(link).toContain('#')

    await page.goto(link)
    await expectPreviews(page, ['photo.png', 'report.pdf'])
    const [download] = await Promise.all([
      page.waitForEvent('download'),
      page.getByRole('button', { name: 'Download all (.zip)' }).click(),
    ])
    expect((await fs.readFile(await download.path())).subarray(0, 2).toString()).toBe('PK')
  })

  test('password, report form, theme, terms and admin pages', async ({ page }) => {
    const form = new FormData()
    form.append('files', new Blob(['secret'], { type: 'text/plain' }), 'secret.txt')
    form.append('password', 'open sesame')
    const res = await page.request.post('/api/upload', { multipart: form })
    expect(res.status()).toBe(200)

    await page.goto(`/${(await res.json()).data.token}`)
    await page.getByRole('textbox', { name: 'Password' }).fill('open sesame')
    await page.getByRole('button', { name: 'Unlock' }).click()
    await expect(page.getByRole('heading', { name: 'secret.txt' })).toBeVisible()
    await page.getByRole('button', { name: 'Report this link' }).click()
    await expect(page.getByRole('button', { name: 'Send report' })).toBeVisible()

    await page.getByRole('button', { name: 'Light theme' }).click()
    await page.goto('/terms')
    await expect(page.locator('html')).not.toHaveClass(/dark/)
    await expect(page.getByRole('heading', { name: 'Terms & privacy' })).toBeVisible()

    await page.goto('/admin')
    await expect(page.getByLabel('Admin key')).toBeVisible()
  })
})
