import fs from 'node:fs/promises'
import { expect, test, type Page } from '@playwright/test'
import { strFromU8, unzipSync } from 'fflate'

// A share link looks like http://localhost:5174/<20 hex chars>
const SHARE_LINK = /^http:\/\/localhost:5174\/[a-f0-9]{20}$/

type UploadOptions = {
  name?: string
  content?: string | Buffer
  mimeType?: string
  maxDownloads?: string
  password?: string
  senderName?: string
  burn?: boolean
}

type FileSpec = { name: string; content: string | Buffer; mimeType?: string }

/** Uploads one file (UploadOptions) or several (extraFiles) through the UI; returns the share link. */
async function uploadFile(page: Page, opts: UploadOptions = {}, extraFiles: FileSpec[] = []): Promise<string> {
  const first: FileSpec = {
    name: opts.name ?? 'hello.txt',
    content: opts.content ?? 'hello from e2e',
    mimeType: opts.mimeType,
  }
  const all = [first, ...extraFiles]
  await page.goto('/')
  await page.locator('input[type="file"]').setInputFiles(
    all.map((f) => ({
      name: f.name,
      mimeType: f.mimeType ?? 'text/plain',
      buffer: Buffer.isBuffer(f.content) ? f.content : Buffer.from(f.content),
    })),
  )
  for (const f of all) await expect(page.getByText(f.name, { exact: true })).toBeVisible() // picked-file rows
  if (opts.maxDownloads) await page.getByLabel(/^Max downloads/).fill(opts.maxDownloads)
  if (opts.password) await page.getByLabel('Password (optional)').fill(opts.password)
  if (opts.senderName) await page.getByLabel('Your name (optional)').fill(opts.senderName)
  if (opts.burn) await page.getByRole('checkbox', { name: 'Burn after reading' }).check()
  await page.getByRole('button', { name: /^Upload (file|\d+ files)$/ }).click()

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
  // Downloads left is shown right next to the download button (same line).
  const meter = page.getByText('1 of 1 downloads left')
  const button = page.getByRole('link', { name: 'Download file' })
  await expect(meter).toBeVisible()
  const [m, b] = [await meter.boundingBox(), await button.boundingBox()]
  expect(Math.abs(m!.y + m!.height / 2 - (b!.y + b!.height / 2))).toBeLessThan(8) // vertically aligned
  expect(m!.x).toBeLessThan(b!.x) // to the left of the button

  expect(await downloadFile(page)).toEqual({ name: 'hello.txt', text: 'hello from e2e' })

  // The page re-checks shortly after a download: the only allowed download is used up.
  await expect(page.getByText('Unable to load file')).toBeVisible()
  await page.reload()
  await expect(page.getByText(/download limit for this file has been reached|has been deleted/i)).toBeVisible()
})

test('several files behind one link: per-file downloads and "Download all"', async ({ page }) => {
  const png = await (async () => {
    await page.goto('/')
    return page.locator('header').screenshot() // a genuine PNG
  })()
  const shareUrl = await uploadFile(page, { name: 'notes.txt', content: 'first file', maxDownloads: '1' }, [
    { name: 'photo.png', content: png, mimeType: 'image/png' },
    { name: 'data.csv', content: 'a,b\n1,2\n', mimeType: 'text/csv' },
  ])

  // Share panel: one link, three files listed.
  await expect(page.getByRole('heading', { name: '3 files' })).toBeVisible()
  const listed = page.getByRole('list', { name: 'Files in this link' }).getByRole('listitem')
  await expect(listed).toHaveCount(3)

  // Download page: one file on its own…
  await page.goto(shareUrl)
  await expect(page.getByRole('heading', { name: '3 files' })).toBeVisible()
  const [single] = await Promise.all([
    page.waitForEvent('download'),
    page.getByRole('link', { name: 'Download data.csv' }).click(),
  ])
  expect(single.suggestedFilename()).toBe('data.csv')
  expect(await fs.readFile(await single.path(), 'utf8')).toBe('a,b\n1,2\n')
  await expect(page.getByText('Used up')).toBeVisible() // data.csv's only download is spent

  // …then "Download all": a zip with the two files that still have downloads left.
  const [zip] = await Promise.all([
    page.waitForEvent('download'),
    page.getByRole('link', { name: 'Download all (.zip)' }).click(),
  ])
  expect(zip.suggestedFilename()).toMatch(/^templink-[a-f0-9]{8}\.zip$/)
  const entries = unzipSync(new Uint8Array(await fs.readFile(await zip.path())))
  expect(Object.keys(entries).sort()).toEqual(['notes.txt', 'photo.png'])
  expect(strFromU8(entries['notes.txt'])).toBe('first file')
  expect(Buffer.from(entries['photo.png']).equals(png)).toBe(true) // byte-for-byte identical

  // Every file used up: the link is gone.
  await page.reload()
  await expect(page.getByText(/download limit for this file has been reached|has been deleted/i)).toBeVisible()
})

