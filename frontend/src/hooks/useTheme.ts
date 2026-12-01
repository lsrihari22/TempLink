import { useEffect, useState } from 'react'

export type Theme = 'dark' | 'light'

export const THEME_STORAGE_KEY = 'templink:theme'

/** Dark unless the user explicitly picked light earlier. (index.html applies the same rule before React loads.) */
export function readStoredTheme(): Theme {
  try {
    return localStorage.getItem(THEME_STORAGE_KEY) === 'light' ? 'light' : 'dark'
  } catch {
    return 'dark' // storage blocked (e.g. some private modes): fall back to the default
  }
}

/** The current theme + a toggle. The `dark` class on <html> is what Tailwind's `dark:` styles react to. */
export function useTheme() {
  const [theme, setTheme] = useState<Theme>(readStoredTheme)

  useEffect(() => {
    document.documentElement.classList.toggle('dark', theme === 'dark')
  }, [theme])

  function toggle() {
    const next: Theme = theme === 'dark' ? 'light' : 'dark'
    setTheme(next)
    try {
      localStorage.setItem(THEME_STORAGE_KEY, next) // only an explicit choice is remembered
    } catch {
      /* not persisted – fine */
    }
  }

  return { theme, toggle }
}
