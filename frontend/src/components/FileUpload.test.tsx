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
  defaultMaxDownloads: 1,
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
  await screen.findByText(/max 1\.0 KB/i)
  const fileInput = container.querySelector('input[type="file"]') as HTMLInputElement
  const pick = async (content = 'hello', name = 'hello.txt') => {
    await user.upload(fileInput, new File([content], name, { type: 'text/plain' }))
    await screen.findByText(new RegExp(`Selected: ${name}`))
  }
  return { user, onSuccess, pick }
}

describe('FileUpload', () => {
  it('disables the upload button until a file is chosen', async () => {
    const { pick } = await setup()
    const button = screen.getByRole('button', { name: 'Upload file' })
    expect(button).toBeDisabled()
    await pick()
    expect(button).toBeEnabled()
  })

  it('rejects a file larger than the server limit without uploading', async () => {
    const { user, pick } = await setup()
    await pick('x'.repeat(2048), 'big.txt')
    expect(screen.getByText(/too large/)).toBeInTheDocument()
    await user.click(screen.getByRole('button', { name: 'Upload file' }))
    expect(await screen.findByRole('alert')).toHaveTextContent('File is too large (max 1.0 KB).')
    expect(api.uploadFormData).not.toHaveBeenCalled()
  })

  it('blocks max downloads above the server cap', async () => {
    const { user, pick } = await setup()
    await pick()
    const input = screen.getByLabelText('Max downloads (optional)')
    expect(input).toHaveAttribute('max', '10') // cap comes from /api/config
    await user.type(input, '99')
    // The browser's built-in validation (the input's max attribute) stops the submit before our
    // own JS check even runs; a real browser shows "Value must be less than or equal to 10".
    expect(input).toBeInvalid()
    await user.click(screen.getByRole('button', { name: 'Upload file' }))
    expect(api.uploadFormData).not.toHaveBeenCalled()
  })

  it('validates the password length', async () => {
    const { user, pick } = await setup()
    await pick()
    await user.type(screen.getByLabelText('Password (optional)'), '123')
    await user.click(screen.getByRole('button', { name: 'Upload file' }))
    expect(await screen.findByRole('alert')).toHaveTextContent('Password must be at least 6 characters.')
    expect(api.uploadFormData).not.toHaveBeenCalled()
  })

  it('sends the file and options, then reports success', async () => {
    vi.mocked(api.uploadFormData).mockResolvedValue({ data: UPLOADED })
    const { user, onSuccess, pick } = await setup()
    await pick()
    await user.type(screen.getByLabelText('Max downloads (optional)'), '3')
    await user.type(screen.getByLabelText('Password (optional)'), 'secret123')
    await user.click(screen.getByRole('button', { name: 'Upload file' }))

    await waitFor(() => expect(onSuccess).toHaveBeenCalledWith(UPLOADED))
    const sent = vi.mocked(api.uploadFormData).mock.calls[0][0]
    expect((sent.get('file') as File).name).toBe('hello.txt')
    expect(sent.get('maxDownloads')).toBe('3')
    expect(sent.get('password')).toBe('secret123')
    expect(sent.get('expiresAt')).toBeNull() // left blank = server default
    expect(screen.getByText('Upload complete! Share the link below.')).toBeInTheDocument()
  })

  it('shows server errors and offers a retry', async () => {
    vi.mocked(api.uploadFormData)
      .mockResolvedValueOnce({ error: { code: 'RATE_LIMITED', message: 'Too many' } })
      .mockResolvedValueOnce({ data: UPLOADED })
    const { user, onSuccess, pick } = await setup()
    await pick()
    await user.click(screen.getByRole('button', { name: 'Upload file' }))
    expect(await screen.findByRole('alert')).toHaveTextContent('Too many requests')

    await user.click(screen.getByRole('button', { name: 'Retry' }))
    await waitFor(() => expect(onSuccess).toHaveBeenCalledWith(UPLOADED))
    expect(api.uploadFormData).toHaveBeenCalledTimes(2)
  })
})
