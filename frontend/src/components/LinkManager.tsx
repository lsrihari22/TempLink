import { useEffect, useMemo, useRef, useState } from 'react'
import { Link } from 'react-router-dom'
import type { UploadData } from '@templink/shared/types'
import { downloadUrl } from '../services/api'
import { formatDate } from '../utils/format'

type LinkManagerProps = {
  upload: UploadData | null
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

export default function LinkManager({ upload }: LinkManagerProps) {
  const [copied, setCopied] = useState<string | null>(null)
  const timer = useRef<number | undefined>(undefined)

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
          {upload.file.originalName} - expires {formatDate(upload.expiresAt)}, up to {upload.maxDownloads} download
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
        {directDownload && (
          <CopyRow
            label="Direct download"
            value={directDownload}
            copied={copied === 'download'}
            onCopy={() => handleCopy(directDownload, 'download')}
          />
        )}
      </div>
    </div>
  )
}
