import { useEffect, useState } from 'react'
import QRCode from 'qrcode'

type QrCodeProps = {
  value: string
  size?: number
  /** Called once the image is on screen (e.g. to scroll it into view). */
  onLoad?: () => void
}

/** Renders `value` as a QR code image. Generated in the browser; nothing is sent to any server. */
export default function QrCode({ value, size = 176, onLoad }: QrCodeProps) {
  const [src, setSrc] = useState<string | null>(null)

  useEffect(() => {
    let cancelled = false
    QRCode.toDataURL(value, { width: size, margin: 1, errorCorrectionLevel: 'M' })
      .then((url) => {
        if (!cancelled) setSrc(url)
      })
      .catch(() => {
        if (!cancelled) setSrc(null)
      })
    return () => {
      cancelled = true
    }
  }, [value, size])

  if (!src) return null
  return (
    <img
      src={src}
      width={size}
      height={size}
      alt="QR code for the share link"
      onLoad={onLoad}
      className="rounded-lg bg-white p-2 shadow-sm ring-1 ring-slate-200"
    />
  )
}
