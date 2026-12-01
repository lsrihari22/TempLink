/** TempLink mark (same artwork as public/favicon.svg): a link with a clock badge = a link that expires. */
export function LogoMark({ className = 'h-9 w-9' }: { className?: string }) {
  return (
    <svg viewBox="0 0 64 64" className={className} aria-hidden="true">
      <rect width="64" height="64" rx="14" className="fill-brand-600" />
      <g fill="none" stroke="#fff" strokeWidth="5" strokeLinecap="round" strokeLinejoin="round">
        <path d="M27 37l10-10" />
        <path d="M30 22l3.5-3.5a8.5 8.5 0 0 1 12 12L42 34" />
        <path d="M34 42l-3.5 3.5a8.5 8.5 0 0 1-12-12L22 30" />
      </g>
      <circle cx="48" cy="48" r="12" className="fill-accent-500 stroke-brand-600" strokeWidth="3" />
      <path d="M48 42v6l4 2.5" fill="none" stroke="#fff" strokeWidth="3" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  )
}

/** Mark + wordmark, used in the header. */
export default function Logo() {
  return (
    <span className="inline-flex items-center gap-2.5">
      <LogoMark />
      <span className="text-xl font-bold tracking-tight text-fg">
        Temp<span className="text-brand-600 dark:text-brand-400">Link</span>
      </span>
    </span>
  )
}
