import { useEffect, useState } from 'react'
import type { PublicConfig } from '@templink/shared/types'
import { getConfig } from '../services/api'

// Used until /api/config answers (or if it fails). The server stays the source of truth.
export const FALLBACK_CONFIG: PublicConfig = {
  maxFileSizeBytes: 50 * 1024 * 1024,
  maxFiles: 10,
  maxTotalSizeBytes: 100 * 1024 * 1024,
  defaultExpiryHours: 24,
  maxExpiryHours: 24 * 7,
  defaultMaxDownloads: 1,
  maxDownloadsCap: 10,
  passwordMinLength: 6,
  passwordMaxLength: 128,
}

export function useConfig(): PublicConfig {
  const [config, setConfig] = useState<PublicConfig>(FALLBACK_CONFIG)

  useEffect(() => {
    let cancelled = false
    getConfig()
      .then((res) => {
        if (!cancelled && 'data' in res) setConfig(res.data)
      })
      .catch(() => {})
    return () => {
      cancelled = true
    }
  }, [])

  return config
}
