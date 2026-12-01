/**
 * Smoothly scroll an element into view – unless the user asked their OS for reduced motion, then jump.
 * `block: 'nearest'` scrolls only as much as needed (nothing if it's already fully visible).
 */
export function scrollIntoViewGently(el: Element | null | undefined, block: ScrollLogicalPosition = 'nearest') {
  if (!el || typeof el.scrollIntoView !== 'function') return
  const reduce = window.matchMedia?.('(prefers-reduced-motion: reduce)')?.matches ?? false
  el.scrollIntoView({ behavior: reduce ? 'auto' : 'smooth', block })
}
