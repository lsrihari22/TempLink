import { fireEvent, render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { MemoryRouter } from 'react-router-dom'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { UploadData } from '@templink/shared/types'
import * as api from '../services/api'
import LinkManager from './LinkManager'

// Replace only the network call; keep the real downloadUrl helper.
vi.mock(import('../services/api'), async (importOriginal) => ({
  ...(await importOriginal()),
  deleteFile: vi.fn(),
}))
// The QR image itself is the library's job; a stub img lets us simulate it finishing loading.
vi.mock('./QrCode', () => ({
  default: ({ value, onLoad }: { value: string; onLoad?: () => void }) => (
    <img data-testid="qr" alt={value} onLoad={onLoad} />
  ),
}))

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

type Extra = { file?: File | null; scrollIntoViewOnMount?: boolean }

function renderManager(upload: UploadData | null, extra: Extra = {}, onDeleted = vi.fn()) {
  render(
    <MemoryRouter>
      <LinkManager upload={upload} onDeleted={onDeleted} {...extra} />
    </MemoryRouter>,
  )
  return { onDeleted }
}

// jsdom can't scroll; record the calls instead.
const scrollIntoView = vi.fn()
beforeEach(() => {
  Element.prototype.scrollIntoView = scrollIntoView
})
afterEach(() => {
  // @ts-expect-error - remove the stub again (jsdom doesn't have this method)
  delete Element.prototype.scrollIntoView
})

describe('LinkManager', () => {
  it('shows a placeholder before anything is uploaded', () => {
    renderManager(null)
    expect(screen.getByText(/upload a file to see shareable links/i)).toBeInTheDocument()
  })

  it('shows the file, countdown, share link and direct download link', () => {
    renderManager(makeUpload())
    const shareUrl = `${window.location.origin}/${TOKEN}`
    expect(screen.getByRole('heading', { name: 'report.pdf' })).toBeInTheDocument()
    expect(screen.getByText(/2h 1m left|2h 0m left/)).toBeInTheDocument()
    expect(screen.getByRole('link', { name: shareUrl })).toHaveAttribute('href', shareUrl)
    expect(screen.getByText('Direct download')).toBeInTheDocument()
  })

  it('previews an uploaded image when the File is still available', () => {
    const file = new File(['img'], 'photo.png', { type: 'image/png' })
    renderManager(makeUpload({ file: { originalName: 'photo.png', mimeType: 'image/png', size: 3 } }), { file })
    expect(screen.getByAltText('Preview of photo.png')).toBeInTheDocument()
  })

  it('falls back to a type icon after a refresh (no File in memory)', () => {
    renderManager(makeUpload({ file: { originalName: 'photo.png', mimeType: 'image/png', size: 3 } }))
    expect(screen.queryByAltText(/preview of/i)).not.toBeInTheDocument()
    expect(screen.getByText('png')).toBeInTheDocument()
  })

  it('scrolls itself into view only when asked (fresh upload)', () => {
    renderManager(makeUpload())
    expect(scrollIntoView).not.toHaveBeenCalled()
    renderManager(makeUpload(), { scrollIntoViewOnMount: true })
    expect(scrollIntoView).toHaveBeenCalledTimes(1)
  })

  it('shows the QR code on demand and scrolls it into view once it has rendered', async () => {
    const user = userEvent.setup()
    renderManager(makeUpload())
    expect(screen.queryByTestId('qr')).not.toBeInTheDocument()

    const toggle = screen.getByRole('button', { name: 'Show QR' })
    await user.click(toggle)
    const qr = screen.getByTestId('qr')
    expect(qr).toHaveAttribute('alt', `${window.location.origin}/${TOKEN}`)
    expect(screen.getByRole('button', { name: 'Hide QR' })).toHaveAttribute('aria-expanded', 'true')

    expect(scrollIntoView).not.toHaveBeenCalled() // waits for the image…
    fireEvent.load(qr)
    expect(scrollIntoView).toHaveBeenCalledWith(expect.objectContaining({ block: 'nearest' })) // …then scrolls

    await user.click(screen.getByRole('button', { name: 'Hide QR' }))
    expect(screen.queryByTestId('qr')).not.toBeInTheDocument()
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
