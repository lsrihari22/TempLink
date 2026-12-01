import fs from 'node:fs/promises'
import { expect, test, type Page } from '@playwright/test'

// A share link looks like http://localhost:5174/<20 hex chars>
const SHARE_LINK = /^http:\/\/localhost:5174\/[a-f0-9]{20}$/

type UploadOptions = {
  name?: string
  content?: string | Buffer
  mimeType?: string
  maxDownloads?: string
  password?: string
}

/** Uploads a file through the UI and returns the share link shown afterwards. */
async function uploadFile(page: Page, opts: UploadOptions = {}): Promise<string> {
  const name = opts.name ?? 'hello.txt'
  await page.goto('/')
  await page.locator('input[type="file"]').setInputFiles({
    name,
    mimeType: opts.mimeType ?? 'text/plain',
    buffer: Buffer.isBuffer(opts.content) ? opts.content : Buffer.from(opts.content ?? 'hello from e2e'),
  })
  await expect(page.getByText(name, { exact: true })).toBeVisible() // the picked-file chip
  if (opts.maxDownloads) await page.getByLabel('Max downloads').fill(opts.maxDownloads)
  if (opts.password) await page.getByLabel('Password (optional)').fill(opts.password)
  await page.getByRole('button', { name: 'Upload file' }).click()

  await expect(page.getByText('Upload complete! Share the link below.')).toBeVisible()
  const link = page.getByRole('link', { name: SHARE_LINK })
  await expect(link).toBeVisible()
  return (await link.textContent())!.trim()
}

/** Clicks "Download file" on a download page and returns what the browser saved. */
async function downloadFile(page: Page) {
  const [download] = await Promise.all([
    page.waitForEvent('download'),
    page.getByRole('link', { name: 'Download file' }).click(),
  ])
  const saved = await download.path()
  return { name: download.suggestedFilename(), text: await fs.readFile(saved, 'utf8') }
}

test('upload, share and download; the link dies after its last download', async ({ page }) => {
  const shareUrl = await uploadFile(page, { content: 'hello from e2e', maxDownloads: '1' })
  await expect(page.getByText(/ left$/)).toBeVisible() // live countdown badge on the share panel

  await page.goto(shareUrl)
  await expect(page.getByRole('heading', { name: 'hello.txt' })).toBeVisible()
  await expect(page.getByText('1 of 1', { exact: true })).toBeVisible() // "Downloads left" tile

  expect(await downloadFile(page)).toEqual({ name: 'hello.txt', text: 'hello from e2e' })

  // The page re-checks shortly after a download: the only allowed download is used up.
  await expect(page.getByText('Unable to load file')).toBeVisible()
  await page.reload()
  await expect(page.getByText(/download limit for this file has been reached|has been deleted/i)).toBeVisible()
})

test('password-protected files need the right password', async ({ page }) => {
  const shareUrl = await uploadFile(page, { content: 'top secret', password: 'secret123' })
  await expect(page.getByText(/share the password separately/i)).toBeVisible()

  await page.goto(shareUrl)
  await expect(page.getByRole('heading', { name: 'Password required' })).toBeVisible()
  await expect(page.getByText('hello.txt')).toHaveCount(0) // name stays hidden while locked

  await page.getByLabel('Password').fill('wrong-password')
  await page.getByRole('button', { name: 'Unlock' }).click()
  await expect(page.getByRole('alert')).toHaveText('Incorrect password. Please try again.')

  await page.getByLabel('Password').fill('secret123')
  await page.getByRole('button', { name: 'Unlock' }).click()
  await expect(page.getByText(/Unlocked for/)).toBeVisible()
  expect(await downloadFile(page)).toEqual({ name: 'hello.txt', text: 'top secret' })
})

test('the uploader can delete the file early', async ({ page }) => {
  const shareUrl = await uploadFile(page, { name: 'oops.txt', content: 'wrong file' })

  await page.getByRole('button', { name: 'Delete this file now' }).click()
  await page.getByRole('button', { name: 'Yes, delete' }).click()
  await expect(page.getByText('“oops.txt” was deleted. Its link no longer works.')).toBeVisible()

  await page.goto(shareUrl)
  await expect(page.getByText('This file has been deleted.')).toBeVisible()
})

test('the form starts with the server defaults', async ({ page }) => {
  await page.goto('/')
  await expect(page.getByLabel('Max downloads')).toHaveValue('1')
  await expect(page.getByRole('radio', { name: '1 day' })).toHaveAttribute('aria-checked', 'true')
})

test('picked images get a real thumbnail, kept after upload', async ({ page }) => {
  await page.goto('/')
  const png = await page.locator('header').screenshot() // a genuine PNG to upload
  await uploadFile(page, { name: 'photo.png', mimeType: 'image/png', content: png })

  const preview = page.getByAltText('Preview of photo.png') // now in the share panel
  await expect(preview).toBeVisible()
  expect(await preview.evaluate((img: HTMLImageElement) => img.naturalWidth)).toBeGreaterThan(0) // really decoded
})

test('the share panel and the QR code scroll into view', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 600 }) // short window, so scrolling is needed
  await uploadFile(page)
  await expect(page.getByRole('region', { name: 'Share your file' })).toBeInViewport({ ratio: 0.5 })

  // Put the button at the very bottom edge of the window, so the QR panel opens below the fold:
  // only the app's own auto-scroll can bring it into view.
  const showQr = page.getByRole('button', { name: 'Show QR' })
  await showQr.evaluate((el) => el.scrollIntoView({ block: 'end' }))
  await showQr.click()
  await expect(page.getByAltText('QR code for the share link')).toBeVisible()
  await expect(page.locator('#qr-panel')).toBeInViewport({ ratio: 0.9 })
})

test('dark mode is the default; the toggle switches to light and is remembered', async ({ page }) => {
  const html = page.locator('html')
  const pageBackground = () => page.evaluate(() => getComputedStyle(document.body).backgroundColor)

  await page.goto('/')
  await expect(html).toHaveClass(/dark/)
  expect(await pageBackground()).toBe('rgb(2, 6, 23)') // slate-950

  await page.getByRole('button', { name: 'Switch to light mode' }).click()
  await expect(html).not.toHaveClass(/dark/)
  expect(await pageBackground()).toBe('rgb(248, 250, 252)') // slate-50

  await page.reload()
  await expect(html).not.toHaveClass(/dark/) // choice remembered
  await page.getByRole('button', { name: 'Switch to dark mode' }).click()
  await expect(html).toHaveClass(/dark/)
})

test('the theme is applied before the app loads (no white flash)', async ({ page }) => {
  // Block the React app entirely: only index.html's tiny inline script can set the theme now.
  await page.route('**/src/main.tsx', (route) => route.abort())
  await page.goto('/')
  await expect(page.locator('html')).toHaveClass(/dark/)
})

test('share links survive a page refresh', async ({ page }) => {
  const shareUrl = await uploadFile(page)
  await page.reload()
  await expect(page.getByRole('link', { name: shareUrl })).toBeVisible()
})

test('non-English file names survive the round trip', async ({ page }) => {
  const shareUrl = await uploadFile(page, { name: 'résumé.txt', content: 'bonjour' })
  await page.goto(shareUrl)
  await expect(page.getByRole('heading', { name: 'résumé.txt' })).toBeVisible()
  expect(await downloadFile(page)).toEqual({ name: 'résumé.txt', text: 'bonjour' })
})
