import { Hourglass, ListChecks, Lock } from 'lucide-react'
import type { LucideIcon } from 'lucide-react'

const POINTS: { icon: LucideIcon; text: string }[] = [
  { icon: Hourglass, text: 'Choose when it expires' },
  { icon: ListChecks, text: 'Limit the downloads' },
  { icon: Lock, text: 'Add a password' },
]

export default function Hero() {
  return (
    <section aria-labelledby="hero-title" className="pb-2 text-center sm:pb-4 sm:pt-4">
      <h1 id="hero-title" className="text-balance text-3xl font-bold tracking-tight text-fg sm:text-5xl">
        Send a file.{' '}
        <span className="block text-brand-600 dark:text-brand-400">Set when the link expires.</span>
      </h1>
      <p className="mx-auto mt-3 max-w-xl text-pretty text-base text-fg-soft sm:mt-4 sm:text-lg">
        Upload your files and share the link. People can download them until the link expires, then we remove them from our
        server. No account needed.
      </p>
      <ul className="mt-5 hidden flex-wrap justify-center gap-x-6 gap-y-2 text-sm font-medium text-fg-soft sm:flex">
        {POINTS.map(({ icon: Icon, text }) => (
          <li key={text} className="flex items-center gap-1.5">
            <Icon className="h-4 w-4 text-brand-600 dark:text-brand-400" aria-hidden="true" />
            {text}
          </li>
        ))}
      </ul>
    </section>
  )
}
