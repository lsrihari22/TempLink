import { render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { MemoryRouter } from 'react-router-dom'
import { describe, expect, it, vi } from 'vitest'
import type { ShareStatusItem, UploadData } from '@templink/shared/types'
import * as api from '../services/api'
import MyLinks from './MyLinks'

vi.mock(import('../services/api'), async (importOriginal) => ({
  ...(await importOriginal()),
  deleteFile: vi.fn(),
}))

const HOUR = 3_600_000

function entry(token: string, names: string[], expiresInHours = 2): UploadData {
  return {
    token,
    links: { relative: { info: '', download: '' } },
    files: names.map((n, i) => ({ id: `${token}-${i}`, originalName: n, mimeType: 'text/plain', size: 1 })),
    totalSize: names.length,
    expiresAt: new Date(Date.now() + expiresInHours * HOUR + 60_000).toISOString(),
    maxDownloads: 3,
    passwordProtected: false,
    deleteKey: `key-${token}`,
  }
}

function status(e: UploadData, s: ShareStatusItem['status'], downloads: number[]): ShareStatusItem {
  return {
    token: e.token,
    status: s,
    expiresAt: e.expiresAt,
    maxDownloads: 3,
    downloads: Object.fromEntries(e.files.map((f, i) => [f.id, downloads[i] ?? 0])),
  }
}

const A = entry('aaaaaaaaaaaaaaaaaaaa', ['report.pdf'])
const B = entry('bbbbbbbbbbbbbbbbbbbb', ['a.txt', 'b.txt', 'c.txt'])
const C = entry('cccccccccccccccccccc', ['old.zip'], -1)

function renderLinks(entries: UploadData[], statuses: Record<string, ShareStatusItem>) {
  const props = { onRemove: vi.fn(), onClearEnded: vi.fn(), onDeleted: vi.fn() }
  render(
    <MemoryRouter>
      <MyLinks entries={entries} statuses={statuses} {...props} />
    </MemoryRouter>,
  )
  const row = (name: string) => screen.getByText(name).closest('li') as HTMLElement
  return { ...props, row }
}

describe('MyLinks', () => {
  it('renders nothing when there are no earlier links', () => {
    const { container } = render(
      <MemoryRouter>
        <MyLinks entries={[]} statuses={{}} onRemove={vi.fn()} onClearEnded={vi.fn()} onDeleted={vi.fn()} />
      </MemoryRouter>,
    )
    expect(container).toBeEmptyDOMElement()
  })

  it('shows each link with its live status and downloads', () => {
    const { row } = renderLinks([A, B, C], {
      [A.token]: status(A, 'active', [1]),
      [B.token]: status(B, 'exhausted', [3, 3, 3]),
    })
    expect(within(row('report.pdf')).getByText(/Active · 2h [01]m left/)).toBeInTheDocument()
    expect(within(row('report.pdf')).getByText('· 1 of 3 downloads')).toBeInTheDocument()
    expect(within(row('3 files')).getByText('Used up')).toBeInTheDocument()
    expect(within(row('3 files')).getByText('· 9 downloads · 3 files')).toBeInTheDocument()
    expect(within(row('old.zip')).getByText('Expired')).toBeInTheDocument() // no server answer yet, expiry date says so
  })

  it('active links can be copied, opened and deleted; ended links can be removed', () => {
    const { row } = renderLinks([A, C], { [A.token]: status(A, 'active', [0]) })
    const active = row('report.pdf')
    expect(within(active).getByRole('button', { name: 'Copy link to report.pdf' })).toBeInTheDocument()
    expect(within(active).getByRole('link', { name: 'Open report.pdf' })).toHaveAttribute('href', `/${A.token}`)
    expect(within(active).getByRole('button', { name: 'Delete report.pdf' })).toBeInTheDocument()
    expect(within(row('old.zip')).getByRole('button', { name: 'Remove old.zip from the list' })).toBeInTheDocument()
    expect(within(row('old.zip')).queryByRole('button', { name: /copy/i })).not.toBeInTheDocument()
  })

  it('removes one ended link, or all ended links at once', async () => {
    const user = userEvent.setup()
    const { row, onRemove, onClearEnded } = renderLinks([A, B, C], {
      [A.token]: status(A, 'active', [0]),
      [B.token]: status(B, 'deleted', [0, 0, 0]),
    })
    await user.click(within(row('old.zip')).getByRole('button', { name: /Remove/ }))
    expect(onRemove).toHaveBeenCalledWith(C.token)
    await user.click(screen.getByRole('button', { name: 'Clear ended' }))
    expect(onClearEnded).toHaveBeenCalledWith([B.token, C.token]) // the active one stays
  })

  it('deletes a link after confirmation', async () => {
    const user = userEvent.setup()
    vi.mocked(api.deleteFile).mockResolvedValue({ data: { token: B.token, deleted: true } })
    const { row, onDeleted } = renderLinks([B], { [B.token]: status(B, 'active', [0, 0, 0]) })
    await user.click(within(row('3 files')).getByRole('button', { name: 'Delete 3 files' }))
    expect(api.deleteFile).not.toHaveBeenCalled()
    await user.click(within(row('3 files')).getByRole('button', { name: 'Delete' }))
    expect(api.deleteFile).toHaveBeenCalledWith(B.token, `key-${B.token}`)
    expect(onDeleted).toHaveBeenCalledWith(B.token, '3 files')
  })
})
