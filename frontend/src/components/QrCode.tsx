import { useEffect, useState } from 'react'
import QRCode from 'qrcode'

type QrCodeProps = {
  value: string
  size?: number
}

/** Renders `value` as a QR code image. Generated in the browser; nothing is sent to any server. */
export default function QrCode({ value, size = 160 }: QrCodeProps) {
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
      className="rounded border border-gray-200 bg-white"
    />
  )
}
