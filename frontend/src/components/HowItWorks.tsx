import { CloudUpload, Hourglass, Link2, Lock, ShieldCheck, Trash2, UserX } from 'lucide-react'
import type { LucideIcon } from 'lucide-react'

const STEPS: { icon: LucideIcon; title: string; text: string }[] = [
  { icon: CloudUpload, title: 'Upload', text: 'Drop, paste or pick your files. They all go behind one private link.' },
  { icon: Link2, title: 'Share', text: 'Copy the link, show the QR code, or send it straight to email or WhatsApp.' },
  { icon: Hourglass, title: 'The link expires', text: 'When time runs out or the downloads are used up, we remove the files from our server.' },
]

const PROMISES: { icon: LucideIcon; text: string }[] = [
  { icon: UserX, text: 'No account needed' },
  { icon: Lock, text: 'Optional password' },
  { icon: ShieldCheck, text: 'File types checked' },
  { icon: Trash2, text: 'Delete any time' },
]

/** Short explanation for first-time visitors, at the bottom of the home page. */
export default function HowItWorks() {
  return (
    <section aria-labelledby="how-it-works" className="space-y-5 pt-4">
      <h2 id="how-it-works" className="text-center text-sm font-semibold uppercase tracking-wider text-fg-muted">
        How it works
      </h2>
      <ol className="grid gap-3 sm:grid-cols-3">
        {STEPS.map(({ icon: Icon, title, text }, i) => (
          <li key={title} className="rounded-2xl bg-surface/80 p-5 shadow-card ring-1 ring-line">
            <div className="flex items-center gap-3">
              <span className="flex h-9 w-9 items-center justify-center rounded-full bg-brand-50 text-brand-600 dark:bg-brand-500/15 dark:text-brand-400">
                <Icon className="h-5 w-5" aria-hidden="true" />
              </span>
              <span className="text-xs font-semibold text-fg-muted">Step {i + 1}</span>
            </div>
            <h3 className="mt-3 font-semibold text-fg">{title}</h3>
            <p className="mt-1 text-sm text-fg-muted">{text}</p>
          </li>
        ))}
      </ol>
      <ul className="flex flex-wrap justify-center gap-x-6 gap-y-2 text-sm text-fg-soft">
        {PROMISES.map(({ icon: Icon, text }) => (
          <li key={text} className="flex items-center gap-1.5">
            <Icon className="h-4 w-4 text-emerald-600 dark:text-emerald-400" aria-hidden="true" />
            {text}
          </li>
        ))}
      </ul>
    </section>
  )
}
