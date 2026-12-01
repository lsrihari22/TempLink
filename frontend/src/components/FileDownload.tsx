import { useCallback, useEffect, useState } from 'react'
import type { FormEvent, ReactNode } from 'react'
import { Link, useParams } from 'react-router-dom'
import { Download, Hourglass, LoaderCircle, RotateCcw, Trash2, TriangleAlert } from 'lucide-react'
import type { LucideIcon } from 'lucide-react'

import type { FileInfoData } from '@templink/shared/types'
import { downloadUrl, getInfo, unlock } from '../services/api'
import { errorMessage, type UiError } from '../utils/errors'
import { formatBytes, formatDate, formatTimeLeft } from '../utils/format'
import { useNow } from '../hooks/useNow'
import FilePreview from './FilePreview'
import Button from './ui/Button'
import Card from './ui/Card'
import { buttonClasses, inputClasses } from './ui/styles'

const TOKEN_REGEX = /^[a-f0-9]{20}$/i

type InfoState =
  | { status: 'loading' }
  | { status: 'success'; data: FileInfoData }
  | { status: 'error'; error: UiError }

type Unlocked = { ticket: string; expiresAt: number; file: FileInfoData }

export default function FileDownload() {
  const token = useParams<{ token: string }>().token?.trim() ?? ''
  const validToken = TOKEN_REGEX.test(token)

  const [info, setInfo] = useState<InfoState>({ status: 'loading' })
  const [unlocked, setUnlocked] = useState<Unlocked | null>(null)
  const [password, setPassword] = useState('')
  const [unlocking, setUnlocking] = useState(false)
  const [unlockError, setUnlockError] = useState<UiError | null>(null)
  const now = useNow(1000)

  const fetchInfo = useCallback(() => {
    if (!validToken) return () => {}
    let cancelled = false
    getInfo(token)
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
    setInfo({ status: 'loading' })
    setUnlocked(null)
    setPassword('')
    setUnlockError(null)
    return fetchInfo()
  }, [fetchInfo])

  // When the countdown reaches zero, ask the server again so the page switches to "expired".
  // (Runs once per false -> true change, so it can't loop.)
  const expiresAtMs = info.status === 'success' ? new Date(info.data.expiresAt).getTime() : null
  const expired = expiresAtMs !== null && expiresAtMs <= now
  useEffect(() => {
    if (expired) return fetchInfo()
  }, [expired, fetchInfo])

  async function handleUnlock(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (unlocking || !password) return
    setUnlocking(true)
    setUnlockError(null)
    try {
      const res = await unlock(token, password)
      if ('error' in res) {
        setUnlockError(res.error)
        // The file may have expired / been used up while the form was open.
        if (res.error.code !== 'INVALID_PASSWORD' && res.error.code !== 'RATE_LIMITED') {
          setInfo({ status: 'error', error: res.error })
        }
      } else {
        setUnlocked({ ticket: res.data.ticket, expiresAt: new Date(res.data.ticketExpiresAt).getTime(), file: res.data.file })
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
  const details = ticketValid ? unlocked.file : info.data
  const timeLeft = formatTimeLeft(new Date(details.expiresAt).getTime() - now)

  // Locked: ask for the password first.
  if (details.passwordProtected && !ticketValid) {
    return (
      <Card className="mx-auto max-w-xl space-y-6">
        <div className="flex items-start gap-4">
          <FilePreview locked size="lg" />
          <div>
            <p className="text-sm font-medium text-brand-600 dark:text-brand-400">Protected file</p>
            <h1 className="text-2xl font-semibold tracking-tight text-fg">Password required</h1>
            <p className="mt-1 text-sm text-fg-muted">
              Enter the password the sender gave you. {info.data.remainingDownloads} of {info.data.maxDownloads} downloads
              left · expires in {timeLeft}.
            </p>
          </div>
        </div>
        {unlocked && (
          <p className="rounded-lg bg-amber-50 dark:bg-amber-500/10 px-3 py-2 text-sm text-amber-800 dark:text-amber-300 ring-1 ring-inset ring-amber-200 dark:ring-amber-500/30">
            Your unlock expired. Enter the password again.
          </p>
        )}
        <form className="space-y-3" onSubmit={handleUnlock}>
          <div className="flex flex-col gap-2 sm:flex-row">
            <input
              type="password"
              autoComplete="off"
              autoFocus
              className={inputClasses}
              placeholder="Password"
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              aria-label="Password"
            />
            <Button type="submit" disabled={!password} loading={unlocking} className="sm:w-32">
              {unlocking ? 'Checking…' : 'Unlock'}
            </Button>
          </div>
          {unlockError && (
            <p className="text-sm text-red-600 dark:text-red-400" role="alert">
              {errorMessage(unlockError)}
            </p>
          )}
        </form>
      </Card>
    )
  }

  const href = downloadUrl(token, ticketValid ? unlocked.ticket : undefined)

  return (
    <Card className="mx-auto max-w-xl space-y-6">
      <div className="flex items-start gap-4">
        <FilePreview name={details.originalName} mimeType={details.mimeType} size="lg" />
        <div className="min-w-0">
          <p className="text-sm font-medium text-brand-600 dark:text-brand-400">Someone shared a file with you</p>
          <h1 className="truncate text-2xl font-semibold tracking-tight text-fg" title={details.originalName ?? ''}>
            {details.originalName}
          </h1>
        </div>
      </div>

      <dl className="grid grid-cols-3 gap-3">
        <Stat label="Size" value={formatBytes(details.size)} />
        <Stat label="Expires in" value={timeLeft} hint={formatDate(details.expiresAt)} />
        <Stat label="Downloads left" value={`${info.data.remainingDownloads} of ${info.data.maxDownloads}`} />
      </dl>

      <div className="space-y-2">
        <a
          className={buttonClasses('primary', 'lg', 'w-full')}
          href={href}
          // Refresh the remaining count shortly after the browser starts the download.
          onClick={() => window.setTimeout(fetchInfo, 1500)}
        >
          <Download className="h-5 w-5" aria-hidden="true" />
          Download file
        </a>
        {ticketValid && (
          <p className="text-center text-xs text-fg-muted">
            Unlocked for {formatTimeLeft(unlocked.expiresAt - now)}, then the password is needed again.
          </p>
        )}
      </div>

      <p className="border-t border-line pt-5 text-center text-sm text-fg-muted">
        Want to share something yourself?{' '}
        <Link className="font-medium text-brand-600 dark:text-brand-400 hover:underline" to="/">
          Upload a file
        </Link>
      </p>
    </Card>
  )
}

function Stat({ label, value, hint }: { label: string; value: string; hint?: string }) {
  return (
    <div className="rounded-xl bg-surface-muted px-3 py-3 ring-1 ring-inset ring-line" title={hint}>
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
  tone: 'red' | 'slate'
  title: string
  children: ReactNode
}) {
  const iconColors = tone === 'red' ? 'bg-red-50 dark:bg-red-500/10 text-red-600 dark:text-red-400' : 'bg-hover text-fg-muted'
  return (
    <Card className="mx-auto max-w-xl text-center">
      <span className={`mx-auto flex h-12 w-12 items-center justify-center rounded-full ${iconColors}`}>
        <Icon className="h-6 w-6" aria-hidden="true" />
      </span>
      <h1 className="mt-4 text-lg font-semibold text-fg">{title}</h1>
      <div className="mt-1 text-sm text-fg-muted">{children}</div>
      <Link to="/" className={buttonClasses('ghost', 'sm', 'mt-4')}>
        Upload a file
      </Link>
    </Card>
  )
}
