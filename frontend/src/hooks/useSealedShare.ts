import { useEffect, useState } from 'react'
import { decryptManifest, encryptionSupported, importKey, type Manifest } from '../utils/e2ee'

export type SealedShare =
  | { status: 'plain' }
  | { status: 'pending' }
  | { status: 'error'; reason: 'missing-key' | 'unsupported' | 'wrong-key' }
  | { status: 'ready'; key: CryptoKey; manifest: Manifest }

const PLAIN: SealedShare = { status: 'plain' }
const PENDING: SealedShare = { status: 'pending' }

export function useSealedShare(encrypted: boolean, sealedManifest: string | null, keyText: string | null): SealedShare {
  const supported = encryptionSupported()
  const source = encrypted && supported && sealedManifest && keyText ? `${keyText}:${sealedManifest}` : null
  const [result, setResult] = useState<{ source: string; value: SealedShare } | null>(null)

  useEffect(() => {
    if (!source || !sealedManifest || !keyText) return
    let cancelled = false
    void (async () => {
      let value: SealedShare = { status: 'error', reason: 'wrong-key' }
      const key = await importKey(keyText)
      if (key) {
        try {
          value = { status: 'ready', key, manifest: await decryptManifest(key, sealedManifest) }
        } catch {
          value = { status: 'error', reason: 'wrong-key' }
        }
      }
      if (!cancelled) setResult({ source, value })
    })()
    return () => {
      cancelled = true
    }
  }, [source, sealedManifest, keyText])

  if (!encrypted) return PLAIN
  if (!supported) return { status: 'error', reason: 'unsupported' }
  if (!keyText) return { status: 'error', reason: 'missing-key' }
  if (!source || result?.source !== source) return PENDING
  return result.value
}
