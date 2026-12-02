import { Monitor, Moon, Sun } from 'lucide-react'
import type { LucideIcon } from 'lucide-react'
import { useTheme, type ThemeChoice } from '../hooks/useTheme'

const OPTIONS: { value: ThemeChoice; label: string; icon: LucideIcon; hint: string }[] = [
  { value: 'dark', label: 'Dark', icon: Moon, hint: 'Dark theme' },
  { value: 'light', label: 'Light', icon: Sun, hint: 'Light theme' },
  { value: 'system', label: 'System', icon: Monitor, hint: 'Follow your device’s setting' },
]

/**
 * Header switch with three choices. Buttons with aria-pressed (toggle buttons) – each is reachable with Tab
 * and announced as "Dark theme, pressed" by screen readers.
 */
export default function ThemeToggle() {
  const { choice, setChoice } = useTheme()

  return (
    <div role="group" aria-label="Theme" className="inline-flex rounded-full bg-surface/80 p-0.5 shadow-sm ring-1 ring-line">
      {OPTIONS.map(({ value, label, icon: Icon, hint }) => {
        const active = choice === value
        return (
          <button
            key={value}
            type="button"
            onClick={() => setChoice(value)}
            aria-pressed={active}
            aria-label={`${label} theme`}
            title={hint}
            className={
              'inline-flex h-7 w-8 items-center justify-center rounded-full transition-colors focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-brand-600 ' +
              (active ? 'bg-brand-600 text-white shadow-sm' : 'text-fg-muted hover:bg-hover hover:text-fg')
            }
          >
            <Icon className="h-4 w-4" aria-hidden="true" />
          </button>
        )
      })}
    </div>
  )
}
