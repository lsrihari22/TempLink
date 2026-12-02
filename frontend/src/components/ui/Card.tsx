import { forwardRef, type HTMLAttributes } from 'react'

type CardProps = HTMLAttributes<HTMLElement> & {
  /** A thin brand-gradient strip along the top: marks the main card of a page. */
  accent?: boolean
}

/** Rounded panel used for every main section of the app. */
const Card = forwardRef<HTMLElement, CardProps>(function Card({ className = '', accent = false, children, ...rest }, ref) {
  return (
    <section
      ref={ref}
      className={`relative rounded-2xl bg-surface p-6 shadow-card ring-1 ring-line/80 sm:p-8 ${accent ? 'overflow-hidden' : ''} ${className}`}
      {...rest}
    >
      {accent && (
        <span
          aria-hidden="true"
          className="pointer-events-none absolute inset-x-0 top-0 h-1 bg-gradient-to-r from-brand-500 via-indigo-500 to-accent-400"
        />
      )}
      {children}
    </section>
  )
})

export default Card
