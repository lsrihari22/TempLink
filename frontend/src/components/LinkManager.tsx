import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { Link } from 'react-router-dom'
import { Check, CircleCheck, Clock, Copy, Download, ExternalLink, Link2, Lock, QrCode as QrIcon, Trash2 } from 'lucide-react'
import type { LucideIcon } from 'lucide-react'
import type { UploadData } from '@templink/shared/types'
import { deleteFile, downloadUrl } from '../services/api'
import { errorMessage, type UiError } from '../utils/errors'
import { formatBytes, formatDate, formatTimeLeft } from '../utils/format'
import { scrollIntoViewGently } from '../utils/scroll'
import { useNow } from '../hooks/useNow'
import { localFileFor, shareTitle } from '../utils/share'
import QrCode from './QrCode'
import FilePreview from './FilePreview'
import Button from './ui/Button'
import Card from './ui/Card'
import { buttonClasses, hintClasses, labelClasses } from './ui/styles'

type LinkManagerProps = {
  upload: UploadData | null
  /** The uploaded Files, if still in memory (right after upload) – enable image thumbnails. */
  files?: File[]
  /** Scroll the panel into view when it appears (after a fresh upload, not after a page refresh). */
  scrollIntoViewOnMount?: boolean
  /** Called after the uploader deleted the file (with its name, for the confirmation message). */
  onDeleted?: (originalName: string) => void
}

export default function LinkManager({ upload, files: localFiles = [], scrollIntoViewOnMount = false, onDeleted }: LinkManagerProps) {
  const now = useNow(1000)
  const cardRef = useRef<HTMLElement>(null)
  const qrPanelRef = useRef<HTMLDivElement>(null)
  const [showQr, setShowQr] = useState(false)

  useEffect(() => {
    if (scrollIntoViewOnMount) scrollIntoViewGently(cardRef.current)
  }, [scrollIntoViewOnMount])

  const shareUrl = useMemo(() => (upload ? `${window.location.origin}/${upload.token}` : ''), [upload])

  // Password-protected files have no direct link: downloads need a short-lived unlock ticket.
  const directDownload = useMemo(() => {
    if (!upload || upload.passwordProtected) return null
    const abs = upload.links?.absolute?.download
    return abs ?? new URL(downloadUrl(upload.token), window.location.origin).toString()
  }, [upload])

  if (!upload) {
    return (
      <div className="flex items-center justify-center gap-2 rounded-2xl border border-dashed border-line-strong px-6 py-6 text-sm text-fg-muted">
        <Link2 className="h-4 w-4" aria-hidden="true" />
        Upload a file to see shareable links here.
      </div>
    )
  }

  const expiresMs = new Date(upload.expiresAt).getTime()
  const title = shareTitle(upload.files)
  const first = upload.files[0]
  const multiple = upload.files.length > 1

  return (
    <Card ref={cardRef} className="scroll-mt-6 space-y-6" aria-label="Share your file">
      <div className="flex items-start gap-4">
        <div className="relative shrink-0">
          <FilePreview file={localFileFor(localFiles, first)} name={first.originalName} mimeType={first.mimeType} size="lg" />
          {multiple && (
            <span className="absolute -bottom-1.5 -right-1.5 rounded-full bg-brand-600 px-1.5 py-0.5 text-[10px] font-bold text-white ring-2 ring-surface">
              {upload.files.length}
            </span>
          )}
        </div>
        <div className="min-w-0 flex-1">
          <p className="flex items-center gap-1.5 text-sm font-medium text-emerald-600 dark:text-emerald-400">
            <CircleCheck className="h-4 w-4" aria-hidden="true" />
            Your link is ready
          </p>
          <h2 className="mt-0.5 truncate text-lg font-semibold text-fg" title={title}>
            {title}
          </h2>
          <div className="mt-2 flex flex-wrap items-center gap-2">
            <Badge icon={Clock} tone="accent" title={`Expires ${formatDate(upload.expiresAt)}`}>
              {timeLeftLabel(expiresMs - now)}
            </Badge>
            <Badge icon={Download}>
              {upload.maxDownloads} download{upload.maxDownloads === 1 ? '' : 's'}
              {multiple ? ' per file' : ''}
            </Badge>
            {upload.passwordProtected && <Badge icon={Lock}>Password</Badge>}
            <span className="text-xs text-fg-muted">{formatBytes(upload.totalSize)}</span>
          </div>
        </div>
      </div>

      {multiple && (
        <ul className="divide-y divide-line rounded-xl ring-1 ring-inset ring-line" aria-label="Files in this link">
          {upload.files.map((f) => (
            <li key={f.id} className="flex items-center gap-3 px-3 py-2">
              <FilePreview file={localFileFor(localFiles, f)} name={f.originalName} mimeType={f.mimeType} />
              <span className="min-w-0 flex-1 truncate text-sm text-fg" title={f.originalName}>
                {f.originalName}
              </span>
              <span className="shrink-0 text-xs text-fg-muted">{formatBytes(f.size)}</span>
            </li>
          ))}
        </ul>
      )}

      {upload.passwordProtected && (
        <p className="flex items-start gap-2 rounded-lg bg-amber-50 dark:bg-amber-500/10 px-3 py-2 text-sm text-amber-800 dark:text-amber-300 ring-1 ring-inset ring-amber-200 dark:ring-amber-500/30">
          <Lock className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
          Password protected: share the password separately, not in the same message as the link.
        </p>
      )}

      <div className="space-y-4">
        <LinkRow label="Share link" value={shareUrl}>
          <CopyButton value={shareUrl} what="share link" />
          <Button
            variant="secondary"
            size="sm"
            onClick={() => setShowQr((v) => !v)}
            aria-expanded={showQr}
            aria-controls="qr-panel"
          >
            <QrIcon className="h-4 w-4" aria-hidden="true" />
            {showQr ? 'Hide QR' : 'Show QR'}
          </Button>
        </LinkRow>

        {showQr && (
          <div
            id="qr-panel"
            ref={qrPanelRef}
            className="flex scroll-mb-6 flex-col items-center gap-2 rounded-xl bg-surface-muted p-5 text-center ring-1 ring-inset ring-line"
          >
            {/* Scroll once the QR image has actually rendered, so the whole panel ends up visible. */}
            <QrCode value={shareUrl} onLoad={() => scrollIntoViewGently(qrPanelRef.current)} />
            <p className="text-xs text-fg-muted">Scan to open the link on a phone.</p>
            {isLocalhost() && (
              <p className="max-w-sm text-xs text-amber-700 dark:text-amber-300">
                This link uses “localhost”, which only works on this computer. Phones can scan it once TempLink runs on a
                real address (deployed, or opened via this PC’s network IP).
              </p>
            )}
          </div>
        )}

        {directDownload && (
          <LinkRow label={multiple ? 'Direct download (zip of all files)' : 'Direct download'} value={directDownload}>
            <CopyButton value={directDownload} what="direct download link" />
          </LinkRow>
        )}
      </div>

      <div className="flex flex-col gap-4 border-t border-line pt-5 sm:flex-row sm:items-start sm:justify-between">
        <Link to={`/${upload.token}`} className={buttonClasses('ghost', 'sm', '-ml-3 self-start')}>
          <ExternalLink className="h-4 w-4" aria-hidden="true" />
          Open download page
        </Link>
        {/* Links saved before this feature existed have no delete key. */}
        {upload.deleteKey && (
          <DeleteSection
            token={upload.token}
            deleteKey={upload.deleteKey}
            onDeleted={() => onDeleted?.(title)}
          />
        )}
      </div>
    </Card>
  )
}

