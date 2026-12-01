import { forwardRef, type HTMLAttributes } from 'react'

/** White rounded panel used for every main section of the app. */
const Card = forwardRef<HTMLElement, HTMLAttributes<HTMLElement>>(function Card({ className = '', ...rest }, ref) {
  return (
    <section
      ref={ref}
      className={`rounded-2xl bg-surface p-6 shadow-sm ring-1 ring-line/80 sm:p-8 ${className}`}
      {...rest}
    />
  )
})

export default Card
