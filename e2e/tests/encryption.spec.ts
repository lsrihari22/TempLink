import fs from 'node:fs/promises'
import { expect, test, type Page } from '@playwright/test'
import AxeBuilder from '@axe-core/playwright'
import { strFromU8, unzipSync } from 'fflate'

const SEALED_LINK = /^http:\/\/localhost:5174\/[a-f0-9]{20}#[A-Za-z0-9_-]{43}$/
const WCAG_TAGS = ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa']

type Pick = { name: string; mimeType: string; buffer: Buffer }

async function uploadEncrypted(page: Page, files: Pick[], note?: string): Promise<string> {
  await page.goto('/')
  await page.locator('input[type="file"]').setInputFiles(files)
  await page.getByLabel('Your name (optional)').fill('Sri')
  if (note) {
    await page.getByRole('button', { name: `Add description for ${files[0].name}` }).click()
    await page.getByRole('textbox', { name: /description/i }).fill(note)
  }
  await page.getByRole('checkbox', { name: 'End-to-end encryption' }).check()
  await page.getByRole('button', { name: /^Upload (file|\d+ files)$/ }).click()
  const link = page.getByRole('link', { name: SEALED_LINK })
  await expect(link).toBeVisible()
  return (await link.textContent())!.trim()
}

test('encrypted link: the server only ever sees scrambled data; the recipient gets the real files', async ({ page }) => {
  await page.goto('/')
  const png = await page.locator('header').screenshot()
  const link = await uploadEncrypted(
    page,
    [
      { name: 'secret-plan.txt', mimeType: 'text/plain', buffer: Buffer.from('launch at dawn') },
      { name: 'pixel.png', mimeType: 'image/png', buffer: png },
    ],
    'Top secret note',
  )
  await expect(page.getByText('End-to-end encrypted', { exact: true })).toBeVisible()
  await expect(page.getByText('Direct download')).toHaveCount(0)

  const token = new URL(link).pathname.slice(1)
  const info = await (await page.request.get(`/api/file/${token}/info`)).json()
  expect(info.data.encrypted).toBe(true)
  expect(info.data.senderName).toBeNull()
  expect(info.data.files.map((f: { originalName: string }) => f.originalName)).toEqual(['file-1.bin', 'file-2.bin'])
  expect(JSON.stringify(info)).not.toContain('secret-plan')
  expect(JSON.stringify(info)).not.toContain('Top secret note')
  const stored = await (await page.request.get(`/api/file/${token}/files/${info.data.files[0].id}/download`)).body()
  expect(stored.toString('latin1')).not.toContain('launch at dawn')

  await page.goto(link)
  await expect(page.getByRole('heading', { name: '2 files' })).toBeVisible()
  await expect(page.getByText('Sri shared 2 files with you')).toBeVisible()
  await expect(page.getByText('secret-plan.txt', { exact: true })).toBeVisible()
  await expect(page.getByText('Top secret note')).toBeVisible()
  const preview = page.getByRole('img', { name: 'Preview of pixel.png' })
  await expect(preview).toHaveAttribute('src', /^blob:/)
  expect(await preview.evaluate((img: HTMLImageElement) => img.complete && img.naturalWidth > 0)).toBe(true)

  const { violations } = await new AxeBuilder({ page }).withTags(WCAG_TAGS).analyze()
  expect(violations.map((v) => `${v.id}: ${v.help}`)).toEqual([])

  const [download] = await Promise.all([
    page.waitForEvent('download'),
    page.getByRole('button', { name: 'Download all (.zip)' }).click(),
  ])
  expect(download.suggestedFilename()).toBe(`templink-${token.slice(0, 8)}.zip`)
  const entries = unzipSync(await fs.readFile((await download.path())!))
  expect(Object.keys(entries).sort()).toEqual(['pixel.png', 'secret-plan.txt'])
  expect(strFromU8(entries['secret-plan.txt'])).toBe('launch at dawn')
  expect(Buffer.from(entries['pixel.png']).equals(png)).toBe(true)
})

test('encrypted link: one file downloads under its real name', async ({ page }) => {
  const link = await uploadEncrypted(page, [{ name: 'hello.txt', mimeType: 'text/plain', buffer: Buffer.from('hi there') }])
  await page.goto(link)
  await expect(page.getByRole('heading', { name: 'hello.txt' })).toBeVisible()
  const [download] = await Promise.all([page.waitForEvent('download'), page.getByRole('button', { name: 'Download file' }).click()])
  expect(download.suggestedFilename()).toBe('hello.txt')
  expect(await fs.readFile((await download.path())!, 'utf8')).toBe('hi there')
})

test('encrypted link without its key explains what is missing', async ({ page }) => {
  const link = await uploadEncrypted(page, [{ name: 'hello.txt', mimeType: 'text/plain', buffer: Buffer.from('hi') }])
  await page.goto(link.split('#')[0])
  await expect(page.getByRole('heading', { name: 'This link is missing its key' })).toBeVisible()
})
