import { render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { describe, expect, it, vi } from 'vitest'
import type { PublicConfig, UploadData } from '@templink/shared/types'
import * as api from '../services/api'
import FileUpload from './FileUpload'

vi.mock(import('../services/api'), async (importOriginal) => ({
  ...(await importOriginal()),
  getConfig: vi.fn(),
  uploadFormData: vi.fn(),
}))

const CONFIG: PublicConfig = {
  maxFileSizeBytes: 1024, // tiny on purpose, so "too large" is easy to test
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
  file: { originalName: 'hello.txt', mimeType: 'text/plain', size: 5 },
  expiresAt: new Date(Date.now() + 3_600_000).toISOString(),
  maxDownloads: 3,
  passwordProtected: true,
  deleteKey: 'k',
}

async function setup() {
  vi.mocked(api.getConfig).mockResolvedValue({ data: CONFIG })
  const onSuccess = vi.fn()
  const user = userEvent.setup()
  const { container } = render(<FileUpload onSuccess={onSuccess} />)
  // Wait until the server limits (from /api/config) are shown.
  await screen.findByText('Up to 1.0 KB · the link expires automatically.')
  const fileInput = container.querySelector('input[type="file"]') as HTMLInputElement
  const pick = async (content = 'hello', name = 'hello.txt', type = 'text/plain') => {
    await user.upload(fileInput, new File([content], name, { type }))
    await screen.findByText(name)
  }
  const submit = () => user.click(screen.getByRole('button', { name: 'Upload file' }))
  const sent = (call = 0) => vi.mocked(api.uploadFormData).mock.calls[call][0]
  return { user, onSuccess, pick, submit, sent }
}

describe('FileUpload', () => {
  it('disables the upload button until a file is chosen', async () => {
    const { pick } = await setup()
    const button = screen.getByRole('button', { name: 'Upload file' })
    expect(button).toBeDisabled()
    await pick()
    expect(button).toBeEnabled()
  })

  it('previews a picked image and lets you remove it', async () => {
    const { user, pick } = await setup()
    await pick('fake-png-bytes', 'photo.png', 'image/png')
    // A local object URL: the picture is shown straight from memory, nothing is uploaded for it.
    expect(screen.getByAltText('Preview of photo.png').getAttribute('src')).toMatch(/^blob:/)

    await user.click(screen.getByRole('button', { name: 'Remove file' }))
    expect(screen.queryByText('photo.png')).not.toBeInTheDocument()
    expect(screen.getByText(/drag & drop a file/i)).toBeInTheDocument()
  })

  it('shows an icon (not a thumbnail) for non-image files', async () => {
    const { pick } = await setup()
    await pick('%PDF', 'notes.pdf', 'application/pdf')
    expect(screen.queryByAltText(/preview of/i)).not.toBeInTheDocument()
    expect(screen.getByText('pdf')).toBeInTheDocument() // extension label on the icon tile
  })

  it('prefills max downloads and expiry with the server defaults', async () => {
    await setup()
    expect(screen.getByLabelText('Max downloads')).toHaveValue(2)
    expect(screen.queryByText(/blank =/i)).not.toBeInTheDocument()
    expect(screen.getByRole('radio', { name: '1 day' })).toHaveAttribute('aria-checked', 'true')
    expect(screen.getByRole('radio', { name: '7 days' })).toHaveAttribute('aria-checked', 'false')
  })

  it('rejects a file larger than the server limit without uploading', async () => {
    const { pick, submit } = await setup()
    await pick('x'.repeat(2048), 'big.txt')
    expect(screen.getByText(/too large/)).toBeInTheDocument()
    await submit()
    expect(await screen.findByRole('alert')).toHaveTextContent('File is too large (max 1.0 KB).')
    expect(api.uploadFormData).not.toHaveBeenCalled()
  })

  it('blocks max downloads above the server cap', async () => {
    const { user, pick, submit } = await setup()
    await pick()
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
    await pick()
    await user.type(screen.getByLabelText('Password (optional)'), '123')
    await submit()
    expect(await screen.findByRole('alert')).toHaveTextContent('Password must be at least 6 characters.')
    expect(api.uploadFormData).not.toHaveBeenCalled()
  })

  it('sends the defaults when nothing is changed', async () => {
    vi.mocked(api.uploadFormData).mockResolvedValue({ data: UPLOADED })
    const { onSuccess, pick, submit, sent } = await setup()
    await pick()
    await submit()

    await waitFor(() => expect(onSuccess).toHaveBeenCalledWith(UPLOADED, expect.any(File)))
    expect((sent().get('file') as File).name).toBe('hello.txt')
    expect(sent().get('maxDownloads')).toBe('2')
    expect(sent().get('expiresInHours')).toBe('24') // relative: the server applies its own clock
    expect(sent().get('expiresAt')).toBeNull()
    expect(sent().get('password')).toBeNull()
    expect(screen.getByText('Upload complete! Share the link below.')).toBeInTheDocument()
  })

  it('sends the chosen options', async () => {
    vi.mocked(api.uploadFormData).mockResolvedValue({ data: UPLOADED })
    const { user, onSuccess, pick, submit, sent } = await setup()
    await pick()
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

  it('sends an absolute date for a custom expiry', async () => {
    vi.mocked(api.uploadFormData).mockResolvedValue({ data: UPLOADED })
    const { user, onSuccess, pick, submit, sent } = await setup()
    await pick()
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
    await pick()
    await submit()
    expect(await screen.findByRole('alert')).toHaveTextContent('Too many requests')

    await user.click(screen.getByRole('button', { name: 'Retry' }))
    await waitFor(() => expect(onSuccess).toHaveBeenCalledWith(UPLOADED, expect.any(File)))
    expect(api.uploadFormData).toHaveBeenCalledTimes(2)
  })
})
