import { useCallback, useEffect, useRef, useState } from 'react'
import type { FormEvent, ReactNode } from 'react'
import { Link, useParams } from 'react-router-dom'
import { Download, FileArchive, Flame, Hourglass, LoaderCircle, RotateCcw, Trash2, TriangleAlert } from 'lucide-react'
import type { LucideIcon } from 'lucide-react'

import type { FileInfoData, FileInfoItem } from '@templink/shared/types'
import { downloadUrl, fileDownloadUrl, getInfo, thumbnailUrl, unlock } from '../services/api'
import { errorMessage, type UiError } from '../utils/errors'
import { formatBytes, formatDate, formatTimeLeft } from '../utils/format'
import { shareTitle } from '../utils/share'
import { useNow } from '../hooks/useNow'
import FilePreview from './FilePreview'
import DownloadsLeft from './DownloadsLeft'
import PasswordInput from './PasswordInput'
import Button from './ui/Button'
import Card from './ui/Card'
import { buttonClasses } from './ui/styles'

const TOKEN_REGEX = /^[a-f0-9]{20}$/i

type InfoState =
  | { status: 'loading' }
  | { status: 'success'; data: FileInfoData }
  | { status: 'error'; error: UiError }

type Unlocked = { ticket: string; expiresAt: number; share: FileInfoData }

