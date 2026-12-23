import { useCallback, useEffect, useState, type FormEvent } from 'react'
import { Link } from 'react-router-dom'
import { Ban, CircleCheck, ExternalLink, Flag, KeyRound, LoaderCircle, LogOut, RotateCcw, TriangleAlert } from 'lucide-react'
import type { ReportedShare } from '@templink/shared/types'
import { dismissReportedShare, getReports, removeReportedShare } from '../services/api'
import { errorMessage, type UiError } from '../utils/errors'
import { formatBytes, formatDate } from '../utils/format'
import { reasonLabel } from '../utils/reports'
import PasswordInput from './PasswordInput'
import Button from './ui/Button'
import Card from './ui/Card'
import { buttonClasses, hintClasses, labelClasses } from './ui/styles'

const KEY_STORAGE = 'templink:admin-key'

type State =
  | { status: 'locked' }
  | { status: 'loading' }
  | { status: 'off' }
  | { status: 'ready'; shares: ReportedShare[] }
  | { status: 'error'; error: UiError }

const STATUS_LABEL: Record<ReportedShare['status'], string> = {
  active: 'Live',
  expired: 'Expired',
  deleted: 'Deleted by the uploader',
  exhausted: 'Used up',
  burned: 'Burned',
  removed: 'Removed, but some files may still be on the server',
  missing: 'The link has already ended',
}

