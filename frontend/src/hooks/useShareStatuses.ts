import { useCallback, useEffect, useRef, useState } from 'react'
import type { ShareStatusItem } from '@templink/shared/types'
import { getStatuses } from '../services/api'

/** How often "My links" refreshes. The browser tests set VITE_STATUS_POLL_MS to make it fast. */
export const STATUS_POLL_MS = Number(import.meta.env.VITE_STATUS_POLL_MS) || 15_000

export type DownloadEvent = { token: string; fileId: string; count: number; share: ShareStatusItem }

type Options = {
  intervalMs?: number
  /** Called when a poll sees a file's download count go up (not on the first poll). */
  onDownload?: (event: DownloadEvent) => void
}

/**
 * Live status of the given shares: one POST /api/status every `intervalMs` while the tab is
 * visible (paused in background tabs, refreshed as soon as the tab is shown again).
 */
export function useShareStatuses(tokens: string[], { intervalMs = STATUS_POLL_MS, onDownload }: Options = {}) {
  const [statuses, setStatuses] = useState<Record<string, ShareStatusItem>>({})
  const previous = useRef<Record<string, ShareStatusItem>>({})
  const onDownloadRef = useRef(onDownload)
  const pollRef = useRef<() => void>(() => {})
  useEffect(() => {
    onDownloadRef.current = onDownload
  })

  // A string key, so a new array with the same tokens doesn't restart the polling.
  const key = tokens.join(',')

  useEffect(() => {
    const list = key ? key.split(',') : []
    if (list.length === 0) return
    let cancelled = false

    async function poll() {
      if (document.visibilityState === 'hidden') return
      try {
        const res = await getStatuses(list)
        if (cancelled || 'error' in res) return
        const next = Object.fromEntries(res.data.shares.map((s) => [s.token, s]))
        for (const share of res.data.shares) {
          const before = previous.current[share.token]
          if (!before) continue // first time we see it: nothing to compare with
          for (const [fileId, count] of Object.entries(share.downloads)) {
            if (count > (before.downloads[fileId] ?? 0)) onDownloadRef.current?.({ token: share.token, fileId, count, share })
          }
        }
        previous.current = { ...previous.current, ...next }
        setStatuses((current) => ({ ...current, ...next }))
      } catch {
        /* offline for a moment – the next poll will catch up */
      }
    }

    pollRef.current = () => void poll()
    void poll()
    const id = window.setInterval(() => void poll(), intervalMs)
    const onVisible = () => {
      if (document.visibilityState === 'visible') void poll()
    }
    document.addEventListener('visibilitychange', onVisible)
    return () => {
      cancelled = true
      window.clearInterval(id)
      document.removeEventListener('visibilitychange', onVisible)
    }
  }, [key, intervalMs])

  /** Poll right now (e.g. after deleting a share). */
  const refresh = useCallback(() => pollRef.current(), [])

  return { statuses, refresh }
}
