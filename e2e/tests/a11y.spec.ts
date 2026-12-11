// Accessibility check: axe (the engine behind Chrome's Lighthouse accessibility audit) scans each page for
// problems a person using a screen reader, a keyboard or weaker eyesight would hit: missing labels,
// low colour contrast, broken ARIA, buttons without names, wrong heading order…
// Every page is checked in BOTH themes, because a colour can pass on dark and fail on light.
import { expect, test, type Page } from '@playwright/test'
import AxeBuilder from '@axe-core/playwright'

const THEMES = ['dark', 'light'] as const

// The WCAG 2.1 A + AA rules (the level most laws and companies ask for).
const WCAG_TAGS = ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa']

async function expectNoProblems(page: Page, where: string) {
  const { violations } = await new AxeBuilder({ page }).withTags(WCAG_TAGS).analyze()
  const report = violations.map(
    (v) => `${v.id} (${v.impact}): ${v.help} – ${v.nodes.length}× e.g. ${v.nodes[0].target.join(' ')}: ${v.nodes[0].failureSummary}`,
  )
  expect(report, `accessibility problems on ${where}`).toEqual([])
}

/** Creates a share straight through the API (quicker than clicking through the form). Returns its token. */
async function createShare(page: Page, fields: Record<string, string>, files: { name: string; type: string; body: string }[]) {
  const form = new FormData()
  for (const f of files) form.append('files', new Blob([f.body], { type: f.type }), f.name)
  for (const [k, v] of Object.entries(fields)) form.append(k, v)
  const res = await page.request.post('/api/upload', { multipart: form })
  expect(res.status()).toBe(200)
  return (await res.json()).data.token as string
}

for (const theme of THEMES) {
  test.describe(`${theme} theme`, () => {
    test.beforeEach(async ({ page }) => {
      await page.addInitScript((t) => localStorage.setItem('templink:theme', t), theme)
      await page.emulateMedia({ reducedMotion: 'reduce' }) // no half-faded elements while axe measures contrast
    })

    test('upload page: empty, filled in, and after uploading', async ({ page }) => {
      await page.goto('/')
      await expect(page.getByRole('heading', { name: 'Share files' })).toBeVisible()
      await expectNoProblems(page, 'the empty upload form')

      await page.locator('input[type="file"]').setInputFiles([
        { name: 'notes.txt', mimeType: 'text/plain', buffer: Buffer.from('hello') },
        { name: 'data.csv', mimeType: 'text/csv', buffer: Buffer.from('a,b') },
      ])
      await page.getByRole('button', { name: 'Add description for notes.txt' }).click()
      await page.getByLabel('Description for notes.txt').fill('Read me first')
      await page.getByRole('radio', { name: 'Custom' }).click()
      await page.getByLabel('Password (optional)').fill('secret123')
      await page.getByRole('checkbox', { name: 'Burn after reading' }).check()
      await expectNoProblems(page, 'the filled-in upload form')

      await page.getByRole('button', { name: 'Upload 2 files' }).click()
      await expect(page.getByText('Upload complete! Share the link below.')).toBeVisible()
      await page.getByRole('button', { name: 'Show QR' }).click()
      await expect(page.getByAltText('QR code for the share link')).toBeVisible()
      await expectNoProblems(page, 'the share panel')

      // A second upload moves the first one into "My links".
      await page.locator('input[type="file"]').setInputFiles([
        { name: 'second.txt', mimeType: 'text/plain', buffer: Buffer.from('two') },
      ])
      await page.getByRole('button', { name: 'Upload file' }).click()
      await expect(page.getByRole('list', { name: 'My links' }).getByText(/Active · /)).toBeVisible()
      await expectNoProblems(page, 'the share panel with "My links"')

      await page.getByRole('button', { name: 'Delete this file now' }).click()
      await expectNoProblems(page, 'the delete confirmation')
    })

    test('download pages: several files, one file, burn after reading', async ({ page }) => {
      const many = await createShare(page, { senderName: 'Sri', fileDescriptions: '["First", null]' }, [
        { name: 'notes.txt', type: 'text/plain', body: 'one' },
        { name: 'data.csv', type: 'text/csv', body: 'a,b' },
      ])
      await page.goto(`/${many}`)
      await expect(page.getByRole('heading', { name: '2 files' })).toBeVisible()
      await expectNoProblems(page, 'a download page with several files')

      const one = await createShare(page, { maxDownloads: '10', fileDescriptions: '["A note"]' }, [
        { name: 'report.txt', type: 'text/plain', body: 'x' },
      ])
      await page.goto(`/${one}`)
      await expect(page.getByRole('heading', { name: 'report.txt' })).toBeVisible()
      await expectNoProblems(page, 'a single-file download page')

      const burn = await createShare(page, { burnAfterReading: 'true' }, [{ name: 'secret.txt', type: 'text/plain', body: 'x' }])
      await page.goto(`/${burn}`)
      await expect(page.getByText(/Burn after reading\./)).toBeVisible()
      await expectNoProblems(page, 'a burn-after-reading download page')
    })

    test('password page, wrong password, and pages for links that no longer work', async ({ page }) => {
      const locked = await createShare(page, { password: 'secret123', senderName: 'Sri' }, [
        { name: 'a.txt', type: 'text/plain', body: 'x' },
      ])
      await page.goto(`/${locked}`)
      await expect(page.getByRole('heading', { name: 'Password required' })).toBeVisible()
      await page.getByLabel('Password', { exact: true }).fill('wrong-one')
      await page.getByRole('button', { name: 'Unlock' }).click()
      await expect(page.getByRole('alert')).toBeVisible()
      await expectNoProblems(page, 'the password page with an error')

      const burned = await createShare(page, { burnAfterReading: 'true' }, [{ name: 'b.txt', type: 'text/plain', body: 'x' }])
      expect((await page.request.get(`/api/file/${burned}/download`)).status()).toBe(200)
      await page.goto(`/${burned}`)
      await expect(page.getByRole('heading', { name: 'This link has burned' })).toBeVisible()
      await expectNoProblems(page, 'the "burned" page')

      await page.goto('/0123456789abcdef0123') // valid shape, unknown link
      await expect(page.getByText('Unable to load file')).toBeVisible()
      await expectNoProblems(page, 'the "not found" page')
    })
  })
}
