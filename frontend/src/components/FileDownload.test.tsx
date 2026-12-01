import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { MemoryRouter, Route, Routes } from 'react-router-dom'
import { describe, expect, it, vi } from 'vitest'
import type { FileInfoData } from '@templink/shared/types'
import * as api from '../services/api'
import FileDownload from './FileDownload'

vi.mock(import('../services/api'), async (importOriginal) => ({
  ...(await importOriginal()),
  getInfo: vi.fn(),
  unlock: vi.fn(),
}))

const TOKEN = 'a1b2c3d4e5f6a7b8c9d0'

function info(overrides: Partial<FileInfoData> = {}): FileInfoData {
  return {
    token: TOKEN,
    originalName: 'report.pdf',
    mimeType: 'application/pdf',
    size: 2048,
    createdAt: new Date().toISOString(),
    expiresAt: new Date(Date.now() + 3_600_000).toISOString(),
    downloadCount: 0,
    maxDownloads: 2,
    remainingDownloads: 2,
    passwordProtected: false,
    status: 'active',
    ...overrides,
  }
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

describe('FileDownload', () => {
  it('rejects a malformed link without calling the API', () => {
    renderAt('/not-a-token')
    expect(screen.getByRole('heading', { name: 'Invalid link' })).toBeInTheDocument()
    expect(api.getInfo).not.toHaveBeenCalled()
  })

  it('shows file details, countdown and a download link', async () => {
    vi.mocked(api.getInfo).mockResolvedValue({ data: info() })
    renderAt(`/${TOKEN}`)

    expect(await screen.findByRole('heading', { name: 'report.pdf' })).toBeInTheDocument()
    expect(screen.getByText('2.0 KB')).toBeInTheDocument() // "Size" tile
    expect(screen.getByText(/^(59m \d\ds|1h 0m)$/)).toBeInTheDocument() // "Expires in" tile
    expect(screen.getByText('2 of 2')).toBeInTheDocument() // "Downloads left" tile
    expect(screen.getByRole('link', { name: 'Download file' })).toHaveAttribute(
      'href',
      `/api/file/${TOKEN}/download`,
    )
  })

  it('explains expired links', async () => {
    vi.mocked(api.getInfo).mockResolvedValue({ error: { code: 'EXPIRED', message: 'File has expired' } })
    renderAt(`/${TOKEN}`)
    expect(await screen.findByText('Unable to load file')).toBeInTheDocument()
    expect(screen.getByText('This file has expired.')).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Retry' })).not.toBeInTheDocument() // retrying can't help
  })

  it('offers a retry when the server could not be reached', async () => {
    const user = userEvent.setup()
    vi.mocked(api.getInfo)
      .mockRejectedValueOnce(new Error('offline'))
      .mockResolvedValueOnce({ data: info() })
    renderAt(`/${TOKEN}`)
    await user.click(await screen.findByRole('button', { name: 'Retry' }))
    expect(await screen.findByRole('heading', { name: 'report.pdf' })).toBeInTheDocument()
  })

  it('asks for the password, handles a wrong one, then unlocks with a ticket', async () => {
    const user = userEvent.setup()
    const locked = info({ passwordProtected: true, originalName: null, size: null, mimeType: null })
    vi.mocked(api.getInfo).mockResolvedValue({ data: locked })
    vi.mocked(api.unlock)
      .mockResolvedValueOnce({ error: { code: 'INVALID_PASSWORD', message: 'Incorrect password' } })
      .mockResolvedValueOnce({
        data: {
          ticket: 'TICKET.SIG',
          ticketExpiresAt: new Date(Date.now() + 300_000).toISOString(),
          file: info({ passwordProtected: true }),
        },
      })
    renderAt(`/${TOKEN}`)

    expect(await screen.findByRole('heading', { name: 'Password required' })).toBeInTheDocument()
    expect(screen.queryByText('report.pdf')).not.toBeInTheDocument() // name hidden while locked

    await user.type(screen.getByLabelText('Password'), 'wrong-pass')
    await user.click(screen.getByRole('button', { name: 'Unlock' }))
    expect(await screen.findByRole('alert')).toHaveTextContent('Incorrect password. Please try again.')

    await user.clear(screen.getByLabelText('Password'))
    await user.type(screen.getByLabelText('Password'), 'secret123')
    await user.click(screen.getByRole('button', { name: 'Unlock' }))

    expect(await screen.findByRole('heading', { name: 'report.pdf' })).toBeInTheDocument()
    expect(screen.getByRole('link', { name: 'Download file' })).toHaveAttribute(
      'href',
      `/api/file/${TOKEN}/download?ticket=TICKET.SIG`,
    )
    expect(screen.getByText(/Unlocked for 4m/)).toBeInTheDocument()
    expect(api.unlock).toHaveBeenLastCalledWith(TOKEN, 'secret123')
  })
})
