import { act, renderHook } from '@testing-library/react'
import { afterEach, describe, expect, it } from 'vitest'
import { THEME_STORAGE_KEY, readStoredTheme, useTheme } from './useTheme'

const html = document.documentElement

afterEach(() => {
  localStorage.clear()
  html.classList.remove('dark')
})

describe('theme', () => {
  it('is dark by default (nothing saved yet)', () => {
    expect(readStoredTheme()).toBe('dark')
    const { result } = renderHook(() => useTheme())
    expect(result.current.theme).toBe('dark')
    expect(html).toHaveClass('dark')
    expect(localStorage.getItem(THEME_STORAGE_KEY)).toBeNull() // the default isn't written; only a choice is
  })

  it('toggles to light and remembers the choice', () => {
    const { result } = renderHook(() => useTheme())
    act(() => result.current.toggle())
    expect(result.current.theme).toBe('light')
    expect(html).not.toHaveClass('dark')
    expect(localStorage.getItem(THEME_STORAGE_KEY)).toBe('light')

    act(() => result.current.toggle())
    expect(html).toHaveClass('dark')
    expect(localStorage.getItem(THEME_STORAGE_KEY)).toBe('dark')
  })

  it('starts in light mode when light was chosen before', () => {
    localStorage.setItem(THEME_STORAGE_KEY, 'light')
    const { result } = renderHook(() => useTheme())
    expect(result.current.theme).toBe('light')
    expect(html).not.toHaveClass('dark')
  })

  it('ignores unexpected stored values (falls back to dark)', () => {
    localStorage.setItem(THEME_STORAGE_KEY, 'purple')
    expect(readStoredTheme()).toBe('dark')
  })
})
