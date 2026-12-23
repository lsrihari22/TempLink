import { act, render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { describe, expect, it, vi } from 'vitest'
import type { PublicConfig, UploadData } from '@templink/shared/types'
import * as api from '../services/api'
import * as thumbnails from '../utils/thumbnail'
import FileUpload from './FileUpload'

vi.mock(import('../services/api'), async (importOriginal) => ({
  ...(await importOriginal()),
  getConfig: vi.fn(),
  uploadFormData: vi.fn(),
}))
// The fake browser (jsdom) can't draw images; previews are tested in the real browser (e2e).
vi.mock(import('../utils/thumbnail'), async (importOriginal) => ({
  ...(await importOriginal()),
  thumbnailFor: vi.fn(async () => null),
}))

// Tiny limits on purpose, so every limit is easy to hit in a test.
const CONFIG: PublicConfig = {
  maxFileSizeBytes: 1024, // 1.0 KB per file
  maxFiles: 3,
  maxTotalSizeBytes: 1536, // 1.5 KB together
  defaultExpiryHours: 24,
  maxExpiryHours: 168,
  defaultMaxDownloads: 2, // not 1, to prove the prefilled value really comes from the server
  maxDownloadsCap: 10,
  passwordMinLength: 6,
  passwordMaxLength: 128,
}

const UPLOADED: UploadData = {
  token: 'a1b2c3d4e5f6a7b8c9d0',
  links: { relative: { info: '/api/file/x/info', download: '/api/file/x/download' } },
  files: [{ id: 'f1', originalName: 'hello.txt', mimeType: 'text/plain', size: 5 }],
  totalSize: 5,
  expiresAt: new Date(Date.now() + 3_600_000).toISOString(),
  maxDownloads: 3,
  passwordProtected: true,
  deleteKey: 'k',
}

const file = (name: string, content = 'hello', type = 'text/plain') => new File([content], name, { type })

async function setup() {
  vi.mocked(api.getConfig).mockResolvedValue({ data: CONFIG })
  const onSuccess = vi.fn()
  const user = userEvent.setup()
  const { container } = render(<FileUpload onSuccess={onSuccess} />)
  // Wait until the server limits (from /api/config) are shown.
  await screen.findByText(/Up to 3 files in one link · 1\.0 KB each/)
  const fileInput = container.querySelector('input[type="file"]') as HTMLInputElement
  const pick = async (...files: File[]) => {
    await user.upload(fileInput, files)
  }
  const submit = () => user.click(screen.getByRole('button', { name: /^Upload/ }))
  const sent = (call = 0) => vi.mocked(api.uploadFormData).mock.calls[call][0]
  const listed = () => screen.queryAllByRole('listitem').map((li) => li.querySelector('p')?.textContent)
  return { user, onSuccess, pick, submit, sent, listed }
}

describe('FileUpload', () => {
  it('disables the upload button until a file is chosen, and counts the files', async () => {
    const { pick } = await setup()
    expect(screen.getByRole('button', { name: 'Upload file' })).toBeDisabled()
    await pick(file('a.txt'))
    expect(screen.getByRole('button', { name: 'Upload file' })).toBeEnabled()
    await pick(file('b.txt'))
    expect(screen.getByRole('button', { name: 'Upload 2 files' })).toBeEnabled()
  })

  it('previews a picked image and lets you remove it', async () => {
    const { user, pick } = await setup()
    await pick(file('photo.png', 'fake-png-bytes', 'image/png'))
    // A local object URL: the picture is shown straight from memory, nothing is uploaded for it.
    expect((await screen.findByAltText('Preview of photo.png')).getAttribute('src')).toMatch(/^blob:/)

    await user.click(screen.getByRole('button', { name: 'Remove photo.png' }))
    expect(screen.queryByText('photo.png')).not.toBeInTheDocument()
    expect(screen.getByText(/drag & drop files/i)).toBeInTheDocument()
  })

  it('shows an icon (not a thumbnail) for non-image files', async () => {
    const { pick } = await setup()
    await pick(file('notes.pdf', '%PDF', 'application/pdf'))
    expect(screen.queryByAltText(/preview of/i)).not.toBeInTheDocument()
    expect(screen.getByText('pdf')).toBeInTheDocument() // extension label on the icon tile
  })

  it('renames a file (the extension stays) and uploads it under the new name', async () => {
    vi.mocked(api.uploadFormData).mockResolvedValue({ data: UPLOADED })
    const { user, onSuccess, pick, submit, sent } = await setup()
    await pick(file('IMG_20261118_091424.jpg', 'x', 'image/jpeg'))

    await user.click(screen.getByRole('button', { name: 'Rename IMG_20261118_091424.jpg' }))
    const box = screen.getByLabelText('New name for IMG_20261118_091424.jpg')
    expect(box).toHaveValue('IMG_20261118_091424') // only the name part is editable
    expect(screen.getByText('.jpg')).toBeInTheDocument()
    await user.clear(box)
    await user.type(box, 'Goa trip{Enter}') // Enter saves the name – it must NOT submit the form

    expect(screen.getByText('Goa trip.jpg')).toBeInTheDocument()
    expect(screen.getByText(/renamed from IMG_20261118_091424.jpg/)).toBeInTheDocument()
    expect(api.uploadFormData).not.toHaveBeenCalled()

    await submit()
    await waitFor(() => expect(onSuccess).toHaveBeenCalled())
    const uploaded = sent().getAll('files') as File[]
    expect(uploaded.map((f) => f.name)).toEqual(['Goa trip.jpg'])
    expect(uploaded[0].type).toBe('image/jpeg')
  })

  it('refuses names with forbidden characters, and Escape keeps the old name', async () => {
    const { user, pick } = await setup()
    await pick(file('notes.txt'))
    await user.click(screen.getByRole('button', { name: 'Rename notes.txt' }))
    const box = screen.getByLabelText('New name for notes.txt')
    await user.clear(box)
    await user.type(box, 'a/b{Enter}')
    expect(screen.getByRole('alert')).toHaveTextContent('Names can’t contain')
    expect(box).toHaveAttribute('aria-invalid', 'true')

    await user.clear(box)
    await user.type(box, '{Enter}')
    expect(screen.getByRole('alert')).toHaveTextContent('Enter a name.')

    await user.type(box, 'whatever{Escape}')
    expect(screen.getByText('notes.txt')).toBeInTheDocument()
    expect(screen.queryByRole('alert')).not.toBeInTheDocument()
  })

  it('adds a description per file and sends them in file order', async () => {
    vi.mocked(api.uploadFormData).mockResolvedValue({ data: UPLOADED })
    const { user, onSuccess, pick, submit, sent } = await setup()
    await pick(file('a.txt'), file('b.txt'), file('c.txt'))

    await user.click(screen.getByRole('button', { name: 'Add description for a.txt' }))
    await user.type(screen.getByLabelText('Description for a.txt'), 'First draft')
    expect(screen.getByText('11/300')).toBeInTheDocument() // live character count
    await user.click(screen.getByRole('button', { name: 'Add description for c.txt' }))
    await user.type(screen.getByLabelText('Description for c.txt'), 'Final{Enter}signed') // line breaks allowed
    await submit()

    await waitFor(() => expect(onSuccess).toHaveBeenCalled())
    expect(JSON.parse(String(sent().get('fileDescriptions')))).toEqual(['First draft', null, 'Final\nsigned'])
  })

  it('sends no descriptions when none were written, and forgets them when a file is removed', async () => {
    vi.mocked(api.uploadFormData).mockResolvedValue({ data: UPLOADED })
    const { user, onSuccess, pick, submit, sent } = await setup()
    await pick(file('a.txt'), file('b.txt'))
    await user.click(screen.getByRole('button', { name: 'Add description for a.txt' }))
    await user.type(screen.getByLabelText('Description for a.txt'), 'gone soon')
    await user.click(screen.getByRole('button', { name: 'Remove a.txt' }))
    await submit()

    await waitFor(() => expect(onSuccess).toHaveBeenCalled())
    expect(sent().get('fileDescriptions')).toBeNull()
  })

  it('sends the sender name and remembers it for next time (but never the password)', async () => {
    localStorage.removeItem('templink:senderName')
    vi.mocked(api.uploadFormData).mockResolvedValue({ data: UPLOADED })
    const { user, onSuccess, pick, submit, sent } = await setup()
    await pick(file('a.txt'))
    await user.type(screen.getByLabelText('Your name (optional)'), '  Sri  ')
    expect(screen.getByText(/“Sri shared a file with you”/)).toBeInTheDocument() // live preview of the wording
    await user.type(screen.getByLabelText('Password (optional)'), 'secret123')
    await submit()
    await waitFor(() => expect(onSuccess).toHaveBeenCalled())
    expect(sent().get('senderName')).toBe('Sri')
    expect(localStorage.getItem('templink:senderName')).toBe('Sri')
    expect(JSON.stringify({ ...localStorage })).not.toContain('secret123')
    localStorage.removeItem('templink:senderName')
  })

  it('pre-fills the remembered name; an empty name is not sent', async () => {
    localStorage.setItem('templink:senderName', 'Sri')
    vi.mocked(api.uploadFormData).mockResolvedValue({ data: UPLOADED })
    const { user, onSuccess, pick, submit, sent } = await setup()
    const box = screen.getByLabelText('Your name (optional)')
    expect(box).toHaveValue('Sri')
    await user.clear(box)
    await pick(file('a.txt'))
    await submit()
    await waitFor(() => expect(onSuccess).toHaveBeenCalled())
    expect(sent().get('senderName')).toBeNull()
    expect(localStorage.getItem('templink:senderName')).toBeNull() // cleared box = forget the name
  })

  it('adds files in several steps, skips duplicates and stops at the file limit', async () => {
    const { pick, listed } = await setup()
    const a = file('a.txt')
    const b = file('b.txt')
    await pick(a, b)
    await pick(b, file('c.txt')) // b again: skipped
    expect(listed()).toEqual(['a.txt', 'b.txt', 'c.txt'])
    expect(screen.getByText(/3 files ·/)).toBeInTheDocument()
    expect(screen.queryByText('Add more files')).not.toBeInTheDocument() // full: no more drop zone
  })

  it('tells you when files did not fit', async () => {
    const { pick, listed } = await setup()
    await pick(file('a.txt'), file('b.txt'), file('c.txt'), file('d.txt'))
    expect(listed()).toEqual(['a.txt', 'b.txt', 'c.txt'])
    expect(screen.getByText('Only 3 files fit in one link; 1 not added.')).toBeInTheDocument()
  })

  it('adds files pasted with Ctrl+V (screenshots get a unique name)', async () => {
    const { listed } = await setup()
    const paste = new Event('paste', { bubbles: true, cancelable: true })
    Object.defineProperty(paste, 'clipboardData', { value: { files: [file('image.png', 'x', 'image/png')] } })
    act(() => {
      window.dispatchEvent(paste)
    })
    await waitFor(() => expect(listed()[0]).toMatch(/^pasted-.*.png$/))
    expect(paste.defaultPrevented).toBe(true)
  })

  it('ignores ordinary text pastes', async () => {
    const { listed } = await setup()
    const paste = new Event('paste', { bubbles: true, cancelable: true })
    Object.defineProperty(paste, 'clipboardData', { value: { files: [] } })
    act(() => {
      window.dispatchEvent(paste)
    })
    expect(listed()).toEqual([])
    expect(paste.defaultPrevented).toBe(false) // the text still lands where it was pasted
  })

  it('accepts files dropped anywhere on the page, with an overlay while dragging', async () => {
    const { listed } = await setup()
    const dataTransfer = { types: ['Files'], files: [file('dropped.txt')] }
    // Fired at an element outside the drop zone and bubbling up, like a real drop on the page: it passes
    // react-dropzone's document listeners on the way (dispatching on window directly would skip them).
    const fire = (type: string) => {
      const e = new Event(type, { bubbles: true, cancelable: true })
      Object.defineProperty(e, 'dataTransfer', { value: dataTransfer })
      act(() => {
        document.body.dispatchEvent(e)
      })
      return e
    }
    fire('dragenter')
    expect(screen.getByTestId('drop-overlay')).toBeInTheDocument()
    expect(fire('dragover').defaultPrevented).toBe(true) // tells the browser a drop is allowed here
    fire('drop')
    expect(screen.queryByTestId('drop-overlay')).not.toBeInTheDocument()
    await waitFor(() => expect(listed()).toEqual(['dropped.txt']))
  })

  it('prefills max downloads and expiry with the server defaults', async () => {
    await setup()
    expect(screen.getByLabelText('Max downloads')).toHaveValue(2)
    expect(screen.getByRole('radio', { name: '1 day' })).toHaveAttribute('aria-checked', 'true')
    expect(screen.getByRole('radio', { name: '7 days' })).toHaveAttribute('aria-checked', 'false')
  })

  it('says "per file" once there are several files', async () => {
    const { pick } = await setup()
    await pick(file('a.txt'), file('b.txt'))
    expect(screen.getByLabelText('Max downloads (per file)')).toBeInTheDocument()
    expect(screen.getByText(/“Download all” counts once for each file/)).toBeInTheDocument()
  })

  it('rejects a file larger than the per-file limit without uploading', async () => {
    const { pick, submit } = await setup()
    await pick(file('big.txt', 'x'.repeat(2048)))
    expect(screen.getByText(/too large \(max 1\.0 KB\)/)).toBeInTheDocument()
    await submit()
    expect(await screen.findByRole('alert')).toHaveTextContent('“big.txt” is too large (max 1.0 KB per file).')
    expect(api.uploadFormData).not.toHaveBeenCalled()
  })

  it('rejects files that are too large together', async () => {
    const { pick, submit } = await setup()
    await pick(file('a.txt', 'x'.repeat(800)), file('b.txt', 'y'.repeat(800))) // each fine, 1600 B together
    expect(screen.getByText(/too large together/)).toBeInTheDocument()
    await submit()
    expect(await screen.findByRole('alert')).toHaveTextContent('The files are too large together (max 1.5 KB in total).')
    expect(api.uploadFormData).not.toHaveBeenCalled()
  })

  it('blocks max downloads above the server cap', async () => {
    const { user, pick, submit } = await setup()
    await pick(file('a.txt'))
    const input = screen.getByLabelText('Max downloads')
    expect(input).toHaveAttribute('max', '10') // cap comes from /api/config
    await user.clear(input)
    await user.type(input, '99')
    // The browser's built-in validation (the input's max attribute) stops the submit before our
    // own JS check even runs; a real browser shows "Value must be less than or equal to 10".
    expect(input).toBeInvalid()
    await submit()
    expect(api.uploadFormData).not.toHaveBeenCalled()
  })

  it('validates the password length', async () => {
    const { user, pick, submit } = await setup()
    await pick(file('a.txt'))
    await user.type(screen.getByLabelText('Password (optional)'), '123')
    await submit()
    expect(await screen.findByRole('alert')).toHaveTextContent('Password must be at least 6 characters.')
    expect(api.uploadFormData).not.toHaveBeenCalled()
  })

  it('sends all files and the defaults when nothing else is changed', async () => {
    vi.mocked(api.uploadFormData).mockResolvedValue({ data: UPLOADED })
    const { onSuccess, pick, submit, sent } = await setup()
    await pick(file('a.txt'), file('b.csv', '1,2', 'text/csv'))
    await submit()

    await waitFor(() => expect(onSuccess).toHaveBeenCalledWith(UPLOADED, [expect.any(File), expect.any(File)]))
    expect((sent().getAll('files') as File[]).map((f) => f.name)).toEqual(['a.txt', 'b.csv'])
    expect(sent().get('maxDownloads')).toBe('2')
    expect(sent().get('expiresInHours')).toBe('24') // relative: the server applies its own clock
    expect(sent().get('expiresAt')).toBeNull()
    expect(sent().get('password')).toBeNull()
    expect(screen.getByText('Upload complete! Share the link below.')).toBeInTheDocument()
    expect(screen.queryAllByRole('listitem')).toHaveLength(0) // form reset for the next upload
  })

  it('sends the chosen options', async () => {
    vi.mocked(api.uploadFormData).mockResolvedValue({ data: UPLOADED })
    const { user, onSuccess, pick, submit, sent } = await setup()
    await pick(file('a.txt'))
    await user.clear(screen.getByLabelText('Max downloads'))
    await user.type(screen.getByLabelText('Max downloads'), '3')
    await user.type(screen.getByLabelText('Password (optional)'), 'secret123')
    await user.click(screen.getByRole('radio', { name: '6 hours' }))
    await submit()

    await waitFor(() => expect(onSuccess).toHaveBeenCalled())
    expect(sent().get('maxDownloads')).toBe('3')
    expect(sent().get('password')).toBe('secret123')
    expect(sent().get('expiresInHours')).toBe('6')
  })

  it('burn after reading locks max downloads to 1 and is sent; it resets after the upload', async () => {
    vi.mocked(api.uploadFormData).mockResolvedValue({ data: UPLOADED })
    const { user, onSuccess, pick, submit, sent } = await setup()
    await pick(file('a.txt'))
    await user.clear(screen.getByLabelText('Max downloads'))
    await user.type(screen.getByLabelText('Max downloads'), '5')

    const burn = screen.getByRole('checkbox', { name: 'Burn after reading' })
    expect(burn).toHaveAccessibleDescription(/first download deletes the link and the file/)
    await user.click(burn)
    expect(screen.getByLabelText('Max downloads')).toBeDisabled()
    expect(screen.getByLabelText('Max downloads')).toHaveValue(1)
    await submit()

    await waitFor(() => expect(onSuccess).toHaveBeenCalled())
    expect(sent().get('burnAfterReading')).toBe('true')
    expect(sent().get('maxDownloads')).toBe('1')
    expect(screen.getByRole('checkbox', { name: 'Burn after reading' })).not.toBeChecked()
    expect(screen.getByLabelText('Max downloads')).toHaveValue(2) // back to the server default
  })

  it('sends a preview picture for each file that has one, named after its position', async () => {
    const preview = new Blob(['jpeg'], { type: 'image/jpeg' })
    vi.mocked(thumbnails.thumbnailFor).mockImplementation(async (f: File) => (f.name === 'photo.png' ? preview : null))
    vi.mocked(api.uploadFormData).mockResolvedValue({ data: UPLOADED })
    const { onSuccess, pick, submit, sent } = await setup()
    await pick(file('notes.txt'), file('photo.png', 'png', 'image/png'))
    await submit()

    await waitFor(() => expect(onSuccess).toHaveBeenCalled())
    const sentPreviews = sent().getAll('thumbnails') as File[]
    expect(sentPreviews.map((p) => p.name)).toEqual(['1.jpg']) // photo.png is file number 1
    vi.mocked(thumbnails.thumbnailFor).mockImplementation(async () => null)
  })

  it('sends no previews for a burn-after-reading link', async () => {
    vi.mocked(thumbnails.thumbnailFor).mockImplementation(async () => new Blob(['jpeg'], { type: 'image/jpeg' }))
    vi.mocked(api.uploadFormData).mockResolvedValue({ data: UPLOADED })
    const { user, onSuccess, pick, submit, sent } = await setup()
    await pick(file('photo.png', 'png', 'image/png'))
    await user.click(screen.getByRole('checkbox', { name: 'Burn after reading' }))
    await submit()

    await waitFor(() => expect(onSuccess).toHaveBeenCalled())
    expect(sent().getAll('thumbnails')).toEqual([])
    vi.mocked(thumbnails.thumbnailFor).mockImplementation(async () => null)
  })

  it('does not send burnAfterReading when it is off', async () => {
    vi.mocked(api.uploadFormData).mockResolvedValue({ data: UPLOADED })
    const { onSuccess, pick, submit, sent } = await setup()
    await pick(file('a.txt'))
    await submit()
    await waitFor(() => expect(onSuccess).toHaveBeenCalled())
    expect(sent().get('burnAfterReading')).toBeNull()
  })

  it('sends an absolute date for a custom expiry', async () => {
    vi.mocked(api.uploadFormData).mockResolvedValue({ data: UPLOADED })
    const { user, onSuccess, pick, submit, sent } = await setup()
    await pick(file('a.txt'))
    await user.click(screen.getByRole('radio', { name: 'Custom' }))
    expect(screen.getByLabelText('Custom expiry date and time')).not.toHaveValue('') // prefilled
    await submit()

    await waitFor(() => expect(onSuccess).toHaveBeenCalled())
    expect(sent().get('expiresInHours')).toBeNull()
    expect(new Date(String(sent().get('expiresAt'))).getTime()).toBeGreaterThan(Date.now())
  })

  it('shows server errors and offers a retry', async () => {
    vi.mocked(api.uploadFormData)
      .mockResolvedValueOnce({ error: { code: 'RATE_LIMITED', message: 'Too many' } })
      .mockResolvedValueOnce({ data: UPLOADED })
    const { user, onSuccess, pick, submit } = await setup()
    await pick(file('a.txt'))
    await submit()
    expect(await screen.findByRole('alert')).toHaveTextContent('Too many requests')

    await user.click(screen.getByRole('button', { name: 'Retry' }))
    await waitFor(() => expect(onSuccess).toHaveBeenCalledWith(UPLOADED, [expect.any(File)]))
    expect(api.uploadFormData).toHaveBeenCalledTimes(2)
  })

  it('"More options" (phones) opens and closes, and stays open while an option is used', async () => {
    const user = userEvent.setup()
    render(<FileUpload />)
    const toggle = screen.getByRole('button', { name: /^More options/ })
    expect(toggle).toHaveAttribute('aria-expanded', 'false')
    await user.click(toggle)
    expect(toggle).toHaveAttribute('aria-expanded', 'true')
    await user.click(toggle)
    expect(toggle).toHaveAttribute('aria-expanded', 'false')
    await user.click(screen.getByRole('checkbox', { name: 'Burn after reading' }))
    expect(toggle).toHaveAttribute('aria-expanded', 'true')
    expect(toggle).toBeDisabled()
  })
})
