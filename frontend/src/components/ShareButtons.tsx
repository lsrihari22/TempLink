import { Mail, MessageCircle, Share2 } from 'lucide-react'
import Button from './ui/Button'
import { buttonClasses } from './ui/styles'

/**
 * Where the browser offers it (phones, and Chrome/Edge on Windows), one "Share…" button opens the
 * system share sheet (WhatsApp, Mail, Messages, nearby devices…). Elsewhere: Email and WhatsApp links.
 */
export default function ShareButtons({ url, title }: { url: string; title: string }) {
  const canShare = typeof navigator !== 'undefined' && typeof navigator.share === 'function'

  if (canShare) {
    return (
      <Button
        variant="secondary"
        size="sm"
        onClick={() => {
          // Closing the share sheet rejects the promise – that's fine, not an error.
          navigator.share({ title: `TempLink: ${title}`, text: `${title} (link expires automatically)`, url }).catch(() => {})
        }}
      >
        <Share2 className="h-4 w-4" aria-hidden="true" />
        Share…
      </Button>
    )
  }

  const message = encodeURIComponent(`${title}: ${url}`)
  return (
    <>
      <a
        className={buttonClasses('secondary', 'sm')}
        href={`mailto:?subject=${encodeURIComponent(`TempLink: ${title}`)}&body=${message}`}
      >
        <Mail className="h-4 w-4" aria-hidden="true" />
        Email
      </a>
      <a
        className={buttonClasses('secondary', 'sm')}
        href={`https://wa.me/?text=${message}`}
        target="_blank"
        rel="noopener noreferrer"
      >
        <MessageCircle className="h-4 w-4" aria-hidden="true" />
        WhatsApp
      </a>
    </>
  )
}
