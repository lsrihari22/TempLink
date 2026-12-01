import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { MemoryRouter } from 'react-router-dom'
import { describe, expect, it, vi } from 'vitest'
import type { UploadData } from '@templink/shared/types'
import * as api from '../services/api'
import LinkManager from './LinkManager'

// Replace only the network call; keep the real downloadUrl helper.
vi.mock(import('../services/api'), async (importOriginal) => ({
  ...(await importOriginal()),
  deleteFile: vi.fn(),
}))
// The QR code itself is the library's job; a stub keeps these tests focused.
vi.mock('./QrCode', () => ({ default: ({ value }: { value: string }) => <div data-testid="qr">{value}</div> }))

const TOKEN = 'a1b2c3d4e5f6a7b8c9d0'

function makeUpload(overrides: Partial<UploadData> = {}): UploadData {
  return {
    token: TOKEN,
    links: { relative: { info: `/api/file/${TOKEN}/info`, download: `/api/file/${TOKEN}/download` } },
    file: { originalName: 'report.pdf', mimeType: 'application/pdf', size: 1234 },
    expiresAt: new Date(Date.now() + 2 * 3_600_000 + 60_000).toISOString(),
    maxDownloads: 1,
    passwordProtected: false,
    deleteKey: 'secret-delete-key',
    ...overrides,
  }
}

function renderManager(upload: UploadData | null, onDeleted = vi.fn()) {
  render(
    <MemoryRouter>
      <LinkManager upload={upload} onDeleted={onDeleted} />
    </MemoryRouter>,
  )
  return { onDeleted }
}

describe('LinkManager', () => {
  it('shows a placeholder before anything is uploaded', () => {
    renderManager(null)
    expect(screen.getByText(/upload a file to see shareable links/i)).toBeInTheDocument()
  })

  it('shows the share link, countdown, QR code and direct download link', () => {
    renderManager(makeUpload())
    const shareUrl = `${window.location.origin}/${TOKEN}`
    expect(screen.getByRole('link', { name: shareUrl })).toHaveAttribute('href', shareUrl)
    expect(screen.getByText(/2h 1m left|2h 0m left/)).toBeInTheDocument()
    expect(screen.getByTestId('qr')).toHaveTextContent(shareUrl)
    expect(screen.getByText('Direct download')).toBeInTheDocument()
  })

  it('hides the direct download link for password-protected files', () => {
    renderManager(makeUpload({ passwordProtected: true }))
    expect(screen.queryByText('Direct download')).not.toBeInTheDocument()
    expect(screen.getByText(/share the password separately/i)).toBeInTheDocument()
  })

  it('deletes after confirmation and reports the file name', async () => {
    const user = userEvent.setup()
    vi.mocked(api.deleteFile).mockResolvedValue({ data: { token: TOKEN, deleted: true } })
    const { onDeleted } = renderManager(makeUpload())

    await user.click(screen.getByRole('button', { name: 'Delete this file now' }))
    expect(api.deleteFile).not.toHaveBeenCalled() // first click only asks for confirmation

    await user.click(screen.getByRole('button', { name: 'Yes, delete' }))
    expect(api.deleteFile).toHaveBeenCalledWith(TOKEN, 'secret-delete-key')
    expect(onDeleted).toHaveBeenCalledWith('report.pdf')
  })

  it('cancel leaves the file alone', async () => {
    const user = userEvent.setup()
    renderManager(makeUpload())
    await user.click(screen.getByRole('button', { name: 'Delete this file now' }))
    await user.click(screen.getByRole('button', { name: 'Cancel' }))
    expect(api.deleteFile).not.toHaveBeenCalled()
    expect(screen.getByRole('button', { name: 'Delete this file now' })).toBeInTheDocument()
  })

  it('shows the error and keeps the file when the server refuses', async () => {
    const user = userEvent.setup()
    vi.mocked(api.deleteFile).mockResolvedValue({ error: { code: 'FORBIDDEN', message: 'Invalid delete key' } })
    const { onDeleted } = renderManager(makeUpload())

    await user.click(screen.getByRole('button', { name: 'Delete this file now' }))
    await user.click(screen.getByRole('button', { name: 'Yes, delete' }))
    expect(await screen.findByRole('alert')).toHaveTextContent('You are not allowed to delete this file.')
    expect(onDeleted).not.toHaveBeenCalled()
  })

  it('treats "already deleted" as success', async () => {
    const user = userEvent.setup()
    vi.mocked(api.deleteFile).mockResolvedValue({ error: { code: 'DELETED', message: 'File has been deleted' } })
    const { onDeleted } = renderManager(makeUpload())
    await user.click(screen.getByRole('button', { name: 'Delete this file now' }))
    await user.click(screen.getByRole('button', { name: 'Yes, delete' }))
    expect(onDeleted).toHaveBeenCalledWith('report.pdf')
  })

  it('has no delete button for links saved before delete keys existed', () => {
    const old = makeUpload()
    delete (old as Partial<UploadData>).deleteKey
    renderManager(old)
    expect(screen.queryByRole('button', { name: 'Delete this file now' })).not.toBeInTheDocument()
  })
})