export default function Admin() {
  const [adminKey, setAdminKey] = useState<string | null>(() => sessionStorage.getItem(KEY_STORAGE))
  const [typed, setTyped] = useState('')
  const [state, setState] = useState<State>(adminKey ? { status: 'loading' } : { status: 'locked' })
  const [loginError, setLoginError] = useState<UiError | null>(null)
  const [notice, setNotice] = useState<string | null>(null)
  const [warning, setWarning] = useState<string | null>(null)

  const signOut = useCallback(() => {
    sessionStorage.removeItem(KEY_STORAGE)
    setAdminKey(null)
    setWarning(null)
    setState({ status: 'locked' })
  }, [])

  const load = useCallback(
    async (key: string) => {
      setState({ status: 'loading' })
      try {
        const res = await getReports(key)
        if (!('error' in res)) {
          sessionStorage.setItem(KEY_STORAGE, key)
          setAdminKey(key)
          setLoginError(null)
          setState({ status: 'ready', shares: res.data.shares })
        } else if (res.error.code === 'NOT_FOUND') {
          setState({ status: 'off' })
        } else if (res.error.code === 'UNAUTHORIZED') {
          sessionStorage.removeItem(KEY_STORAGE)
          setAdminKey(null)
          setLoginError(res.error)
          setState({ status: 'locked' })
        } else {
          setState({ status: 'error', error: res.error })
        }
      } catch {
        setState({ status: 'error', error: { code: 'NETWORK', message: 'Network error' } })
      }
    },
    [],
  )

  const [initialKey] = useState(adminKey)
  useEffect(() => {
    if (initialKey) void load(initialKey)
  }, [initialKey, load])

  async function act(share: ReportedShare, action: 'remove' | 'dismiss') {
    if (!adminKey) return
    setNotice(null)
    setWarning(null)
    const request = action === 'remove' ? removeReportedShare(adminKey, share.token) : dismissReportedShare(adminKey, share.token)
    const body = await request.catch(() => null)
    const res = body && typeof body === 'object' ? body : { error: { code: 'NETWORK' as const, message: 'Network error' } }
    const setRemoved = () =>
      setState((s) =>
        s.status === 'ready'
          ? { ...s, shares: s.shares.map((x) => (x.token === share.token ? { ...x, status: 'removed' as const } : x)) }
          : s,
      )
    if ('error' in res) {
      if (res.error.code === 'UNAUTHORIZED') return signOut()
      if (res.error.code === 'REMOVED') setRemoved()
      setWarning(errorMessage(res.error))
      return
    }
    const failed = res.data.failedFiles ?? 0
    if (failed > 0) {
      setWarning(
        `Link ${share.token} no longer works, but ${failed} file${failed === 1 ? '' : 's'} could not be deleted from the server. Try again, and check the server log if it keeps failing.`,
      )
      setRemoved()
      return
    }
    setNotice(action === 'remove' ? `Link ${share.token} was removed and its files deleted.` : `Reports for ${share.token} were dismissed.`)
    setState((s) => (s.status === 'ready' ? { ...s, shares: s.shares.filter((x) => x.token !== share.token) } : s))
  }

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (typed) void load(typed.trim())
  }

  if (state.status === 'off') {
    return (
      <Card className="mx-auto max-w-xl text-center">
        <h1 className="text-lg font-semibold text-fg">The admin page is turned off</h1>
        <p className="mt-1 text-sm text-fg-muted">Set ADMIN_TOKEN (at least 32 characters) on the server to turn it on.</p>
      </Card>
    )
  }

  if (state.status === 'locked') {
    return (
      <Card accent className="mx-auto max-w-xl space-y-6">
        <div className="flex items-start gap-4">
          <span className="flex h-12 w-12 shrink-0 items-center justify-center rounded-xl bg-brand-50 text-brand-600 ring-1 ring-line dark:bg-brand-500/10 dark:text-brand-400">
            <KeyRound className="h-6 w-6" aria-hidden="true" />
          </span>
          <div>
            <h1 className="text-2xl font-semibold tracking-tight text-fg">Admin</h1>
            <p className="mt-1 text-sm text-fg-muted">Review reported links. Enter the admin key from the server settings.</p>
          </div>
        </div>
        <form className="space-y-3" onSubmit={submit}>
          <label htmlFor="admin-key" className={labelClasses}>
            Admin key
          </label>
          <div className="flex flex-col gap-2 sm:flex-row">
            <div className="flex-1">
              <PasswordInput id="admin-key" autoComplete="off" value={typed} onChange={(e) => setTyped(e.target.value)} />
            </div>
            <Button type="submit" disabled={!typed} className="sm:w-32">
              Sign in
            </Button>
          </div>
          <p className={hintClasses}>Kept in this browser tab only, until you sign out or close it.</p>
          {loginError && (
            <p className="text-sm text-red-700 dark:text-red-400" role="alert">
              {errorMessage(loginError)}
            </p>
          )}
        </form>
      </Card>
    )
  }

  return (
    <Card accent className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-2">
          <Flag className="h-5 w-5 text-fg-muted" aria-hidden="true" />
          <h1 className="text-2xl font-semibold tracking-tight text-fg">Reported links</h1>
        </div>
        <div className="flex gap-2">
          <Button variant="ghost" size="sm" onClick={() => {
              setWarning(null)
              if (adminKey) void load(adminKey)
            }}>
            <RotateCcw className="h-4 w-4" aria-hidden="true" />
            Refresh
          </Button>
          <Button variant="ghost" size="sm" onClick={signOut}>
            <LogOut className="h-4 w-4" aria-hidden="true" />
            Sign out
          </Button>
        </div>
      </div>

      {notice && (
        <p className="flex items-center gap-2 rounded-xl bg-emerald-50 px-4 py-3 text-sm text-emerald-800 ring-1 ring-inset ring-emerald-200 dark:bg-emerald-500/10 dark:text-emerald-300 dark:ring-emerald-500/30" role="status">
          <CircleCheck className="h-4 w-4 shrink-0" aria-hidden="true" />
          {notice}
        </p>
      )}

      {warning && (
        <p className="flex items-start gap-2 rounded-xl bg-red-50 px-4 py-3 text-sm text-red-800 ring-1 ring-inset ring-red-200 dark:bg-red-500/10 dark:text-red-300 dark:ring-red-500/30" role="alert">
          <TriangleAlert className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
          {warning}
        </p>
      )}

      {state.status === 'loading' && (
        <p className="flex items-center justify-center gap-3 text-sm text-fg-muted">
          <LoaderCircle className="h-5 w-5 animate-spin text-brand-600 dark:text-brand-400" aria-hidden="true" />
          Loading reports…
        </p>
      )}

      {state.status === 'error' && (
        <p className="text-sm text-red-700 dark:text-red-400" role="alert">
          {errorMessage(state.error)}
        </p>
      )}

      {state.status === 'ready' && state.shares.length === 0 && (
        <p className="rounded-lg bg-surface-muted px-3 py-6 text-center text-sm text-fg-muted ring-1 ring-inset ring-line">
          No open reports.
        </p>
      )}

      {state.status === 'ready' && state.shares.length > 0 && (
        <ul className="space-y-4" aria-label="Reported links">
          {state.shares.map((share) => (
            <ReportedRow key={share.token} share={share} onAct={(action) => act(share, action)} />
          ))}
        </ul>
      )}
    </Card>
  )
}

