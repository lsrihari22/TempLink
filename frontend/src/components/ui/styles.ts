// Shared class strings, so every button and input in the app looks and behaves the same.
// (Kept in a .ts file: components and links both use them.)

export type ButtonVariant = 'primary' | 'secondary' | 'danger' | 'ghost' | 'danger-ghost'
export type ButtonSize = 'sm' | 'md' | 'lg'

const base =
  'inline-flex items-center justify-center gap-2 rounded-lg font-medium transition-colors ' +
  'focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 ' +
  'disabled:cursor-not-allowed disabled:opacity-50'

const variants: Record<ButtonVariant, string> = {
  primary:
    'bg-brand-600 text-white shadow-sm hover:bg-brand-700 active:bg-brand-800 focus-visible:outline-brand-600',
  secondary:
    'bg-surface text-fg-soft shadow-sm ring-1 ring-inset ring-line-strong hover:bg-surface-muted active:bg-hover focus-visible:outline-brand-600',
  danger: 'bg-red-600 text-white shadow-sm hover:bg-red-700 active:bg-red-800 focus-visible:outline-red-600',
  ghost: 'text-fg-soft hover:bg-hover hover:text-fg focus-visible:outline-brand-600',
  'danger-ghost': 'text-red-600 dark:text-red-400 hover:bg-red-50 dark:hover:bg-red-500/10 hover:text-red-700 dark:hover:text-red-300 focus-visible:outline-red-600',
}

const sizes: Record<ButtonSize, string> = {
  sm: 'px-3 py-1.5 text-sm',
  md: 'px-4 py-2 text-sm',
  lg: 'px-5 py-3 text-base',
}

export function buttonClasses(variant: ButtonVariant = 'primary', size: ButtonSize = 'md', extra = ''): string {
  return [base, variants[variant], sizes[size], extra].filter(Boolean).join(' ')
}

export const inputClasses =
  'block w-full rounded-lg border-0 bg-surface px-3 py-2 text-sm text-fg shadow-sm ring-1 ring-inset ring-line-strong ' +
  'placeholder:text-fg-muted focus:outline-none focus:ring-2 focus:ring-inset focus:ring-brand-600 ' +
  'invalid:ring-red-400 disabled:bg-surface-muted'

export const labelClasses = 'block text-sm font-medium text-fg-soft'

export const hintClasses = 'text-xs text-fg-muted'
