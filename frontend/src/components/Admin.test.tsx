import { render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { MemoryRouter } from 'react-router-dom'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { ReportedShare } from '@templink/shared/types'
import * as api from '../services/api'
import Admin from './Admin'

vi.mock(import('../services/api'), async (importOriginal) => ({
  ...(await importOriginal()),
  getReports: vi.fn(),
  removeReportedShare: vi.fn(),
  dismissReportedShare: vi.fn(),
}))

const KEY = 'k'.repeat(40)

function reported(token: string, overrides: Partial<ReportedShare> = {}): ReportedShare {
  return {
    token,
    status: 'active',
    createdAt: new Date().toISOString(),
    expiresAt: new Date(Date.now() + 3_600_000).toISOString(),
    fileCount: 1,
    totalSize: 2048,
    passwordProtected: false,
    encrypted: false,
    burnAfterReading: false,
    files: [{ name: 'invoice.exe', mimeType: 'application/x-msdownload', size: 2048 }],
    reports: [{ id: 'r1', reason: 'malware', details: 'pretends to be a PDF', createdAt: new Date().toISOString() }],
    ...overrides,
  }
}

function renderAdmin() {
  render(
    <MemoryRouter>
      <Admin />
    </MemoryRouter>,
  )
}

async function signIn() {
  const user = userEvent.setup()
  await user.type(screen.getByLabelText('Admin key'), KEY)
  await user.click(screen.getByRole('button', { name: 'Sign in' }))
  return user
}

afterEach(() => sessionStorage.clear())

describe('Admin', () => {
  it('asks for the key, then lists reported links with their reports', async () => {
    vi.mocked(api.getReports).mockResolvedValue({ data: { shares: [reported('a'.repeat(20))] } })
    renderAdmin()
    await signIn()

    expect(api.getReports).toHaveBeenCalledWith(KEY)
    const row = await screen.findByRole('listitem', { name: `Link ${'a'.repeat(20)}` })
    expect(within(row).getByText('invoice.exe')).toBeInTheDocument()
    expect(within(row).getByText('1 report')).toBeInTheDocument()
    expect(within(row).getByText('Malware, phishing or a scam')).toBeInTheDocument()
    expect(within(row).getByText('pretends to be a PDF')).toBeInTheDocument()
    expect(within(row).getByRole('link', { name: 'Open link' })).toHaveAttribute('href', `/${'a'.repeat(20)}`)
    expect(sessionStorage.getItem('templink:admin-key')).toBe(KEY)
  })

  it('a wrong key shows an error and stays on the sign-in form', async () => {
    vi.mocked(api.getReports).mockResolvedValue({ error: { code: 'UNAUTHORIZED', message: 'Wrong admin key' } })
    renderAdmin()
    await signIn()
    expect(await screen.findByRole('alert')).toHaveTextContent('Wrong admin key.')
    expect(screen.getByLabelText('Admin key')).toBeInTheDocument()
    expect(sessionStorage.getItem('templink:admin-key')).toBeNull()
  })

  it('says when the admin page is turned off on the server', async () => {
    vi.mocked(api.getReports).mockResolvedValue({ error: { code: 'NOT_FOUND', message: 'Route not found' } })
    renderAdmin()
    await signIn()
    expect(await screen.findByRole('heading', { name: 'The admin page is turned off' })).toBeInTheDocument()
  })

  it('remove asks for confirmation, then removes the link from the list', async () => {
    const token = 'b'.repeat(20)
    vi.mocked(api.getReports).mockResolvedValue({ data: { shares: [reported(token)] } })
    vi.mocked(api.removeReportedShare).mockResolvedValue({ data: { token, removed: true, resolvedReports: 1 } })
    renderAdmin()
    const user = await signIn()

    await user.click(await screen.findByRole('button', { name: 'Remove link' }))
    expect(api.removeReportedShare).not.toHaveBeenCalled()
    await user.click(screen.getByRole('button', { name: 'Yes, remove' }))

    expect(api.removeReportedShare).toHaveBeenCalledWith(KEY, token)
    expect(await screen.findByRole('status')).toHaveTextContent(`Link ${token} was removed and its files deleted.`)
    expect(screen.getByText('No open reports.')).toBeInTheDocument()
  })

  it('dismiss clears the reports of a link', async () => {
    const token = 'c'.repeat(20)
    vi.mocked(api.getReports).mockResolvedValue({ data: { shares: [reported(token)] } })
    vi.mocked(api.dismissReportedShare).mockResolvedValue({ data: { token, dismissed: true, resolvedReports: 1 } })
    renderAdmin()
    const user = await signIn()

    await user.click(await screen.findByRole('button', { name: 'Dismiss reports' }))
    expect(api.dismissReportedShare).toHaveBeenCalledWith(KEY, token)
    expect(await screen.findByText('No open reports.')).toBeInTheDocument()
  })

  it('encrypted links show no names and no "Open link"; the key is remembered for the tab', async () => {
    sessionStorage.setItem('templink:admin-key', KEY)
    vi.mocked(api.getReports).mockResolvedValue({
      data: { shares: [reported('d'.repeat(20), { encrypted: true, files: [], fileCount: 2 })] },
    })
    renderAdmin()

    expect(await screen.findByText('2 encrypted files (names hidden)')).toBeInTheDocument()
    expect(screen.queryByRole('link', { name: 'Open link' })).not.toBeInTheDocument()
    expect(api.getReports).toHaveBeenCalledWith(KEY)
  })

  it('sign out forgets the key', async () => {
    vi.mocked(api.getReports).mockResolvedValue({ data: { shares: [] } })
    renderAdmin()
    const user = await signIn()
    await user.click(await screen.findByRole('button', { name: 'Sign out' }))
    expect(screen.getByLabelText('Admin key')).toBeInTheDocument()
    expect(sessionStorage.getItem('templink:admin-key')).toBeNull()
  })

  it('a report whose link has already ended can be dismissed, but there is nothing left to remove or open', async () => {
    const token = 'c'.repeat(20)
    const gone = reported(token, { status: 'missing', createdAt: null, expiresAt: null, fileCount: 0, totalSize: 0, files: [] })
    vi.mocked(api.getReports).mockResolvedValue({ data: { shares: [gone] } })
    vi.mocked(api.dismissReportedShare).mockResolvedValue({ data: { token, dismissed: true, resolvedReports: 1 } })
    renderAdmin()
    const user = await signIn()

    const row = await screen.findByRole('listitem', { name: `Link ${token}` })
    expect(within(row).getByText(/The link has already ended/)).toBeInTheDocument()
    expect(within(row).getByText('pretends to be a PDF')).toBeInTheDocument()
    expect(within(row).queryByRole('button', { name: 'Remove link' })).not.toBeInTheDocument()
    expect(within(row).queryByRole('link', { name: 'Open link' })).not.toBeInTheDocument()
    await user.click(within(row).getByRole('button', { name: 'Dismiss reports' }))
    expect(api.dismissReportedShare).toHaveBeenCalledWith(KEY, token)
    expect(await screen.findByText('No open reports.')).toBeInTheDocument()
  })

  it('says so when files could not be deleted, keeps the link listed and lets the admin try again', async () => {
    const token = 'e'.repeat(20)
    vi.mocked(api.getReports).mockResolvedValue({ data: { shares: [reported(token)] } })
    vi.mocked(api.removeReportedShare)
      .mockResolvedValueOnce({ data: { token, removed: true, resolvedReports: 0, failedFiles: 1 } })
      .mockResolvedValueOnce({ data: { token, removed: true, resolvedReports: 1, failedFiles: 0 } })
    renderAdmin()
    const user = await signIn()

    await user.click(await screen.findByRole('button', { name: 'Remove link' }))
    await user.click(screen.getByRole('button', { name: 'Yes, remove' }))
    expect(await screen.findByRole('alert')).toHaveTextContent('no longer works, but 1 file could not be deleted from the server')
    expect(screen.queryByRole('status')).not.toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Dismiss reports' })).not.toBeInTheDocument()

    await user.click(await screen.findByRole('button', { name: 'Delete files again' }))
    await user.click(screen.getByRole('button', { name: 'Yes, delete' }))
    expect(await screen.findByRole('status')).toHaveTextContent(`Link ${token} was removed and its files deleted.`)
    expect(screen.queryByRole('alert')).not.toBeInTheDocument()
    expect(screen.getByText('No open reports.')).toBeInTheDocument()
  })

  it('a failed action is shown as an error, not as a success message', async () => {
    const token = 'f'.repeat(20)
    vi.mocked(api.getReports).mockResolvedValue({ data: { shares: [reported(token)] } })
    vi.mocked(api.dismissReportedShare).mockRejectedValueOnce(new Error('offline'))
    renderAdmin()
    const user = await signIn()
    await user.click(await screen.findByRole('button', { name: 'Dismiss reports' }))
    expect(await screen.findByRole('alert')).toHaveTextContent('Network error. Check your connection and retry.')
    expect(screen.queryByRole('status')).not.toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Dismiss reports' })).toBeEnabled()
    await user.click(screen.getByRole('button', { name: 'Refresh' }))
    expect(screen.queryByRole('alert')).not.toBeInTheDocument()
  })

  it('handles a proxy error page, and a link that was removed in another tab', async () => {
    const token = 'a'.repeat(20)
    vi.mocked(api.getReports).mockResolvedValue({ data: { shares: [reported(token)] } })
    vi.mocked(api.dismissReportedShare)
      .mockResolvedValueOnce('<html>502 Bad Gateway</html>' as never)
      .mockResolvedValueOnce({ error: { code: 'REMOVED', message: 'removed' } })
    renderAdmin()
    const user = await signIn()
    await user.click(await screen.findByRole('button', { name: 'Dismiss reports' }))
    expect(await screen.findByRole('alert')).toHaveTextContent('Network error')
    await user.click(screen.getByRole('button', { name: 'Dismiss reports' }))
    expect(await screen.findByRole('button', { name: 'Delete files again' })).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Dismiss reports' })).not.toBeInTheDocument()
  })
})
