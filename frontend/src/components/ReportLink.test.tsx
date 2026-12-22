import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { MemoryRouter, Route, Routes } from 'react-router-dom'
import { describe, expect, it, vi } from 'vitest'
import type { FileInfoData } from '@templink/shared/types'
import * as api from '../services/api'
import ReportLink from './ReportLink'
import FileDownload from './FileDownload'

vi.mock(import('../services/api'), async (importOriginal) => ({
  ...(await importOriginal()),
  getInfo: vi.fn(),
  reportShare: vi.fn(),
}))

const TOKEN = 'a1b2c3d4e5f6a7b8c9d0'

function info(overrides: Partial<FileInfoData> = {}): FileInfoData {
  return {
    token: TOKEN,
    files: [{ id: 'f1', originalName: 'report.pdf', mimeType: 'application/pdf', size: 2048, downloadCount: 0, remainingDownloads: 2 }],
    fileCount: 1,
    totalSize: 2048,
    createdAt: new Date().toISOString(),
    expiresAt: new Date(Date.now() + 3_600_000).toISOString(),
    maxDownloads: 2,
    passwordProtected: false,
    senderName: null,
    burnAfterReading: false,
    status: 'active',
    ...overrides,
  }
}

function renderPage() {
  render(
    <MemoryRouter initialEntries={[`/${TOKEN}`]}>
      <Routes>
        <Route path="/:token" element={<FileDownload />} />
      </Routes>
    </MemoryRouter>,
  )
}

describe('ReportLink', () => {
  it('opens a form, needs a reason, and sends reason + details', async () => {
    const user = userEvent.setup()
    vi.mocked(api.reportShare).mockResolvedValue({ data: { token: TOKEN, reported: true } })
    render(<ReportLink token={TOKEN} />)

    await user.click(screen.getByRole('button', { name: 'Report this link' }))
    const send = screen.getByRole('button', { name: 'Send report' })
    expect(send).toBeDisabled()

    await user.click(screen.getByRole('radio', { name: 'Malware, phishing or a scam' }))
    await user.type(screen.getByRole('textbox', { name: 'Details (optional)' }), '  fake bank login  ')
    expect(send).toBeEnabled()
    await user.click(send)

    expect(api.reportShare).toHaveBeenCalledWith(TOKEN, 'malware', 'fake bank login')
    expect(await screen.findByRole('status')).toHaveTextContent('Thanks for reporting. This link will be reviewed.')
    expect(screen.queryByRole('form', { name: 'Report this link' })).not.toBeInTheDocument()
  })

  it('shows the error and keeps the form when sending fails', async () => {
    const user = userEvent.setup()
    vi.mocked(api.reportShare).mockResolvedValue({ error: { code: 'RATE_LIMITED', message: 'Too many reports' } })
    render(<ReportLink token={TOKEN} />)

    await user.click(screen.getByRole('button', { name: 'Report this link' }))
    await user.click(screen.getByRole('radio', { name: 'Something else' }))
    await user.click(screen.getByRole('button', { name: 'Send report' }))

    expect(await screen.findByRole('alert')).toHaveTextContent('Too many requests')
    expect(screen.getByRole('form', { name: 'Report this link' })).toBeInTheDocument()
  })

  it('cancel closes the form again', async () => {
    const user = userEvent.setup()
    render(<ReportLink token={TOKEN} />)
    await user.click(screen.getByRole('button', { name: 'Report this link' }))
    await user.click(screen.getByRole('button', { name: 'Cancel' }))
    expect(screen.getByRole('button', { name: 'Report this link' })).toBeInTheDocument()
    expect(api.reportShare).not.toHaveBeenCalled()
  })

  it('is offered on the download page', async () => {
    vi.mocked(api.getInfo).mockResolvedValue({ data: info() })
    renderPage()
    expect(await screen.findByRole('heading', { name: 'report.pdf' })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Report this link' })).toBeInTheDocument()
  })

  it('is offered while a link is still locked by a password', async () => {
    vi.mocked(api.getInfo).mockResolvedValue({ data: info({ passwordProtected: true, files: [], totalSize: null }) })
    renderPage()
    expect(await screen.findByRole('heading', { name: 'Password required' })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Report this link' })).toBeInTheDocument()
  })

  it('a removed link says so on the download page', async () => {
    vi.mocked(api.getInfo).mockResolvedValue({ error: { code: 'REMOVED', message: 'removed' } })
    renderPage()
    expect(await screen.findByRole('heading', { name: 'This link was removed' })).toBeInTheDocument()
    expect(screen.getByText('This link was removed because it was reported for breaking the rules.')).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Report this link' })).not.toBeInTheDocument()
  })
})
