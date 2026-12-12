import { render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { describe, expect, it, vi } from 'vitest'
import type { PublicConfig, UploadData } from '@templink/shared/types'
import * as api from '../services/api'
import { decryptBytes, decryptManifest, fileLabel, importKey } from '../utils/e2ee'
import FileUpload from './FileUpload'

vi.mock(import('../services/api'), async (importOriginal) => ({
  ...(await importOriginal()),
  getConfig: vi.fn(),
  uploadFormData: vi.fn(),
}))
vi.mock(import('../utils/thumbnail'), async (importOriginal) => ({
  ...(await importOriginal()),
  thumbnailFor: vi.fn(async () => null),
}))

const CONFIG: PublicConfig = {
  maxFileSizeBytes: 1024,
  maxFiles: 3,
  maxTotalSizeBytes: 1536,
  defaultExpiryHours: 24,
  maxExpiryHours: 168,
  defaultMaxDownloads: 2,
  maxDownloadsCap: 10,
  passwordMinLength: 6,
  passwordMaxLength: 128,
}

const FROM_SERVER: UploadData = {
  token: 'a1b2c3d4e5f6a7b8c9d0',
  links: { relative: { info: '/api/file/x/info', download: '/api/file/x/download' } },
  files: [{ id: 'f1', originalName: 'file-1.bin', mimeType: 'application/octet-stream', size: 40 }],
  totalSize: 40,
  expiresAt: new Date(Date.now() + 3_600_000).toISOString(),
  maxDownloads: 2,
  passwordProtected: false,
  senderName: null,
  encrypted: true,
  deleteKey: 'k',
}

async function setup() {
  vi.mocked(api.getConfig).mockResolvedValue({ data: CONFIG })
  vi.mocked(api.uploadFormData).mockResolvedValue({ data: FROM_SERVER })
  const onSuccess = vi.fn()
  const user = userEvent.setup()
  const { container } = render(<FileUpload onSuccess={onSuccess} />)
  await screen.findByText(/Up to 3 files in one link/)
  const fileInput = container.querySelector('input[type="file"]') as HTMLInputElement
  const sent = () => vi.mocked(api.uploadFormData).mock.calls[0][0]
  return { user, onSuccess, fileInput, sent }
}

describe('FileUpload with end-to-end encryption', () => {
  it('is off by default, and a plain upload sends no encryption fields', async () => {
    const { user, fileInput, sent } = await setup()
    expect(screen.getByRole('checkbox', { name: 'End-to-end encryption' })).not.toBeChecked()
    await user.upload(fileInput, new File(['hello'], 'hello.txt', { type: 'text/plain' }))
    await user.click(screen.getByRole('button', { name: 'Upload file' }))
    await waitFor(() => expect(api.uploadFormData).toHaveBeenCalled())
    expect(sent().get('encrypted')).toBeNull()
    expect((sent().get('files') as File).name).toBe('hello.txt')
  })

  it('locks the file, its name, its note and the sender name before upload; the uploader still sees them', async () => {
    const { user, onSuccess, fileInput, sent } = await setup()
    await user.upload(fileInput, new File(['secret words'], 'plan.txt', { type: 'text/plain' }))
    await user.clear(screen.getByLabelText('Your name (optional)'))
    await user.type(screen.getByLabelText('Your name (optional)'), 'Sri')
    await user.click(screen.getByRole('button', { name: 'Add description for plan.txt' }))
    await user.type(screen.getByRole('textbox', { name: /description/i }), 'Read me first')
    await user.click(screen.getByRole('checkbox', { name: 'End-to-end encryption' }))
    await user.click(screen.getByRole('button', { name: 'Upload file' }))
    await waitFor(() => expect(onSuccess).toHaveBeenCalled())

    const fd = sent()
    expect(fd.get('encrypted')).toBe('true')
    expect(fd.get('senderName')).toBeNull()
    expect(fd.get('fileDescriptions')).toBeNull()
    const uploaded = fd.get('files') as File
    expect(uploaded.name).toBe('0.bin')

    const [data, files] = onSuccess.mock.calls[0] as [UploadData, File[]]
    expect(data.files[0]).toMatchObject({ originalName: 'plan.txt', size: 12 })
    expect(data.senderName).toBe('Sri')
    expect(data.encryptionKey).toMatch(/^[A-Za-z0-9_-]{43}$/)
    expect(files.map((f) => f.name)).toEqual(['plan.txt'])

    const key = (await importKey(data.encryptionKey!))!
    const manifest = await decryptManifest(key, String(fd.get('encryptedManifest')))
    expect(manifest.files[0].description).toBe('Read me first')
    const plain = await decryptBytes(key, new Uint8Array(await uploaded.arrayBuffer()), fileLabel(0))
    expect(new TextDecoder().decode(plain)).toBe('secret words')
  })
})