export default function FileDownload() {
  const token = useParams<{ token: string }>().token?.trim() ?? ''
  const validToken = TOKEN_REGEX.test(token)

  const [info, setInfo] = useState<InfoState>({ status: 'loading' })
  const [unlocked, setUnlocked] = useState<Unlocked | null>(null)
  const [password, setPassword] = useState('')
  const [unlocking, setUnlocking] = useState(false)
  const [unlockError, setUnlockError] = useState<UiError | null>(null)
  // This visitor clicked a download here: if the link then reports "burned", it was *their* download.
  const [downloadedHere, setDownloadedHere] = useState(false)
  const now = useNow(1000)
  // The unlock ticket, if any: sent with /info so a password-protected share shows fresh file details.
  const ticketRef = useRef<string | undefined>(undefined)

  const fetchInfo = useCallback(() => {
    if (!validToken) return () => {}
    let cancelled = false
    getInfo(token, ticketRef.current)
      .then((res) => {
        if (cancelled) return
        setInfo('error' in res ? { status: 'error', error: res.error } : { status: 'success', data: res.data })
      })
      .catch(() => {
        if (!cancelled) setInfo({ status: 'error', error: { code: 'NETWORK', message: 'Network error' } })
      })
    return () => {
      cancelled = true
    }
  }, [token, validToken])

  useEffect(() => {
    ticketRef.current = undefined
    setInfo({ status: 'loading' })
    setUnlocked(null)
    setPassword('')
    setUnlockError(null)
    setDownloadedHere(false)
    return fetchInfo()
  }, [fetchInfo])

  // When the countdown reaches zero, ask the server again so the page switches to "expired".
  // (Runs once per false -> true change, so it can't loop.)
  const expiresAtMs = info.status === 'success' ? new Date(info.data.expiresAt).getTime() : null
  const expired = expiresAtMs !== null && expiresAtMs <= now
  useEffect(() => {
    if (expired) return fetchInfo()
  }, [expired, fetchInfo])

  /** After a download starts, refresh the counts shortly afterwards. */
  const refreshSoon = () => {
    setDownloadedHere(true)
    window.setTimeout(fetchInfo, 1500)
  }

  async function handleUnlock(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (unlocking || !password) return
    setUnlocking(true)
    setUnlockError(null)
    try {
      const res = await unlock(token, password)
      if ('error' in res) {
        setUnlockError(res.error)
        // The share may have expired / been used up while the form was open.
        if (res.error.code !== 'INVALID_PASSWORD' && res.error.code !== 'RATE_LIMITED') {
          setInfo({ status: 'error', error: res.error })
        }
      } else {
        ticketRef.current = res.data.ticket // later /info calls show the full details again
        setUnlocked({ ticket: res.data.ticket, expiresAt: new Date(res.data.ticketExpiresAt).getTime(), share: res.data.share })
        setPassword('')
      }
    } catch {
      setUnlockError({ code: 'NETWORK', message: 'Network error' })
    } finally {
      setUnlocking(false)
    }
  }

  if (!validToken) {
    return (
      <StatusCard icon={TriangleAlert} tone="red" title="Invalid link">
        <p>Check that you copied the whole link.</p>
      </StatusCard>
    )
  }

  if (info.status === 'loading') {
    return (
      <Card className="mx-auto flex max-w-xl items-center justify-center gap-3 text-sm text-fg-muted">
        <LoaderCircle className="h-5 w-5 animate-spin text-brand-600 dark:text-brand-400" aria-hidden="true" />
        Loading file details…
      </Card>
    )
  }

  if (info.status === 'error') {
    const code = info.error.code
    if (code === 'BURNED') {
      return downloadedHere ? (
        <StatusCard icon={Flame} tone="orange" title="Downloaded – the link has burned">
          <p>Your download has started. TempLink has deleted the files and this link no longer works, so keep your copy safe.</p>
        </StatusCard>
      ) : (
        <StatusCard icon={Flame} tone="orange" title="This link has burned">
          <p>{errorMessage(info.error)}</p>
        </StatusCard>
      )
    }
    const retryable = code === 'NETWORK' || code === 'INTERNAL' || code === 'RATE_LIMITED'
    const icon = code === 'EXPIRED' ? Hourglass : code === 'DELETED' || code === 'LIMIT_REACHED' ? Trash2 : TriangleAlert
    return (
      <StatusCard icon={icon} tone={retryable ? 'red' : 'slate'} title="Unable to load file">
        <p>{errorMessage(info.error)}</p>
        {retryable && (
          <Button
            variant="secondary"
            className="mt-4"
            onClick={() => {
              setInfo({ status: 'loading' })
              fetchInfo()
            }}
          >
            <RotateCcw className="h-4 w-4" aria-hidden="true" />
            Retry
          </Button>
        )}
      </StatusCard>
    )
  }

  const ticketValid = unlocked !== null && unlocked.expiresAt > now
  // Prefer the latest /info answer (fresh counts); it has the file details once a valid ticket is sent.
  const details = ticketValid && info.data.files.length === 0 ? unlocked.share : info.data
  const timeLeft = formatTimeLeft(new Date(details.expiresAt).getTime() - now)

  // Locked: ask for the password first.
  if (details.passwordProtected && !ticketValid) {
    const count = info.data.fileCount
    return (
      <Card accent className="mx-auto max-w-xl space-y-6">
        <div className="flex items-start gap-4">
          <FilePreview locked size="lg" />
          <div>
            <p className="text-sm font-medium text-brand-600 dark:text-brand-400">
              {info.data.senderName ? `${info.data.senderName} sent you ` : ''}
              {info.data.senderName ? (count === 1 ? 'a protected file' : `${count} protected files`) : `Protected ${count === 1 ? 'file' : `· ${count} files`}`}
            </p>
            <h1 className="text-2xl font-semibold tracking-tight text-fg">Password required</h1>
            <p className="mt-1 text-sm text-fg-muted">
              Enter the password {info.data.senderName ?? 'the sender'} gave you. Expires in {timeLeft}.
            </p>
          </div>
        </div>
        {info.data.burnAfterReading && <BurnNotice multiple={count > 1} />}
        {unlocked && (
          <p className="rounded-lg bg-amber-50 px-3 py-2 text-sm text-amber-800 ring-1 ring-inset ring-amber-200 dark:bg-amber-500/10 dark:text-amber-300 dark:ring-amber-500/30">
            Your unlock expired. Enter the password again.
          </p>
        )}
        <form className="space-y-3" onSubmit={handleUnlock}>
          <div className="flex flex-col gap-2 sm:flex-row">
            <div className="flex-1">
              <PasswordInput
                autoComplete="off"
                autoFocus
                placeholder="Password"
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                aria-label="Password"
              />
            </div>
            <Button type="submit" disabled={!password} loading={unlocking} className="sm:w-32">
              {unlocking ? 'Checking…' : 'Unlock'}
            </Button>
          </div>
          {unlockError && (
            <p className="text-sm text-red-700 dark:text-red-400" role="alert">
              {errorMessage(unlockError)}
            </p>
          )}
        </form>
      </Card>
    )
  }

  const ticket = ticketValid ? unlocked.ticket : undefined
  const files = details.files
  const multiple = files.length > 1
  const title = shareTitle(files)
  const anyLeft = files.some((f) => f.remainingDownloads > 0)
  const burn = details.burnAfterReading

  return (
    <Card accent className="mx-auto max-w-xl space-y-6">
      <div className="flex items-start gap-4">
        {multiple ? (
          <span className="flex h-16 w-16 shrink-0 items-center justify-center rounded-xl bg-brand-50 text-brand-600 ring-1 ring-line dark:bg-brand-500/10 dark:text-brand-400">
            <FileArchive className="h-7 w-7" aria-hidden="true" />
          </span>
        ) : (
          <FilePreview name={files[0].originalName} mimeType={files[0].mimeType} size="lg" />
        )}
        <div className="min-w-0">
          <p className="text-sm font-medium text-brand-600 dark:text-brand-400">
            {details.senderName ?? 'Someone'} shared {multiple ? `${files.length} files` : 'a file'} with you
          </p>
          <h1 className="truncate text-2xl font-semibold tracking-tight text-fg" title={title}>
            {title}
          </h1>
        </div>
      </div>

      {burn && <BurnNotice multiple={multiple} />}

      {!multiple && files[0].hasPreview && (
        <BigPreview src={thumbnailUrl(token, files[0].id, ticket)} name={files[0].originalName} />
      )}

      {/* One file with a note from the sender: show it prominently, as a quote. */}
      {!multiple && files[0].description && (
        <blockquote className="whitespace-pre-line rounded-xl border-l-4 border-brand-500 bg-surface-muted px-4 py-3 text-sm text-fg-soft">
          {files[0].description}
        </blockquote>
      )}

      {/* Phones: size + expiry side by side, "Files" on its own full-width row (it's the longest text). */}
      <dl className={`grid gap-3 ${multiple ? 'grid-cols-2 sm:grid-cols-3' : 'grid-cols-2'}`}>
        <Stat label={multiple ? 'Total size' : 'Size'} value={formatBytes(details.totalSize)} />
        <Stat label="Expires in" value={timeLeft} hint={formatDate(details.expiresAt)} />
        {multiple && (
          <Stat
            className="col-span-2 sm:col-span-1"
            label="Files"
            value={
              burn
                ? `${files.length} · one download`
                : `${files.length} · ${details.maxDownloads} download${details.maxDownloads === 1 ? '' : 's'} each`
            }
          />
        )}
      </dl>

      <div className="space-y-2">
        {anyLeft ? (
          // One file: how many downloads are left sits right next to the button that uses one up.
          // Side by side when both fit; when the meter is long (e.g. 10 dots) they wrap into two full-width rows.
          <div className="flex flex-wrap items-stretch gap-3">
            {!multiple && !burn && (
              <div className="flex grow basis-auto">
                <DownloadsLeft left={files[0].remainingDownloads} max={details.maxDownloads} size="md" />
              </div>
            )}
            <a
              className={buttonClasses('primary', 'lg', 'grow basis-52 whitespace-nowrap')}
              href={downloadUrl(token, ticket)}
              onClick={refreshSoon}
            >
              <Download className="h-5 w-5" aria-hidden="true" />
              {multiple ? 'Download all (.zip)' : 'Download file'}
            </a>
          </div>
        ) : (
          <p className="rounded-lg bg-surface-muted px-3 py-3 text-center text-sm text-fg-muted ring-1 ring-inset ring-line">
            All downloads have been used.
          </p>
        )}
        {multiple && anyLeft && files.some((f) => f.remainingDownloads === 0) && (
          <p className="text-center text-xs text-fg-muted">The zip contains only the files that still have downloads left.</p>
        )}
        {ticketValid && (
          <p className="text-center text-xs text-fg-muted">
            Unlocked for {formatTimeLeft(unlocked.expiresAt - now)}, then the password is needed again.
          </p>
        )}
      </div>

      {multiple && (
        <ul className="divide-y divide-line rounded-xl ring-1 ring-inset ring-line" aria-label="Files">
          {files.map((f) => (
            <FileRow
              key={f.id}
              file={f}
              max={details.maxDownloads}
              href={fileDownloadUrl(token, f.id, ticket)}
              previewUrl={f.hasPreview ? thumbnailUrl(token, f.id, ticket) : null}
              onDownload={refreshSoon}
              // Burn after reading: one download of everything – no per-file buttons.
              downloadable={!burn}
            />
          ))}
        </ul>
      )}

      <p className="border-t border-line pt-5 text-center text-sm text-fg-muted">
        Want to share something yourself?{' '}
        <Link className="font-medium text-brand-600 hover:underline dark:text-brand-400" to="/">
          Upload files
        </Link>
      </p>
    </Card>
  )
}

