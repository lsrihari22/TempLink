import { useCallback, useEffect, useState } from 'react'
import type { FormEvent, ReactNode } from 'react'
import { Link, useParams } from 'react-router-dom'

import type { FileInfoData } from '@templink/shared/types'
import { downloadUrl, getInfo, unlock } from '../services/api'
import { errorMessage, type UiError } from '../utils/errors'
import { formatBytes, formatDate, formatTimeLeft } from '../utils/format'
import { useNow } from '../hooks/useNow'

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

  if (!validToken) return <Shell><p>Invalid link.</p></Shell>

  if (info.status === 'loading') return <Shell><p>Loading file details…</p></Shell>

  if (info.status === 'error') {
    return (
      <Shell>
        <div className="text-lg font-semibold">Unable to load file</div>
        <p className="text-sm text-gray-500">{errorMessage(info.error)}</p>
        {(info.error.code === 'NETWORK' || info.error.code === 'INTERNAL' || info.error.code === 'RATE_LIMITED') && (
          <button
            className="rounded border border-gray-300 px-3 py-1.5 text-sm hover:bg-gray-100"
            onClick={() => {
              setInfo({ status: 'loading' })
              fetchInfo()
            }}
            type="button"
          >
            Retry
          </button>
        )}
        <Link className="block text-blue-600 underline" to="/">
          Upload a file
        </Link>
      </Shell>
    )
  }

  const ticketValid = unlocked !== null && unlocked.expiresAt > now
  const details = ticketValid ? unlocked.file : info.data

  // Locked: ask for the password first.
  if (details.passwordProtected && !ticketValid) {
    return (
      <Shell>
        <h2 className="text-2xl font-semibold">Password required</h2>
        <p className="text-sm text-gray-500">
          This file is protected. {info.data.remainingDownloads} of {info.data.maxDownloads} downloads left, expires{' '}
          {formatDate(info.data.expiresAt)} ({formatTimeLeft(new Date(info.data.expiresAt).getTime() - now)} left).
        </p>
        {unlocked && <p className="text-sm text-amber-600">Your unlock expired. Enter the password again.</p>}
        <form className="space-y-3" onSubmit={handleUnlock}>
          <input
            type="password"
            autoComplete="off"
            autoFocus
            className="w-full rounded border border-gray-300 px-3 py-2"
            placeholder="Password"
            value={password}
            onChange={(e) => setPassword(e.target.value)}
            aria-label="Password"
          />
          {unlockError && (
            <p className="text-sm text-red-600" role="alert">
              {errorMessage(unlockError)}
            </p>
          )}
          <button
            type="submit"
            disabled={unlocking || !password}
            className="rounded bg-blue-600 px-4 py-2 text-white hover:bg-blue-700 disabled:cursor-not-allowed disabled:bg-blue-300"
          >
            {unlocking ? 'Checking…' : 'Unlock'}
          </button>
        </form>
      </Shell>
    )
  }

  const href = downloadUrl(token, ticketValid ? unlocked.ticket : undefined)

  return (
    <Shell>
      <div>
        <h2 className="text-2xl font-semibold">Download file</h2>
        <p className="text-sm text-gray-500">Token: {token}</p>
      </div>

      <div className="space-y-1 text-sm">
        <div>
          <span className="font-medium">Name:</span> {details.originalName}
        </div>
        <div>
          <span className="font-medium">Size:</span> {formatBytes(details.size)}
        </div>
        <div>
          <span className="font-medium">Expires:</span> {formatDate(details.expiresAt)}{' '}
          <span className="text-gray-500">(in {formatTimeLeft(new Date(details.expiresAt).getTime() - now)})</span>
        </div>
        <div>
          <span className="font-medium">Remaining downloads:</span> {info.data.remainingDownloads} of{' '}
          {info.data.maxDownloads}
        </div>
      </div>

      <a
        className="inline-flex items-center justify-center rounded bg-blue-600 px-4 py-2 text-white hover:bg-blue-700"
        href={href}
        // Refresh the remaining count shortly after the browser starts the download.
        onClick={() => window.setTimeout(fetchInfo, 1500)}
      >
        Download file
      </a>
      {ticketValid && (
        <p className="text-xs text-gray-500">
          Unlocked for {formatTimeLeft(unlocked.expiresAt - now)}, then the password is needed again.
        </p>
      )}

      <Link className="block text-sm text-blue-600 underline" to="/">
        Upload another file
      </Link>
    </Shell>
  )
}

function Shell({ children }: { children: ReactNode }) {
  return <div className="mx-auto max-w-xl space-y-4 rounded border border-gray-200 bg-white p-6 shadow-sm">{children}</div>
}
