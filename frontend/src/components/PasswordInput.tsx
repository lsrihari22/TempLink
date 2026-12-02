import { useState, type InputHTMLAttributes } from 'react'
import { Eye, EyeOff } from 'lucide-react'
import { inputClasses } from './ui/styles'

/** Password field with a show/hide eye button inside it. */
export default function PasswordInput(props: Omit<InputHTMLAttributes<HTMLInputElement>, 'type' | 'className'>) {
  const [visible, setVisible] = useState(false)
  return (
    <div className="relative">
      <input {...props} type={visible ? 'text' : 'password'} className={`${inputClasses} pr-10`} />
      <button
        type="button"
        className="absolute inset-y-0 right-0 flex items-center rounded-r-lg px-3 text-fg-muted hover:text-fg-soft focus-visible:outline focus-visible:outline-2 focus-visible:outline-brand-600"
        onClick={() => setVisible((v) => !v)}
        aria-label={visible ? 'Hide password' : 'Show password'}
        aria-pressed={visible}
      >
        {visible ? <EyeOff className="h-4 w-4" aria-hidden="true" /> : <Eye className="h-4 w-4" aria-hidden="true" />}
      </button>
    </div>
  )
}
