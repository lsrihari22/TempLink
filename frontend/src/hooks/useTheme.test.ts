import { act, renderHook } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { THEME_STORAGE_KEY, readStoredChoice, resolveTheme, useTheme } from './useTheme'

const html = document.documentElement

/** A fake device setting: `set(true)` = the OS switched to dark mode (fires 'change' like a real browser). */
function fakeDeviceTheme(initialDark: boolean) {
  let dark = initialDark
  const listeners = new Set<() => void>()
  const query = {
    get matches() {
      return dark
    },
    addEventListener: (_: string, fn: () => void) => listeners.add(fn),
    removeEventListener: (_: string, fn: () => void) => listeners.delete(fn),
  }
  vi.stubGlobal('matchMedia', vi.fn(() => query))
  return {
    set(next: boolean) {
      dark = next
      listeners.forEach((fn) => fn())
    },
    listenerCount: () => listeners.size,
  }
}

beforeEach(() => {
  fakeDeviceTheme(true)
})

afterEach(() => {
  localStorage.clear()
  html.classList.remove('dark')
  vi.unstubAllGlobals()
})

describe('theme', () => {
  it('is dark by default (nothing saved yet), even on a light device', () => {
    fakeDeviceTheme(false)
    expect(readStoredChoice()).toBe('dark')
    const { result } = renderHook(() => useTheme())
    expect(result.current.choice).toBe('dark')
    expect(result.current.theme).toBe('dark')
    expect(html).toHaveClass('dark')
    expect(localStorage.getItem(THEME_STORAGE_KEY)).toBeNull() // the default isn't written; only a choice is
  })

  it('switches to light and remembers the choice', () => {
    const { result } = renderHook(() => useTheme())
    act(() => result.current.setChoice('light'))
    expect(result.current.theme).toBe('light')
    expect(html).not.toHaveClass('dark')
    expect(localStorage.getItem(THEME_STORAGE_KEY)).toBe('light')

    act(() => result.current.setChoice('dark'))
    expect(html).toHaveClass('dark')
    expect(localStorage.getItem(THEME_STORAGE_KEY)).toBe('dark')
  })

  it('"system" follows the device, live, and stops listening when changed', () => {
    const device = fakeDeviceTheme(false)
    const { result } = renderHook(() => useTheme())
    act(() => result.current.setChoice('system'))
    expect(localStorage.getItem(THEME_STORAGE_KEY)).toBe('system')
    expect(result.current.theme).toBe('light')
    expect(html).not.toHaveClass('dark')

    act(() => device.set(true)) // e.g. the phone turns on dark mode in the evening
    expect(result.current.theme).toBe('dark')
    expect(html).toHaveClass('dark')

    act(() => result.current.setChoice('light'))
    expect(device.listenerCount()).toBe(0)
    act(() => device.set(true))
    expect(html).not.toHaveClass('dark') // a fixed choice ignores the device
  })

  it('starts with the saved choice', () => {
    localStorage.setItem(THEME_STORAGE_KEY, 'light')
    expect(renderHook(() => useTheme()).result.current.theme).toBe('light')
    expect(html).not.toHaveClass('dark')

    fakeDeviceTheme(false)
    localStorage.setItem(THEME_STORAGE_KEY, 'system')
    expect(renderHook(() => useTheme()).result.current).toMatchObject({ choice: 'system', theme: 'light' })
  })

  it('ignores unexpected stored values (falls back to dark)', () => {
    localStorage.setItem(THEME_STORAGE_KEY, 'purple')
    expect(readStoredChoice()).toBe('dark')
  })

  it('resolves a choice to a theme', () => {
    expect(resolveTheme('system', true)).toBe('dark')
    expect(resolveTheme('system', false)).toBe('light')
    expect(resolveTheme('light', true)).toBe('light')
  })
})