test('burn after reading: one download, then the link is gone for everyone', async ({ page, context }) => {
  const shareUrl = await uploadFile(page, { name: 'secret.txt', content: 'only once', burn: true })
  const panel = page.getByRole('region', { name: 'Share your file' })
  await expect(panel.getByText('Burns after 1 download')).toBeVisible()

  // The recipient is warned before downloading…
  const recipient = await context.newPage()
  await recipient.goto(shareUrl)
  await expect(recipient.getByText(/Burn after reading\. This can be downloaded only once/)).toBeVisible()
  expect(await downloadFile(recipient)).toEqual({ name: 'secret.txt', text: 'only once' })
  // …and told afterwards that it burned.
  await expect(recipient.getByRole('heading', { name: 'Downloaded – the link has burned' })).toBeVisible()

  // Anyone arriving later only learns that it burned.
  await recipient.goto(shareUrl)
  await expect(recipient.getByRole('heading', { name: 'This link has burned' })).toBeVisible()
  await recipient.close()

  // The uploader sees it happen live.
  await page.bringToFront()
  await expect(page.getByText('secret.txt was downloaded and burned')).toBeVisible({ timeout: 10_000 })
  await expect(panel.getByText(/Burned: it was downloaded once/)).toBeVisible({ timeout: 10_000 })
})

