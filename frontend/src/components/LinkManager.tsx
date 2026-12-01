import { useEffect, useMemo, useRef, useState } from 'react'
import { Link } from 'react-router-dom'
import type { UploadData } from '@templink/shared/types'
import { deleteFile, downloadUrl } from '../services/api'
import { errorMessage, type UiError } from '../utils/errors'
import { formatDate, formatTimeLeft } from '../utils/format'
import { useNow } from '../hooks/useNow'
import QrCode from './QrCode'

type LinkManagerProps = {
  upload: UploadData | null
  /** Called after the uploader deleted the file (with its name, for the confirmation message). */
  onDeleted?: (originalName: string) => void
}

function CopyRow({ label, value, copied, onCopy }: { label: string; value: string; copied: boolean; onCopy: () => void }) {
  return (
    <div>
      <div className="text-xs uppercase tracking-wide text-gray-500">{label}</div>
      <div className="mt-1 flex flex-col gap-2 md:flex-row md:items-center">
        <a className="break-all text-blue-600 underline" href={value}>
          {value}
        </a>
        <button
          type="button"
          className="w-fit rounded border border-gray-300 px-2 py-1 text-sm hover:bg-gray-100"
          onClick={onCopy}
        >
          Copy
        </button>
        {copied && <span className="text-xs text-green-600">Copied!</span>}
      </div>
    </div>
  )
}

export default function LinkManager({ upload, onDeleted }: LinkManagerProps) {
  const [copied, setCopied] = useState<string | null>(null)
  const timer = useRef<number | undefined>(undefined)
  const now = useNow(1000)

  useEffect(() => () => window.clearTimeout(timer.current), [])

  const shareUrl = useMemo(() => (upload ? `${window.location.origin}/${upload.token}` : ''), [upload])

  // Password-protected files have no direct link: downloads need a short-lived unlock ticket.
  const directDownload = useMemo(() => {
    if (!upload || upload.passwordProtected) return null
    const abs = upload.links?.absolute?.download
    return abs ?? new URL(downloadUrl(upload.token), window.location.origin).toString()
  }, [upload])

  async function handleCopy(value: string, label: string) {
    try {
      await navigator.clipboard.writeText(value)
      setCopied(label)
      window.clearTimeout(timer.current)
      timer.current = window.setTimeout(() => setCopied(null), 2000)
    } catch (error) {
      console.error('Copy failed', error)
      setCopied(null)
    }
  }

  if (!upload) {
    return (
      <div className="rounded border border-dashed border-gray-300 p-6 text-center text-sm text-gray-500">
        Upload a file to see shareable links here.
      </div>
    )
  }

  return (
    <div className="space-y-4 rounded border border-gray-200 bg-white p-6 shadow-sm">
      <div className="space-y-1">
        <h2 className="text-xl font-semibold">Share your file</h2>
        <p className="text-sm text-gray-500">
          {upload.file.originalName} - expires {formatDate(upload.expiresAt)}{' '}
          <span className="font-medium text-gray-700">
            ({timeLeftLabel(new Date(upload.expiresAt).getTime() - now)})
          </span>
          , up to {upload.maxDownloads} download
          {upload.maxDownloads === 1 ? '' : 's'}.
          {upload.passwordProtected && ' Password protected: share the password separately.'}
        </p>
      </div>

      <div className="space-y-3">
        <div className="flex items-center justify-between">
          <div className="text-sm text-gray-600">Recently uploaded</div>
          <Link
            to={`/${upload.token}`}
            className="rounded bg-blue-600 px-3 py-1.5 text-sm font-medium text-white hover:bg-blue-700"
          >
            View details
          </Link>
        </div>

        <CopyRow label="Share link" value={shareUrl} copied={copied === 'share'} onCopy={() => handleCopy(shareUrl, 'share')} />
        <details className="text-sm">
          <summary className="cursor-pointer text-gray-600">QR code (open the link on a phone)</summary>
          <div className="mt-2 space-y-1">
            <QrCode value={shareUrl} />
            {isLocalhost() && (
              <p className="text-xs text-amber-600">
                This link uses "localhost", which only works on this computer. Phones can scan it once TempLink runs
                on a real address (deployed, or opened via this PC's network IP).
              </p>
            )}
          </div>
        </details>
        {directDownload && (
          <CopyRow
            label="Direct download"
            value={directDownload}
            copied={copied === 'download'}
            onCopy={() => handleCopy(directDownload, 'download')}
          />
        )}
      </div>

      {/* Links saved before this feature existed have no delete key. */}
      {upload.deleteKey && (
        <DeleteSection
          token={upload.token}
          deleteKey={upload.deleteKey}
          onDeleted={() => onDeleted?.(upload.file.originalName)}
        />
      )}
    </div>
  )
}

function timeLeftLabel(ms: number): string {
  const left = formatTimeLeft(ms)
  return left === 'expired' ? 'expired' : `${left} left`
}

function isLocalhost(): boolean {
  return ['localhost', '127.0.0.1', '[::1]'].includes(window.location.hostname)
}

function DeleteSection({ token, deleteKey, onDeleted }: { token: string; deleteKey: string; onDeleted: () => void }) {
  const [confirming, setConfirming] = useState(false)
  const [deleting, setDeleting] = useState(false)
  const [error, setError] = useState<UiError | null>(null)

  async function handleDelete() {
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

  return (
    <div className="border-t border-gray-200 pt-4">
      {confirming ? (
        <div className="flex flex-wrap items-center gap-2">
          <span className="text-sm text-gray-700">Delete permanently? The link will stop working.</span>
          <button
            type="button"
            disabled={deleting}
            onClick={handleDelete}
            className="rounded bg-red-600 px-3 py-1.5 text-sm text-white hover:bg-red-700 disabled:cursor-not-allowed disabled:bg-red-300"
          >
            {deleting ? 'Deleting…' : 'Yes, delete'}
          </button>
          <button
            type="button"
            disabled={deleting}
            onClick={() => setConfirming(false)}
            className="rounded border border-gray-300 px-3 py-1.5 text-sm hover:bg-gray-100"
          >
            Cancel
          </button>
        </div>
      ) : (
        <button type="button" className="text-sm text-red-600 hover:underline" onClick={() => setConfirming(true)}>
          Delete this file now
        </button>
      )}
      {error && (
        <p className="mt-2 text-sm text-red-600" role="alert">
          {errorMessage(error)}
        </p>
      )}
      <p className="mt-1 text-xs text-gray-500">
        Only this browser can delete it: the secret delete key is kept here, not on an account.
      </p>
    </div>
  )
}