type FileRowProps = {
  file: FileInfoItem
  max: number
  href: string
  previewUrl: string | null
  onDownload: () => void
  downloadable: boolean
}

function FileRow({ file, max, href, previewUrl, onDownload, downloadable }: FileRowProps) {
  const left = file.remainingDownloads
  return (
    <li className="flex flex-wrap items-center gap-3 px-3 py-2.5">
      <FilePreview name={file.originalName} mimeType={file.mimeType} previewUrl={previewUrl} />
      <div className="min-w-0 flex-1">
        <p className="truncate text-sm font-medium text-fg" title={file.originalName}>
          {file.originalName}
        </p>
        <p className="text-xs text-fg-muted">{formatBytes(file.size)}</p>
        {file.description && <p className="mt-1 whitespace-pre-line text-sm text-fg-soft">{file.description}</p>}
      </div>
      {/* Downloads left, right next to the button that uses one up. */}
      {downloadable && (
        <div className="ml-auto flex items-center gap-2">
          <DownloadsLeft left={left} max={max} />
          {left > 0 && (
            // aria-label: screen readers hear "Download notes.txt", not just "Download" ×N.
            <a className={buttonClasses('secondary', 'sm')} href={href} onClick={onDownload} aria-label={`Download ${file.originalName}`}>
              <Download className="h-4 w-4" aria-hidden="true" />
              Download
            </a>
          )}
        </div>
      )}
    </li>
  )
}

