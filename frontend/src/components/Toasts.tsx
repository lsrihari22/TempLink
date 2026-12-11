import { useCallback, useRef, useState, type ReactNode } from 'react'
import { CircleCheck, Download, TriangleAlert, X } from 'lucide-react'
import { ToastContext, type ToastInput } from '../hooks/useToast'

type Toast = ToastInput & { id: number }

export const TOAST_MS = 4500
const MAX_VISIBLE = 3

const toneStyles = {
  success: { icon: CircleCheck, color: 'text-emerald-600 dark:text-emerald-400' },
  info: { icon: Download, color: 'text-brand-600 dark:text-brand-400' },
  error: { icon: TriangleAlert, color: 'text-red-600 dark:text-red-400' },
}

/** Renders pop-up messages in the bottom corner. Wrap the app once; use `useToast()` anywhere inside. */
export default function ToastProvider({ children }: { children: ReactNode }) {
  const [toasts, setToasts] = useState<Toast[]>([])
  const nextId = useRef(1)

  const dismiss = useCallback((id: number) => setToasts((all) => all.filter((t) => t.id !== id)), [])

  const show = useCallback(
    (toast: ToastInput) => {
      const id = nextId.current++
      setToasts((all) => [...all.slice(-(MAX_VISIBLE - 1)), { ...toast, id }])
      window.setTimeout(() => dismiss(id), TOAST_MS)
    },
    [dismiss],
  )

  return (
    <ToastContext.Provider value={show}>
      {children}
      {/* aria-live: screen readers announce new messages without moving focus. */}
      <div
        aria-live="polite"
        className="pointer-events-none fixed inset-x-0 bottom-0 z-50 flex flex-col items-center gap-2 p-4 sm:items-end sm:p-6"
      >
        {toasts.map((t) => {
          const { icon: Icon, color } = toneStyles[t.tone ?? 'success']
          return (
            <div
              key={t.id}
              role="status"
              className="pointer-events-auto flex w-full max-w-sm animate-rise items-start gap-3 rounded-xl bg-surface p-3.5 shadow-lg ring-1 ring-line"
            >
              <Icon className={`mt-0.5 h-5 w-5 shrink-0 ${color}`} aria-hidden="true" />
              <div className="min-w-0 flex-1">
                <p className="truncate text-sm font-medium text-fg">{t.title}</p>
                {t.description && <p className="mt-0.5 text-xs text-fg-muted">{t.description}</p>}
              </div>
              <button
                type="button"
                onClick={() => dismiss(t.id)}
                aria-label="Dismiss"
                className="rounded-md p-0.5 text-fg-muted hover:bg-hover hover:text-fg"
              >
                <X className="h-4 w-4" aria-hidden="true" />
              </button>
            </div>
          )
        })}
      </div>
    </ToastContext.Provider>
  )
}
