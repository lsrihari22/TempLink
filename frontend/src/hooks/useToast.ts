import { createContext, useContext } from 'react'

export type ToastTone = 'success' | 'info' | 'error'
export type ToastInput = { title: string; description?: string; tone?: ToastTone }

/** Filled in by <ToastProvider>; outside a provider, toasts are silently ignored. */
export const ToastContext = createContext<(toast: ToastInput) => void>(() => {})

/** Show a small pop-up message: `const toast = useToast(); toast({ title: 'Link copied' })`. */
export function useToast() {
  return useContext(ToastContext)
}
