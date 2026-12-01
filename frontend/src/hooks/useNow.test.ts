import { act, renderHook } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { useNow } from './useNow'

describe('useNow', () => {
  // Fake timers: we move the clock ourselves instead of waiting in real time.
  beforeEach(() => {
    vi.useFakeTimers()
    vi.setSystemTime(new Date('2026-12-01T10:00:00Z'))
  })
  afterEach(() => {
    vi.useRealTimers()
  })

  it('returns the current time and updates on every interval', () => {
    const { result } = renderHook(() => useNow(1000))
    const start = result.current
    expect(start).toBe(new Date('2026-12-01T10:00:00Z').getTime())

    act(() => {
      vi.advanceTimersByTime(1000)
    })
    expect(result.current).toBe(start + 1000)

    act(() => {
      vi.advanceTimersByTime(5000)
    })
    expect(result.current).toBe(start + 6000)
  })

  it('stops ticking after unmount (no leaked timers)', () => {
    const { unmount } = renderHook(() => useNow(1000))
    expect(vi.getTimerCount()).toBe(1)
    unmount()
    expect(vi.getTimerCount()).toBe(0)
  })
})
