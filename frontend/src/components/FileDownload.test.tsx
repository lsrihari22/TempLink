import { cleanup, render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { MemoryRouter, Route, Routes } from 'react-router-dom'
import { describe, expect, it, vi } from 'vitest'
import type { FileInfoData, FileInfoItem } from '@templink/shared/types'
import * as api from '../services/api'
import FileDownload from './FileDownload'

vi.mock(import('../services/api'), async (importOriginal) => ({
  ...(await importOriginal()),
  getInfo: vi.fn(),
  unlock: vi.fn(),
}))

const TOKEN = 'a1b2c3d4e5f6a7b8c9d0'

function item(id: string, originalName: string, size: number, downloadCount = 0, max = 2): FileInfoItem {
  return { id, originalName, mimeType: 'application/octet-stream', size, downloadCount, remainingDownloads: max - downloadCount }
}

function info(overrides: Partial<FileInfoData> = {}): FileInfoData {
  const files = overrides.files ?? [{ ...item('f1', 'report.pdf', 2048), mimeType: 'application/pdf' }]
  return {
    token: TOKEN,
    files,
    fileCount: files.length,
    totalSize: files.reduce((n, f) => n + f.size, 0),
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

  it('one file: details, countdown and a single download button', async () => {
    vi.mocked(api.getInfo).mockResolvedValue({ data: info() })
    renderAt(`/${TOKEN}`)

    expect(await screen.findByRole('heading', { name: 'report.pdf' })).toBeInTheDocument()
    expect(screen.getByText('2.0 KB')).toBeInTheDocument() // "Size" tile
    expect(screen.getByText(/^(59m \d\ds|1h 0m)$/)).toBeInTheDocument() // "Expires in" tile
    const button = screen.getByRole('link', { name: 'Download file' })
    expect(button).toHaveAttribute('href', `/api/file/${TOKEN}/download`)
    // Downloads left sits right beside the button (same row).
    expect(within(button.parentElement as HTMLElement).getByText('2 of 2 downloads left')).toBeInTheDocument()
    expect(screen.queryByRole('list', { name: 'Files' })).not.toBeInTheDocument()
  })

  it('several files: "Download all" on top and a download button per file', async () => {
    const files = [item('f1', 'notes.txt', 10), item('f2', 'photo.png', 20, 2), item('f3', 'data.csv', 30, 1)]
    vi.mocked(api.getInfo).mockResolvedValue({ data: info({ files }) })
    renderAt(`/${TOKEN}`)

    expect(await screen.findByRole('heading', { name: '3 files' })).toBeInTheDocument()
    expect(screen.getByText('Someone shared 3 files with you')).toBeInTheDocument()
    expect(screen.getByText('60 B')).toBeInTheDocument() // total size
    expect(screen.getByRole('link', { name: 'Download all (.zip)' })).toHaveAttribute('href', `/api/file/${TOKEN}/download`)
    expect(screen.getByText(/only the files that still have downloads left/)).toBeInTheDocument()

    const rows = within(screen.getByRole('list', { name: 'Files' })).getAllByRole('listitem')
    expect(rows).toHaveLength(3)
    expect(screen.getByRole('link', { name: 'Download notes.txt' })).toHaveAttribute(
      'href',
      `/api/file/${TOKEN}/files/f1/download`,
    )
    expect(within(rows[0]).getByText(/2 of 2 downloads left/)).toBeInTheDocument()
    expect(within(rows[2]).getByText(/1 of 2 downloads left/)).toBeInTheDocument()
    // photo.png is used up: no link, just a label.
    expect(screen.queryByRole('link', { name: 'Download photo.png' })).not.toBeInTheDocument()
    expect(within(rows[1]).getByText('Used up')).toBeInTheDocument()
  })

  it('warns (amber) when only the last download is left', async () => {
    vi.mocked(api.getInfo).mockResolvedValue({ data: info({ files: [item('f1', 'report.pdf', 10, 1)] }) })
    renderAt(`/${TOKEN}`)
    const meter = (await screen.findByText('1 of 2 downloads left')).parentElement as HTMLElement
    expect(meter.className).toMatch(/amber/)
    expect(meter).toHaveAttribute('title', 'This is the last download')
  })

  it('says who shared the files, or "Someone" when the sender stayed anonymous', async () => {
    vi.mocked(api.getInfo).mockResolvedValueOnce({ data: info({ senderName: 'Sri' }) })
    renderAt(`/${TOKEN}`)
    expect(await screen.findByText('Sri shared a file with you')).toBeInTheDocument()
  })

  it('shows the sender’s description: as a quote for one file, under each name for several', async () => {
    const one = { ...item('f1', 'report.pdf', 10), description: 'Signed copy\nPlease print' }
    vi.mocked(api.getInfo).mockResolvedValueOnce({ data: info({ files: [one] }) })
    renderAt(`/${TOKEN}`)
    const quote = await screen.findByText(/Signed copy/)
    expect(quote.tagName).toBe('BLOCKQUOTE')
    expect(quote).toHaveTextContent('Signed copy Please print')
    cleanup()

    const many = [{ ...item('f1', 'a.txt', 1), description: 'Agenda' }, item('f2', 'b.txt', 1)]
    vi.mocked(api.getInfo).mockResolvedValueOnce({ data: info({ files: many }) })
    renderAt(`/${TOKEN}`)
    const rows = within(await screen.findByRole('list', { name: 'Files' })).getAllByRole('listitem')
    expect(within(rows[0]).getByText('Agenda')).toBeInTheDocument()
    expect(rows[1]).not.toHaveTextContent('Agenda')
  })

  it('burn after reading: warns first; several files offer only "Download all"', async () => {
    const files = [item('f1', 'a.txt', 1, 0, 1), item('f2', 'b.txt', 1, 0, 1)]
    vi.mocked(api.getInfo).mockResolvedValueOnce({ data: info({ files, maxDownloads: 1, burnAfterReading: true }) })
    renderAt(`/${TOKEN}`)

    expect(await screen.findByText(/This can be downloaded only once, all files together/)).toBeInTheDocument()
    expect(screen.getByRole('link', { name: 'Download all (.zip)' })).toBeInTheDocument()
    expect(screen.queryByRole('link', { name: 'Download a.txt' })).not.toBeInTheDocument()
    expect(screen.queryByText(/downloads left/)).not.toBeInTheDocument()
  })

  it('burn after reading: after your own download the page says the link burned', async () => {
    const user = userEvent.setup()
    vi.mocked(api.getInfo)
      .mockResolvedValueOnce({ data: info({ maxDownloads: 1, burnAfterReading: true }) })
      .mockResolvedValueOnce({ error: { code: 'BURNED', message: 'burned' } })
    renderAt(`/${TOKEN}`)

    expect(await screen.findByText(/Burn after reading\./)).toBeInTheDocument()
    expect(screen.queryByText(/downloads left/)).not.toBeInTheDocument() // the warning replaces the meter
    vi.useFakeTimers({ shouldAdvanceTime: true })
    await user.click(screen.getByRole('link', { name: 'Download file' }))
    await vi.advanceTimersByTimeAsync(1600)
    vi.useRealTimers()
    expect(await screen.findByRole('heading', { name: 'Downloaded – the link has burned' })).toBeInTheDocument()
  })

  it('burn after reading: someone who arrives too late is told why', async () => {
    vi.mocked(api.getInfo).mockResolvedValueOnce({ error: { code: 'BURNED', message: 'burned' } })
    renderAt(`/${TOKEN}`)
    expect(await screen.findByRole('heading', { name: 'This link has burned' })).toBeInTheDocument()
    expect(screen.getByText(/Someone already downloaded it/)).toBeInTheDocument()
  })

  it('a locked burn link warns before the password is entered', async () => {
    const locked = info({ passwordProtected: true, files: [], fileCount: 1, totalSize: null, burnAfterReading: true })
    vi.mocked(api.getInfo).mockResolvedValueOnce({ data: locked })
    renderAt(`/${TOKEN}`)
    expect(await screen.findByRole('heading', { name: 'Password required' })).toBeInTheDocument()
    expect(screen.getByText(/This can be downloaded only once\./)).toBeInTheDocument()
  })

  it('shows preview pictures: large for one file, in each row for several', async () => {
    const one = { ...item('f1', 'photo.jpg', 10), mimeType: 'image/jpeg', hasPreview: true }
    vi.mocked(api.getInfo).mockResolvedValueOnce({ data: info({ files: [one] }) })
    renderAt(`/${TOKEN}`)
    const big = await screen.findByAltText('Preview of photo.jpg')
    expect(big).toHaveAttribute('src', `/api/file/${TOKEN}/thumbnails/f1`)
    cleanup()

    const many = [{ ...item('f1', 'a.jpg', 1), hasPreview: true }, item('f2', 'b.txt', 1)]
    vi.mocked(api.getInfo).mockResolvedValueOnce({ data: info({ files: many }) })
    renderAt(`/${TOKEN}`)
    const rows = within(await screen.findByRole('list', { name: 'Files' })).getAllByRole('listitem')
    expect(within(rows[0]).getByAltText('Preview of a.jpg')).toHaveAttribute('src', `/api/file/${TOKEN}/thumbnails/f1`)
    expect(within(rows[1]).queryByRole('img')).not.toBeInTheDocument()
  })

  it('anonymous shares say "Someone"', async () => {
    vi.mocked(api.getInfo).mockResolvedValueOnce({ data: info() })
    renderAt(`/${TOKEN}`)
    expect(await screen.findByText('Someone shared a file with you')).toBeInTheDocument()
  })

  it('shows the sender on a locked share, so you know whom to ask for the password', async () => {
    const locked = info({ passwordProtected: true, files: [], fileCount: 2, totalSize: null, senderName: 'Sri' })
    vi.mocked(api.getInfo).mockResolvedValueOnce({ data: locked })
    renderAt(`/${TOKEN}`)
    expect(await screen.findByText(/Sri sent you\s*2 protected files/)).toBeInTheDocument()
    expect(screen.getByText(/Enter the password Sri gave you/)).toBeInTheDocument()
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
    vi.mocked(api.getInfo).mockRejectedValueOnce(new Error('offline')).mockResolvedValueOnce({ data: info() })
    renderAt(`/${TOKEN}`)
    await user.click(await screen.findByRole('button', { name: 'Retry' }))
    expect(await screen.findByRole('heading', { name: 'report.pdf' })).toBeInTheDocument()
  })

  it('asks for the password, handles a wrong one, then unlocks every file with a ticket', async () => {
    const user = userEvent.setup()
    const files = [{ ...item('f1', 'notes.txt', 10), hasPreview: true }, item('f2', 'data.csv', 30)]
    const locked = info({ passwordProtected: true, files: [], fileCount: 2, totalSize: null })
    vi.mocked(api.getInfo).mockResolvedValue({ data: locked })
    vi.mocked(api.unlock)
      .mockResolvedValueOnce({ error: { code: 'INVALID_PASSWORD', message: 'Incorrect password' } })
      .mockResolvedValueOnce({
        data: {
          ticket: 'TICKET.SIG',
          ticketExpiresAt: new Date(Date.now() + 300_000).toISOString(),
          share: info({ passwordProtected: true, files }),
        },
      })
    renderAt(`/${TOKEN}`)

    expect(await screen.findByRole('heading', { name: 'Password required' })).toBeInTheDocument()
    expect(screen.getByText('Protected · 2 files')).toBeInTheDocument()
    expect(screen.queryByText('notes.txt')).not.toBeInTheDocument() // names hidden while locked

    await user.type(screen.getByLabelText('Password'), 'wrong-pass')
    await user.click(screen.getByRole('button', { name: 'Unlock' }))
    expect(await screen.findByRole('alert')).toHaveTextContent('Incorrect password. Please try again.')

    await user.clear(screen.getByLabelText('Password'))
    await user.type(screen.getByLabelText('Password'), 'secret123')
    await user.click(screen.getByRole('button', { name: 'Unlock' }))

    expect(await screen.findByRole('heading', { name: '2 files' })).toBeInTheDocument()
    expect(screen.getByRole('link', { name: 'Download all (.zip)' })).toHaveAttribute(
      'href',
      `/api/file/${TOKEN}/download?ticket=TICKET.SIG`,
    )
    expect(screen.getByRole('link', { name: 'Download data.csv' })).toHaveAttribute(
      'href',
      `/api/file/${TOKEN}/files/f2/download?ticket=TICKET.SIG`,
    )
    expect(screen.getByAltText('Preview of notes.txt')).toHaveAttribute(
      'src',
      `/api/file/${TOKEN}/thumbnails/f1?ticket=TICKET.SIG`, // previews of a protected share need the ticket too
    )
    // Ticket lasts 5 minutes: "5m 00s" if rendered within the same second, else "4m 59s".
    expect(screen.getByText(/Unlocked for (5m 00s|4m \d\ds)/)).toBeInTheDocument()
    expect(api.unlock).toHaveBeenLastCalledWith(TOKEN, 'secret123')

    // After a download, the page refreshes /info WITH the ticket (so the details stay visible).
    vi.useFakeTimers({ shouldAdvanceTime: true })
    await user.click(screen.getByRole('link', { name: 'Download data.csv' }))
    await vi.advanceTimersByTimeAsync(1600)
    expect(api.getInfo).toHaveBeenLastCalledWith(TOKEN, 'TICKET.SIG')
    vi.useRealTimers()
  })

  it.each([
    ['NOT_FOUND', 'Link not found'],
    ['EXPIRED', 'This link has expired'],
    ['DELETED', 'This link was deleted'],
    ['LIMIT_REACHED', 'No downloads left'],
    ['INTERNAL', 'Unable to load file'],
  ] as const)('the headline says what happened: %s', async (code, title) => {
    vi.mocked(api.getInfo).mockResolvedValue({ error: { code, message: 'x' } })
    renderAt(`/${TOKEN}`)
    expect(await screen.findByRole('heading', { name: title })).toBeInTheDocument()
  })
})
