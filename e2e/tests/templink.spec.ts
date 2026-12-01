import fs from 'node:fs/promises'
import { expect, test, type Page } from '@playwright/test'

// A share link looks like http://localhost:5174/<20 hex chars>
const SHARE_LINK = /^http:\/\/localhost:5174\/[a-f0-9]{20}$/

type UploadOptions = { name?: string; content?: string; maxDownloads?: string; password?: string }

/** Uploads a file through the UI and returns the share link shown afterwards. */
async function uploadFile(page: Page, opts: UploadOptions = {}): Promise<string> {
  const name = opts.name ?? 'hello.txt'
  await page.goto('/')
  await page
    .locator('input[type="file"]')
    .setInputFiles({ name, mimeType: 'text/plain', buffer: Buffer.from(opts.content ?? 'hello from e2e') })
  await expect(page.getByText(`Selected: ${name}`)).toBeVisible()
  if (opts.maxDownloads) await page.getByLabel('Max downloads (optional)').fill(opts.maxDownloads)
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
  await expect(page.getByText(/left\)/)).toBeVisible() // live countdown on the share panel

  await page.goto(shareUrl)
  await expect(page.getByRole('heading', { name: 'Download file' })).toBeVisible()
  await expect(page.getByText('hello.txt')).toBeVisible()
  await expect(page.getByText(/Remaining downloads:\s*1 of 1/)).toBeVisible()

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

test('share links survive a page refresh', async ({ page }) => {
  const shareUrl = await uploadFile(page)
  await page.reload()
  await expect(page.getByRole('link', { name: shareUrl })).toBeVisible()
})

test('non-English file names survive the round trip', async ({ page }) => {
  const shareUrl = await uploadFile(page, { name: 'résumé.txt', content: 'bonjour' })
  await page.goto(shareUrl)
  await expect(page.getByText('résumé.txt')).toBeVisible()
  expect(await downloadFile(page)).toEqual({ name: 'résumé.txt', text: 'bonjour' })
})
