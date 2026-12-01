import { Moon, Sun } from 'lucide-react'
import { useTheme } from '../hooks/useTheme'

/** Header button: shows the mode you'd switch TO (sun = "go light", moon = "go dark"). */
export default function ThemeToggle() {
  const { theme, toggle } = useTheme()
  const next = theme === 'dark' ? 'light' : 'dark'
  const Icon = next === 'light' ? Sun : Moon

  return (
    <button
      type="button"
      onClick={toggle}
      aria-label={`Switch to ${next} mode`}
      title={`Switch to ${next} mode`}
      className="inline-flex items-center gap-1.5 rounded-full bg-surface/80 px-3 py-1.5 text-xs font-medium text-fg-soft shadow-sm ring-1 ring-line transition-colors hover:bg-hover hover:text-fg focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-600"
    >
      <Icon className="h-4 w-4" aria-hidden="true" />
      <span className="capitalize">{next}</span>
    </button>
  )
}