function ReportedRow({ share, onAct }: { share: ReportedShare; onAct: (action: 'remove' | 'dismiss') => Promise<void> }) {
  const [confirming, setConfirming] = useState(false)
  const [busy, setBusy] = useState<'remove' | 'dismiss' | null>(null)
  const count = share.reports.length

  async function run(action: 'remove' | 'dismiss') {
    setBusy(action)
    await onAct(action)
    setBusy(null)
    setConfirming(false)
  }

  const gone = share.status === 'missing'
  const removed = share.status === 'removed'
  const contents = gone
    ? `Link ${share.token}`
    : share.encrypted
    ? `${share.fileCount} encrypted file${share.fileCount === 1 ? '' : 's'} (names hidden)`
    : share.files.map((f) => f.name).join(', ')

  return (
    <li className="space-y-3 rounded-xl p-4 ring-1 ring-inset ring-line" aria-label={`Link ${share.token}`}>
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div className="min-w-0">
          <p className="truncate text-sm font-semibold text-fg" title={contents}>
            {contents}
          </p>
          <p className="mt-0.5 text-xs text-fg-muted">
            {STATUS_LABEL[share.status]}
            {gone ? ' · its files are deleted' : ` · ${formatBytes(share.totalSize)}`}
            {share.createdAt ? ` · created ${formatDate(share.createdAt)}` : ''}
            {share.passwordProtected ? ' · password' : ''}
            {share.burnAfterReading ? ' · burn after reading' : ''}
          </p>
        </div>
        <span className="rounded-full bg-red-50 px-2 py-0.5 text-xs font-medium text-red-700 ring-1 ring-inset ring-red-200 dark:bg-red-500/10 dark:text-red-300 dark:ring-red-500/30">
          {count} report{count === 1 ? '' : 's'}
        </span>
      </div>

      <ul className="space-y-2" aria-label="Reports">
        {share.reports.map((r) => (
          <li key={r.id} className="rounded-lg bg-surface-muted px-3 py-2 text-sm">
            <p className="font-medium text-fg-soft">{reasonLabel(r.reason)}</p>
            {r.details && <p className="mt-0.5 whitespace-pre-line text-fg-muted">{r.details}</p>}
            <p className="mt-0.5 text-xs text-fg-muted">{formatDate(r.createdAt)}</p>
          </li>
        ))}
      </ul>

      <div className="flex flex-wrap items-center justify-end gap-2">
        {share.status === 'active' && !share.encrypted && (
          <Link to={`/${share.token}`} target="_blank" rel="noreferrer" className={buttonClasses('ghost', 'sm', 'mr-auto')}>
            <ExternalLink className="h-4 w-4" aria-hidden="true" />
            Open link
          </Link>
        )}
        {confirming ? (
          <>
            <span className="text-sm text-fg-soft">
              {removed ? 'Try to delete the remaining files for good?' : 'Remove the link and delete its files for good?'}
            </span>
            <Button variant="ghost" size="sm" onClick={() => setConfirming(false)}>
              Cancel
            </Button>
            <Button variant="danger" size="sm" loading={busy === 'remove'} onClick={() => void run('remove')}>
              {removed ? 'Yes, delete' : 'Yes, remove'}
            </Button>
          </>
        ) : (
          <>
            {!removed && (
              <Button variant="secondary" size="sm" loading={busy === 'dismiss'} disabled={busy !== null} onClick={() => void run('dismiss')}>
                Dismiss reports
              </Button>
            )}
            {!gone && (
              <Button variant="danger" size="sm" disabled={busy !== null} onClick={() => setConfirming(true)}>
                <Ban className="h-4 w-4" aria-hidden="true" />
                {removed ? 'Delete files again' : 'Remove link'}
              </Button>
            )}
          </>
        )}
      </div>
    </li>
  )
}
