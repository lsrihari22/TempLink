import { useState } from 'react'
import { deleteFile } from '../services/api'
import type { UiError } from '../utils/errors'

/** Delete a share early with its secret key. Shared by the share panel and "My links". */
export function useDeleteShare(token: string, deleteKey: string, onDeleted: () => void) {
  const [deleting, setDeleting] = useState(false)
  const [error, setError] = useState<UiError | null>(null)

  async function run() {
    setDeleting(true)
    setError(null)
    try {
      const res = await deleteFile(token, deleteKey)
      // Already gone (cleaned up after expiry, or deleted in another tab) is what the user wanted anyway.
      if ('error' in res && res.error.code !== 'DELETED' && res.error.code !== 'NOT_FOUND') {
        setError(res.error)
        setDeleting(false)
        return
      }
      onDeleted()
    } catch {
      setError({ code: 'NETWORK', message: 'Network error' })
      setDeleting(false)
    }
  }

  return { deleting, error, run }
}
