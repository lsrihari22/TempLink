import { useEffect, useState } from 'react'

/** What the page actually looks like. */
export type Theme = 'dark' | 'light'
/** What the user picked: a fixed theme, or "follow my device" (the OS / browser setting). */
export type ThemeChoice = Theme | 'system'

export const THEME_STORAGE_KEY = 'templink:theme'
const DARK_QUERY = '(prefers-color-scheme: dark)'

/** Dark unless the user explicitly picked light or system earlier. (index.html applies the same rule before React loads.) */
export function readStoredChoice(): ThemeChoice {
  try {
    const stored = localStorage.getItem(THEME_STORAGE_KEY)
    return stored === 'light' || stored === 'system' ? stored : 'dark'
  } catch {
    return 'dark' // storage blocked (e.g. some private modes): fall back to the default
  }
}

/** Does the device ask for dark mode? (No matchMedia, e.g. very old browsers: assume dark, our default.) */
export function systemPrefersDark(): boolean {
  try {
    return typeof window.matchMedia === 'function' ? window.matchMedia(DARK_QUERY).matches : true
  } catch {
    return true
  }
}

export function resolveTheme(choice: ThemeChoice, prefersDark: boolean): Theme {
  if (choice === 'system') return prefersDark ? 'dark' : 'light'
  return choice
}

/** The current choice, the resulting theme, and a setter. The `dark` class on <html> drives Tailwind's `dark:` styles. */
export function useTheme() {
  const [choice, setChoiceState] = useState<ThemeChoice>(readStoredChoice)
  const [prefersDark, setPrefersDark] = useState(systemPrefersDark)
  const theme = resolveTheme(choice, prefersDark)

  // While following the device, switch live when its setting changes (e.g. the phone's evening dark mode).
  useEffect(() => {
    if (choice !== 'system' || typeof window.matchMedia !== 'function') return
    const query = window.matchMedia(DARK_QUERY)
    const update = () => setPrefersDark(query.matches)
    update()
    query.addEventListener('change', update)
    return () => query.removeEventListener('change', update)
  }, [choice])

  useEffect(() => {
    document.documentElement.classList.toggle('dark', theme === 'dark')
  }, [theme])

  function setChoice(next: ThemeChoice) {
    setChoiceState(next)
    try {
      localStorage.setItem(THEME_STORAGE_KEY, next) // only an explicit choice is remembered
    } catch {
      /* not persisted – fine */
    }
  }

  return { choice, theme, setChoice }
}
