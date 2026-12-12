import { useEffect, useState } from 'react'
import { fetchBytes } from '../services/api'
import { decryptBytes } from '../utils/e2ee'

export function useSealedPreview(url: string | null, key: CryptoKey | null, purpose: string): string | null {
  const [preview, setPreview] = useState<{ url: string; src: string } | null>(null)

  useEffect(() => {
    if (!url || !key) return
    let cancelled = false
    let objectUrl: string | null = null
    void (async () => {
      try {
        const res = await fetchBytes(url)
        if (cancelled || 'error' in res) return
        const plain = await decryptBytes(key, res.data, purpose)
        if (cancelled) return
        objectUrl = URL.createObjectURL(new Blob([plain], { type: 'image/jpeg' }))
        setPreview({ url, src: objectUrl })
      } catch {
        if (!cancelled) setPreview(null)
      }
    })()
    return () => {
      cancelled = true
      if (objectUrl) URL.revokeObjectURL(objectUrl)
    }
  }, [url, key, purpose])

  return preview && preview.url === url ? preview.src : null
}