/** Large preview of a single file (a small picture made by the uploader's browser – not the file itself). */
function BigPreview({ src, name }: { src: string; name: string }) {
  const [failed, setFailed] = useState(false)
  if (failed) return null // e.g. the preview stopped being available: the page works without it
  return (
    <figure className="overflow-hidden rounded-xl bg-surface-muted ring-1 ring-inset ring-line">
      <img
        src={src}
        alt={`Preview of ${name}`}
        onError={() => setFailed(true)}
        className="mx-auto max-h-80 w-auto object-contain"
      />
    </figure>
  )
}

function BurnNotice({ multiple }: { multiple: boolean }) {
  return (
    <p className="flex items-start gap-2.5 rounded-xl bg-orange-50 px-4 py-3 text-sm text-orange-900 ring-1 ring-inset ring-orange-200 dark:bg-orange-500/10 dark:text-orange-200 dark:ring-orange-500/30">
      <Flame className="mt-0.5 h-4 w-4 shrink-0 text-orange-600 dark:text-orange-400" aria-hidden="true" />
      <span>
        <strong className="font-semibold">Burn after reading.</strong> This can be downloaded only once
        {multiple ? ', all files together' : ''}. Right after that, the link and the {multiple ? 'files' : 'file'} are deleted
        for good, so save {multiple ? 'them' : 'it'} somewhere safe.
      </span>
    </p>
  )
}

function Stat({ label, value, hint, className = '' }: { label: string; value: string; hint?: string; className?: string }) {
  return (
    <div className={`rounded-xl bg-surface-muted px-3 py-3 ring-1 ring-inset ring-line ${className}`} title={hint}>
      <dt className="text-xs font-medium text-fg-muted">{label}</dt>
      <dd className="mt-1 truncate text-sm font-semibold tabular-nums text-fg">{value}</dd>
    </div>
  )
}

function StatusCard({
  icon: Icon,
  tone,
  title,
  children,
}: {
  icon: LucideIcon
  tone: 'red' | 'slate' | 'orange'
  title: string
  children: ReactNode
}) {
  const iconColors = {
    red: 'bg-red-50 text-red-600 dark:bg-red-500/10 dark:text-red-400',
    orange: 'bg-orange-50 text-orange-600 dark:bg-orange-500/10 dark:text-orange-400',
    slate: 'bg-hover text-fg-muted',
  }[tone]
  return (
    <Card className="mx-auto max-w-xl text-center">
      <span className={`mx-auto flex h-12 w-12 items-center justify-center rounded-full ${iconColors}`}>
        <Icon className="h-6 w-6" aria-hidden="true" />
      </span>
      <h1 className="mt-4 text-lg font-semibold text-fg">{title}</h1>
      <div className="mt-1 text-sm text-fg-muted">{children}</div>
      <Link to="/" className={buttonClasses('ghost', 'sm', 'mt-4')}>
        Upload files
      </Link>
    </Card>
  )
}
