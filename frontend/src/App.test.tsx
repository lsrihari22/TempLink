// The home page as a whole: upload → share panel → "My links" → live download alerts.
import { act, render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { MemoryRouter } from 'react-router-dom'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { PublicConfig, ShareStatusItem, UploadData } from '@templink/shared/types'
import * as api from './services/api'
import App from './App'
import ToastProvider from './components/Toasts'
import { STATUS_POLL_MS } from './hooks/useShareStatuses'

vi.mock(import('./services/api'), async (importOriginal) => ({
  ...(await importOriginal()),
  getConfig: vi.fn(),
  uploadFormData: vi.fn(),
  getStatuses: vi.fn(),
}))

const CONFIG: PublicConfig = {
  maxFileSizeBytes: 1024 * 1024,
  maxFiles: 10,
  maxTotalSizeBytes: 10 * 1024 * 1024,
  defaultExpiryHours: 24,
  maxExpiryHours: 168,
  defaultMaxDownloads: 3,
  maxDownloadsCap: 10,
  passwordMinLength: 6,
  passwordMaxLength: 128,
}

function uploaded(token: string, name: string): UploadData {
  return {
    token,
    links: { relative: { info: '', download: '' } },
    files: [{ id: `${token}-f`, originalName: name, mimeType: 'text/plain', size: 5 }],
    totalSize: 5,
    expiresAt: new Date(Date.now() + 24 * 3_600_000).toISOString(),
    maxDownloads: 3,
    passwordProtected: false,
    deleteKey: 'k',
  }
}

const statusOf = (u: UploadData, count: number): ShareStatusItem => ({
  token: u.token,
  status: 'active',
  expiresAt: u.expiresAt,
  maxDownloads: 3,
  downloads: { [u.files[0].id]: count },
})

afterEach(() => {
  localStorage.clear()
  vi.useRealTimers()
})

describe('home page', () => {
  it('moves earlier uploads to "My links" and announces downloads live', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true })
    const user = userEvent.setup({ advanceTimers: vi.advanceTimersByTime })
    const first = uploaded('aaaaaaaaaaaaaaaaaaaa', 'first.txt')
    const second = uploaded('bbbbbbbbbbbbbbbbbbbb', 'second.txt')
    vi.mocked(api.getConfig).mockResolvedValue({ data: CONFIG })
    vi.mocked(api.uploadFormData).mockResolvedValueOnce({ data: first }).mockResolvedValueOnce({ data: second })
    let downloadsOfFirst = 0
    vi.mocked(api.getStatuses).mockImplementation(async (tokens) => ({
      data: { shares: tokens.map((t) => (t === first.token ? statusOf(first, downloadsOfFirst) : statusOf(second, 0))) },
    }))

    const { container } = render(
      <MemoryRouter>
        <ToastProvider>
          <App />
        </ToastProvider>
      </MemoryRouter>,
    )
    await screen.findByText(/Up to 10 files in one link/)
    const input = container.querySelector('input[type="file"]') as HTMLInputElement
    const uploadFile = async (name: string) => {
      await user.upload(input, new File(['hello'], name, { type: 'text/plain' }))
      await user.click(screen.getByRole('button', { name: 'Upload file' }))
    }

    // 1st upload: it's in the big share panel; nothing in "My links" yet.
    await uploadFile('first.txt')
    const panel = await screen.findByRole('region', { name: 'Share your file' })
    expect(within(panel).getByRole('heading', { name: 'first.txt' })).toBeInTheDocument()
    expect(screen.queryByRole('heading', { name: 'My links' })).not.toBeInTheDocument()

    // 2nd upload: it takes the panel; the first one moves to "My links".
    await uploadFile('second.txt')
    await waitFor(() =>
      expect(within(screen.getByRole('region', { name: 'Share your file' })).getByRole('heading', { name: 'second.txt' })).toBeInTheDocument(),
    )
    const myLinks = screen.getByRole('list', { name: 'My links' })
    expect(within(myLinks).getByText('first.txt')).toBeInTheDocument()
    expect(JSON.parse(localStorage.getItem('templink:uploads')!)).toHaveLength(2) // survives a refresh

    // Someone downloads first.txt: the next poll notices and a pop-up says so.
    await waitFor(() => expect(api.getStatuses).toHaveBeenCalledWith([second.token, first.token]))
    downloadsOfFirst = 1
    await act(() => vi.advanceTimersByTimeAsync(STATUS_POLL_MS))
    expect(await screen.findByText('first.txt was just downloaded')).toBeInTheDocument()
    expect(screen.getByText('1 of 3 downloads used')).toBeInTheDocument()
    expect(within(myLinks).getByText('· 1 of 3 downloads')).toBeInTheDocument()
  })

  it('shows "How it works" for first-time visitors', async () => {
    vi.mocked(api.getConfig).mockResolvedValue({ data: CONFIG })
    render(
      <MemoryRouter>
        <App />
      </MemoryRouter>,
    )
    expect(screen.getByRole('heading', { name: 'How it works' })).toBeInTheDocument()
    expect(screen.getByText('No account needed')).toBeInTheDocument()
  })

  it('explains the site at the top of the home page only', () => {
    vi.mocked(api.getConfig).mockResolvedValue({ data: CONFIG })
    const at = (path: string) =>
      render(
        <MemoryRouter initialEntries={[path]}>
          <App />
        </MemoryRouter>,
      )
    const home = at('/')
    const title = screen.getByRole('heading', { level: 1 })
    expect(title).toHaveTextContent('Send files with a link that disappears')
    const upload = screen.getByRole('heading', { level: 2, name: 'Share files' })
    expect(title.compareDocumentPosition(upload) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
    home.unmount()

    at('/terms')
    expect(screen.queryByText(/Send files with a link/)).not.toBeInTheDocument()
  })
})