test('password-protected files need the right password', async ({ page }) => {
  const shareUrl = await uploadFile(page, { content: 'top secret', password: 'secret123' })
  await expect(page.getByText(/share the password separately/i)).toBeVisible()

  await page.goto(shareUrl)
  await expect(page.getByRole('heading', { name: 'Password required' })).toBeVisible()
  await expect(page.getByText('hello.txt')).toHaveCount(0) // name stays hidden while locked

  await page.getByLabel('Password', { exact: true }).fill('wrong-password')
  await page.getByRole('button', { name: 'Unlock' }).click()
  await expect(page.getByRole('alert')).toHaveText('Incorrect password. Please try again.')

  await page.getByLabel('Password', { exact: true }).fill('secret123')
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

test('file descriptions written while uploading appear on the download page', async ({ page }) => {
  await page.goto('/')
  await page.locator('input[type="file"]').setInputFiles([
    { name: 'agenda.txt', mimeType: 'text/plain', buffer: Buffer.from('1. hello') },
    { name: 'budget.csv', mimeType: 'text/csv', buffer: Buffer.from('a,b') },
  ])
  await page.getByRole('button', { name: 'Add a description for agenda.txt' }).click()
  await page.getByLabel('Description for agenda.txt').fill('Read before Monday\nPages 2–3 are new')
  await page.getByRole('button', { name: 'Upload 2 files' }).click()

  const share = page.getByRole('region', { name: 'Share your file' })
  await expect(share.getByText('Read before Monday')).toBeVisible() // also listed in your share panel
  const shareUrl = (await share.getByRole('link', { name: SHARE_LINK }).textContent())!.trim()

  await page.goto(shareUrl)
  const rows = page.getByRole('list', { name: 'Files' }).getByRole('listitem')
  await expect(rows.filter({ hasText: 'agenda.txt' })).toContainText('Read before Monday')
  await expect(rows.filter({ hasText: 'agenda.txt' })).toContainText('Pages 2–3 are new')
  await expect(rows.filter({ hasText: 'budget.csv' })).not.toContainText('Read before')
})

test('recipients see who shared the file; a long downloads meter gets its own row', async ({ page }) => {
  const shareUrl = await uploadFile(page, { name: 'photo.jpg', maxDownloads: '10', senderName: 'Sri' })

  await page.goto(shareUrl)
  await expect(page.getByText('Sri shared a file with you')).toBeVisible()

  // 10 dots don't fit beside the button: meter above, button below, button text on ONE line.
  const meter = page.getByText('10 of 10 downloads left')
  const button = page.getByRole('link', { name: 'Download file' })
  const [m, b] = [await meter.boundingBox(), await button.boundingBox()]
  expect(m!.y + m!.height).toBeLessThanOrEqual(b!.y) // meter row is above the button row
  expect(b!.height).toBeLessThan(60) // a wrapped two-line label would be ~80px tall

  // The name is remembered for the next upload.
  await page.goto('/')
  await expect(page.getByLabel('Your name (optional)')).toHaveValue('Sri')
})

test('files can be renamed before uploading; recipients get the new name', async ({ page }) => {
  await page.goto('/')
  await page.locator('input[type="file"]').setInputFiles([
    { name: 'IMG_20261118_091424.jpg', mimeType: 'image/jpeg', buffer: Buffer.from('fake jpeg') },
    { name: 'notes.txt', mimeType: 'text/plain', buffer: Buffer.from('keep me') },
  ])
  await page.getByRole('button', { name: 'Rename IMG_20261118_091424.jpg' }).click()
  const box = page.getByLabel('New name for IMG_20261118_091424.jpg')
  await expect(box).toHaveValue('IMG_20261118_091424')
  await box.fill('Goa trip')
  await box.press('Enter')
  await expect(page.getByText('Goa trip.jpg', { exact: true })).toBeVisible()
  await expect(page.getByText(/renamed from IMG_20261118_091424\.jpg/)).toBeVisible()

  await page.getByRole('button', { name: 'Upload 2 files' }).click()
  const share = page.getByRole('region', { name: 'Share your file' })
  await expect(share.getByText('Goa trip.jpg')).toBeVisible()
  const shareUrl = (await share.getByRole('link', { name: SHARE_LINK }).textContent())!.trim()

  await page.goto(shareUrl)
  const [download] = await Promise.all([
    page.waitForEvent('download'),
    page.getByRole('link', { name: 'Download Goa trip.jpg' }).click(),
  ])
  expect(download.suggestedFilename()).toBe('Goa trip.jpg')
})

test('the form starts with the server defaults', async ({ page }) => {
  await page.goto('/')
  // 2 comes from the server (the UI's built-in fallback is 1), so this proves /api/config was applied.
  await expect(page.getByLabel('Max downloads')).toHaveValue('2')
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

// The smallest useful PDF: one 200×100 page with a red rectangle. (pdf.js copes without a byte-offset table.)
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

test('recipients see previews of images and PDFs, and looking does not use a download', async ({ page }) => {
  await page.goto('/')
  const png = await page.locator('header').screenshot()
  const shareUrl = await uploadFile(page, { name: 'notes.txt', content: 'no preview for text' }, [
    { name: 'photo.png', content: png, mimeType: 'image/png' },
    { name: 'report.pdf', content: TINY_PDF, mimeType: 'application/pdf' },
  ])

  await page.goto(shareUrl)
  const rows = page.getByRole('list', { name: 'Files' }).getByRole('listitem')
  const size = (alt: string) =>
    page.getByAltText(alt).evaluate((img: HTMLImageElement) => [img.naturalWidth, img.naturalHeight])

  await expect(page.getByAltText('Preview of photo.png')).toBeVisible()
  expect((await size('Preview of photo.png'))[0]).toBeGreaterThan(0) // a real, decoded picture
  await expect(page.getByAltText('Preview of report.pdf')).toBeVisible()
  // The PDF's first page, drawn by pdf.js in the uploader's browser: 200×100 page → 480×240 preview.
  expect(await size('Preview of report.pdf')).toEqual([480, 240])
  await expect(rows.filter({ hasText: 'notes.txt' }).getByRole('img')).toHaveCount(0)

  await page.reload() // looking twice still costs nothing
  await expect(rows.filter({ hasText: '2 of 2 downloads left' })).toHaveCount(3)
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

test('dark mode is the default; the switch changes to light and is remembered', async ({ page }) => {
  const html = page.locator('html')
  const pageBackground = () => page.evaluate(() => getComputedStyle(document.body).backgroundColor)

  await page.emulateMedia({ colorScheme: 'light' }) // even on a light device, dark is the default
  await page.goto('/')
  await expect(html).toHaveClass(/dark/)
  expect(await pageBackground()).toBe('rgb(2, 6, 23)') // slate-950
  await expect(page.getByRole('button', { name: 'Dark theme' })).toHaveAttribute('aria-pressed', 'true')

  await page.getByRole('button', { name: 'Light theme' }).click()
  await expect(html).not.toHaveClass(/dark/)
  expect(await pageBackground()).toBe('rgb(234, 239, 246)') // soft blue-grey (light --canvas)

  await page.reload()
  await expect(html).not.toHaveClass(/dark/) // choice remembered
  await expect(page.getByRole('button', { name: 'Light theme' })).toHaveAttribute('aria-pressed', 'true')
  await page.getByRole('button', { name: 'Dark theme' }).click()
  await expect(html).toHaveClass(/dark/)
})

test('"System" follows the device setting, live', async ({ page }) => {
  const html = page.locator('html')
  await page.emulateMedia({ colorScheme: 'light' })
  await page.goto('/')
  await page.getByRole('button', { name: 'System theme' }).click()
  await expect(html).not.toHaveClass(/dark/)

  await page.emulateMedia({ colorScheme: 'dark' }) // the device switches to dark mode
  await expect(html).toHaveClass(/dark/)
  await page.emulateMedia({ colorScheme: 'light' })
  await expect(html).not.toHaveClass(/dark/)
})

test('the theme is applied before the app loads (no white flash)', async ({ page }) => {
  // Block the React app entirely: only index.html's tiny inline script can set the theme now.
  await page.route('**/src/main.tsx', (route) => route.abort())
  await page.goto('/')
  await expect(page.locator('html')).toHaveClass(/dark/)

  // "System" on a light device: the inline script must pick light, also without React.
  await page.evaluate(() => localStorage.setItem('templink:theme', 'system'))
  await page.emulateMedia({ colorScheme: 'light' })
  await page.reload()
  await expect(page.locator('html')).not.toHaveClass(/dark/)
})

test('share links survive a page refresh', async ({ page }) => {
  const shareUrl = await uploadFile(page)
  await page.reload()
  await expect(page.getByRole('link', { name: shareUrl })).toBeVisible()
})

test('"My links" keeps earlier uploads and announces downloads live', async ({ page, context }) => {
  const firstUrl = await uploadFile(page, { name: 'first.txt', content: 'one', maxDownloads: '1' })
  await uploadFile(page, { name: 'second.txt', content: 'two' })

  // The newest upload is in the share panel; the earlier one moved to "My links".
  await expect(page.getByRole('region', { name: 'Share your file' }).getByRole('heading', { name: 'second.txt' })).toBeVisible()
  const myLinks = page.getByRole('list', { name: 'My links' })
  const firstRow = myLinks.getByRole('listitem').filter({ hasText: 'first.txt' })
  await expect(firstRow.getByText(/Active · /)).toBeVisible()

  // A recipient (another tab) downloads first.txt…
  const recipient = await context.newPage()
  await recipient.goto(firstUrl)
  expect((await downloadFile(recipient)).text).toBe('one')
  await recipient.close()

  // …and the uploader's page notices within a poll or two.
  await page.bringToFront()
  await expect(page.getByText('first.txt was just downloaded')).toBeVisible({ timeout: 10_000 })
  await expect(firstRow.getByText('Used up')).toBeVisible({ timeout: 10_000 })
  await firstRow.getByRole('button', { name: 'Remove first.txt from the list' }).click()
  await expect(myLinks).toHaveCount(0) // list gone: no earlier links left
})

test('files can be dropped anywhere on the page', async ({ page }) => {
  await page.goto('/')
  const dataTransfer = await page.evaluateHandle(() => {
    const dt = new DataTransfer()
    dt.items.add(new File(['dropped'], 'dropped.txt', { type: 'text/plain' }))
    return dt
  })
  await page.dispatchEvent('footer', 'dragenter', { dataTransfer })
  await expect(page.getByText('Drop files to add them')).toBeVisible()
  await page.dispatchEvent('footer', 'drop', { dataTransfer })
  await expect(page.getByText('Drop files to add them')).toBeHidden()
  await expect(page.getByText('dropped.txt', { exact: true })).toBeVisible()
})

test('the share panel offers ways to send the link, and the home page explains itself', async ({ page }) => {
  await page.goto('/')
  await expect(page.getByRole('heading', { name: 'How it works' })).toBeVisible()
  await uploadFile(page)
  await expect(page.getByText('Send via')).toBeVisible()
  // System share sheet where the browser has one, otherwise Email/WhatsApp links.
  await expect(page.getByRole('button', { name: 'Share…' }).or(page.getByRole('link', { name: 'Email' }))).toBeVisible()
})

test('non-English file names survive the round trip', async ({ page }) => {
  const shareUrl = await uploadFile(page, { name: 'résumé.txt', content: 'bonjour' })
  await page.goto(shareUrl)
  await expect(page.getByRole('heading', { name: 'résumé.txt' })).toBeVisible()
  expect(await downloadFile(page)).toEqual({ name: 'résumé.txt', text: 'bonjour' })
})
