import { act, renderHook } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { ShareStatusItem } from '@templink/shared/types'
import * as api from '../services/api'
import { useShareStatuses } from './useShareStatuses'

vi.mock(import('../services/api'), async (importOriginal) => ({
  ...(await importOriginal()),
  getStatuses: vi.fn(),
}))

const status = (token: string, downloads: Record<string, number>): ShareStatusItem => ({
  token,
  status: 'active',
  expiresAt: new Date(Date.now() + 3_600_000).toISOString(),
  maxDownloads: 3,
  downloads,
})

describe('useShareStatuses', () => {
  beforeEach(() => vi.useFakeTimers())
  afterEach(() => vi.useRealTimers())

  it('does nothing without tokens', () => {
    renderHook(() => useShareStatuses([]))
    expect(api.getStatuses).not.toHaveBeenCalled()
  })

  it('polls all tokens in one request and keeps polling', async () => {
    vi.mocked(api.getStatuses).mockResolvedValue({ data: { shares: [status('a', { f1: 0 }), status('b', {})] } })
    const { result } = renderHook(() => useShareStatuses(['a', 'b'], { intervalMs: 1000 }))
    await act(() => vi.advanceTimersByTimeAsync(0))
    expect(api.getStatuses).toHaveBeenCalledWith(['a', 'b'])
    expect(result.current.statuses.a.downloads).toEqual({ f1: 0 })

    await act(() => vi.advanceTimersByTimeAsync(3000))
    expect(api.getStatuses).toHaveBeenCalledTimes(4) // once at start + every second
  })

  it('reports downloads that happened since the previous poll (not on the first poll)', async () => {
    vi.mocked(api.getStatuses)
      .mockResolvedValueOnce({ data: { shares: [status('a', { f1: 1, f2: 0 })] } })
      .mockResolvedValueOnce({ data: { shares: [status('a', { f1: 1, f2: 2 })] } })
    const onDownload = vi.fn()
    renderHook(() => useShareStatuses(['a'], { intervalMs: 1000, onDownload }))

    await act(() => vi.advanceTimersByTimeAsync(0))
    expect(onDownload).not.toHaveBeenCalled() // 1 existing download is not "new"

    await act(() => vi.advanceTimersByTimeAsync(1000))
    expect(onDownload).toHaveBeenCalledTimes(1)
    expect(onDownload).toHaveBeenCalledWith(expect.objectContaining({ token: 'a', fileId: 'f2', count: 2 }))
  })

  it('pauses while the tab is hidden', async () => {
    vi.mocked(api.getStatuses).mockResolvedValue({ data: { shares: [] } })
    const visibility = vi.spyOn(document, 'visibilityState', 'get').mockReturnValue('hidden')
    renderHook(() => useShareStatuses(['a'], { intervalMs: 1000 }))
    await act(() => vi.advanceTimersByTimeAsync(5000))
    expect(api.getStatuses).not.toHaveBeenCalled()

    visibility.mockReturnValue('visible')
    await act(async () => {
      document.dispatchEvent(new Event('visibilitychange')) // tab shown again → refresh at once
      await vi.advanceTimersByTimeAsync(0)
    })
    expect(api.getStatuses).toHaveBeenCalledTimes(1)
    visibility.mockRestore()
  })
})
