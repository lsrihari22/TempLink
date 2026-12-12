import { render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { MemoryRouter, Route, Routes } from 'react-router-dom'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { FileInfoData } from '@templink/shared/types'
import * as api from '../services/api'
import { encryptBytes, encryptManifest, fileLabel, generateKey, type Manifest } from '../utils/e2ee'
import FileDownload from './FileDownload'

vi.mock(import('../services/api'), async (importOriginal) => ({
  ...(await importOriginal()),
  getInfo: vi.fn(),
  unlock: vi.fn(),
  fetchBytes: vi.fn(),
}))

const TOKEN = 'a1b2c3d4e5f6a7b8c9d0'
const MANIFEST: Manifest = {
  senderName: 'Sri',
  files: [{ name: 'plan.txt', type: 'text/plain', size: 12, description: 'Read me first' }],
}

async function sealedShare(overrides: Partial<FileInfoData> = {}) {
  const { key, encoded } = await generateKey()
  const data: FileInfoData = {
    token: TOKEN,
    files: [
      {
        id: 'f1',
        originalName: 'file-1.bin',
        mimeType: 'application/octet-stream',
        size: 40,
        downloadCount: 0,
        remainingDownloads: 2,
        hasPreview: false,
      },
    ],
    fileCount: 1,
    totalSize: 40,
    createdAt: new Date().toISOString(),
    expiresAt: new Date(Date.now() + 3_600_000).toISOString(),
    maxDownloads: 2,
    passwordProtected: false,
    senderName: null,
    burnAfterReading: false,
    encrypted: true,
    encryptedManifest: await encryptManifest(key, MANIFEST),
    status: 'active',
    ...overrides,
  }
  vi.mocked(api.getInfo).mockResolvedValue({ data })
  return { key, encoded }
}

function renderAt(path: string) {
  render(
    <MemoryRouter initialEntries={[path]}>
      <Routes>
        <Route path="/:token" element={<FileDownload />} />
      </Routes>
    </MemoryRouter>,
  )
}

afterEach(() => {
  vi.restoreAllMocks()
})

describe('FileDownload with an end-to-end encrypted link', () => {
  it('shows the real name, sender and note once the key from the link opens them', async () => {
    const { encoded } = await sealedShare()
    renderAt(`/${TOKEN}#${encoded}`)
    expect(await screen.findByRole('heading', { name: 'plan.txt' })).toBeInTheDocument()
    expect(screen.getByText('Sri shared a file with you')).toBeInTheDocument()
    expect(screen.getByText('Read me first')).toBeInTheDocument()
    expect(screen.getByText('End-to-end encrypted.')).toBeInTheDocument()
    expect(screen.queryByText(/file-1\.bin/)).not.toBeInTheDocument()
    expect(screen.queryByRole('link', { name: /Download file/ })).not.toBeInTheDocument()
  })

  it('downloads the scrambled bytes, unlocks them in the browser and saves the real file', async () => {
    const { key, encoded } = await sealedShare()
    const sealed = await encryptBytes(key, new TextEncoder().encode('hello secret'), fileLabel(0))
    vi.mocked(api.fetchBytes).mockResolvedValue({ data: sealed.slice().buffer })
    const created = vi.spyOn(URL, 'createObjectURL').mockReturnValue('blob:saved')
    vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => {})
    const user = userEvent.setup()
    renderAt(`/${TOKEN}#${encoded}`)

    await user.click(await screen.findByRole('button', { name: 'Download file' }))

    await waitFor(() => expect(created).toHaveBeenCalled())
    expect(api.fetchBytes).toHaveBeenCalledWith(`/api/file/${TOKEN}/download`)
    const saved = created.mock.calls[0][0] as File
    expect([saved.name, saved.type, await saved.text()]).toEqual(['plan.txt', 'text/plain', 'hello secret'])
  })

  it('explains a link without its key instead of showing scrambled names', async () => {
    await sealedShare()
    renderAt(`/${TOKEN}`)
    expect(await screen.findByRole('heading', { name: 'This link is missing its key' })).toBeInTheDocument()
  })

  it('says so when the key in the link is wrong', async () => {
    await sealedShare()
    const { encoded: otherKey } = await generateKey()
    renderAt(`/${TOKEN}#${otherKey}`)
    expect(await screen.findByRole('heading', { name: 'This link’s key does not match' })).toBeInTheDocument()
  })

  it('a password-protected encrypted link still asks for the password first', async () => {
    const { encoded } = await sealedShare({ passwordProtected: true, files: [], totalSize: null, encryptedManifest: null })
    renderAt(`/${TOKEN}#${encoded}`)
    expect(await screen.findByRole('heading', { name: 'Password required' })).toBeInTheDocument()
  })
})
