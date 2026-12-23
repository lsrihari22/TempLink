type DownloadsLeftProps = {
  left: number
  max: number
  /** md: next to the big download button; sm: in a file row. */
  size?: 'sm' | 'md'
}

const TONES = {
  plenty: {
    box: 'bg-emerald-50 text-emerald-800 ring-emerald-200 dark:bg-emerald-500/10 dark:text-emerald-300 dark:ring-emerald-500/30',
    dot: 'bg-emerald-500',
  },
  last: {
    box: 'bg-amber-50 text-amber-800 ring-amber-200 dark:bg-amber-500/10 dark:text-amber-300 dark:ring-amber-500/30',
    dot: 'bg-amber-500',
  },
  none: { box: 'bg-hover text-fg-muted ring-line', dot: '' },
}

/**
 * "2 of 3 downloads left" with one dot per allowed download (filled = still available).
 * Green while several are left, amber for the last one, grey when used up.
 */
export default function DownloadsLeft({ left, max, size = 'sm' }: DownloadsLeftProps) {
  const tone = TONES[left <= 0 ? 'none' : left === 1 ? 'last' : 'plenty']
  const label = left <= 0 ? 'Used up' : `${left} of ${max} downloads left`
  const md = size === 'md'

  return (
    <div
      className={`inline-flex shrink-0 items-center gap-2 rounded-lg ring-1 ring-inset ${tone.box} ${md ? 'w-full justify-center px-4 py-2.5' : 'px-2.5 py-1'}`}
      title={left === 1 ? 'This is the last download' : undefined}
    >
      {max <= 10 && left > 0 && (
        <span className={`${md ? 'flex' : 'hidden sm:flex'} ${max > 5 ? 'gap-0.5' : 'gap-1'}`} aria-hidden="true">
          {Array.from({ length: max }, (_, i) => (
            <span
              key={i}
              className={`rounded-full ${md ? 'h-2.5 w-2.5' : 'h-1.5 w-1.5'} ${i < left ? tone.dot : 'bg-current opacity-20'}`}
            />
          ))}
        </span>
      )}
      <span className={`whitespace-nowrap font-semibold tabular-nums ${md ? 'text-sm' : 'text-xs'}`}>{label}</span>
    </div>
  )
}