function LinkRow({ label, value, children }: { label: string; value: string; children: ReactNode }) {
  return (
    <div className="space-y-1.5">
      <div className={labelClasses}>{label}</div>
      <div className="flex flex-col gap-2 sm:flex-row sm:items-center">
        <a
          href={value}
          title={value}
          className="min-w-0 flex-1 truncate rounded-lg bg-surface-muted px-3 py-2 font-mono text-sm text-brand-700 dark:text-brand-300 ring-1 ring-inset ring-line hover:bg-hover"
        >
          {value}
        </a>
        <div className="flex shrink-0 gap-2">{children}</div>
      </div>
    </div>
  )
}

function CopyButton({ value, what }: { value: string; what: string }) {
  const [copied, setCopied] = useState(false)
  const timer = useRef<number | undefined>(undefined)
  useEffect(() => () => window.clearTimeout(timer.current), [])

  async function copy() {
    try {
      await navigator.clipboard.writeText(value)
      setCopied(true)
      window.clearTimeout(timer.current)
      timer.current = window.setTimeout(() => setCopied(false), 2000)
    } catch (error) {
      console.error('Copy failed', error)
    }
  }

  return (
    <Button variant="secondary" size="sm" onClick={copy} aria-label={`${copied ? "Copied" : "Copy"} ${what}`}>
      {copied ? (
        <Check className="h-4 w-4 text-emerald-600 dark:text-emerald-400" aria-hidden="true" />
      ) : (
        <Copy className="h-4 w-4" aria-hidden="true" />
      )}
      {copied ? 'Copied' : 'Copy'}
    </Button>
  )
}

function Badge({
  icon: Icon,
  tone = 'neutral',
  title,
  children,
}: {
  icon: LucideIcon
  tone?: 'neutral' | 'accent'
  title?: string
  children: ReactNode
}) {
  const colors = tone === 'accent' ? 'bg-accent-50 dark:bg-accent-500/10 text-accent-800 dark:text-accent-300 ring-accent-200 dark:ring-accent-500/30' : 'bg-hover text-fg-soft ring-line'
  return (
    <span title={title} className={`inline-flex items-center gap-1 rounded-full px-2.5 py-0.5 text-xs font-medium ring-1 ring-inset ${colors}`}>
      <Icon className="h-3.5 w-3.5" aria-hidden="true" />
      {children}
    </span>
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
    <div className="space-y-2 sm:max-w-xs sm:text-right">
      {confirming ? (
        <div className="space-y-3 rounded-xl bg-red-50 dark:bg-red-500/10 p-3 text-left ring-1 ring-inset ring-red-200 dark:ring-red-500/30">
          <p className="text-sm text-red-800 dark:text-red-300">Delete permanently? The link stops working for everyone.</p>
          <div className="flex gap-2">
            <Button variant="danger" size="sm" loading={deleting} onClick={handleDelete}>
              {deleting ? 'Deleting…' : 'Yes, delete'}
            </Button>
            <Button variant="secondary" size="sm" disabled={deleting} onClick={() => setConfirming(false)}>
              Cancel
            </Button>
          </div>
        </div>
      ) : (
        <Button variant="danger-ghost" size="sm" onClick={() => setConfirming(true)} className="-ml-3 sm:-mr-3 sm:ml-0">
          <Trash2 className="h-4 w-4" aria-hidden="true" />
          Delete this file now
        </Button>
      )}
      {error && (
        <p className="text-sm text-red-600 dark:text-red-400" role="alert">
          {errorMessage(error)}
        </p>
      )}
      <p className={hintClasses}>Only this browser has the secret delete key.</p>
    </div>
  )
}
