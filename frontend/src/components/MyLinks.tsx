import { useState } from 'react'
import { Link } from 'react-router-dom'
import { Copy, ExternalLink, History, Trash2, X } from 'lucide-react'
import type { ShareStatusItem, UploadData } from '@templink/shared/types'
import { useNow } from '../hooks/useNow'
import { useToast } from '../hooks/useToast'
import { copyText } from '../utils/clipboard'
import { useDeleteShare } from '../hooks/useDeleteShare'
import { errorMessage } from '../utils/errors'
import { formatTimeLeft } from '../utils/format'
import { shareTitle } from '../utils/share'
import FilePreview from './FilePreview'
import Button from './ui/Button'
import Card from './ui/Card'
import { buttonClasses } from './ui/styles'

type MyLinksProps = {
  entries: UploadData[]
  statuses: Record<string, ShareStatusItem>
  onRemove: (token: string) => void
  onClearEnded: (tokens: string[]) => void
  onDeleted: (token: string, title: string) => void
}

type Phase = 'checking' | 'active' | 'expired' | 'exhausted' | 'burned' | 'deleted' | 'removed' | 'missing'

/** Live state of an entry: from the server when known, otherwise a local guess from the expiry date. */
function phaseOf(entry: UploadData, status: ShareStatusItem | undefined, now: number): Phase {
  if (status) return status.status
  return new Date(entry.expiresAt).getTime() <= now ? 'expired' : 'checking'
}

const PHASE_LABEL: Record<Exclude<Phase, 'active'>, string> = {
  checking: 'Checking…',
  expired: 'Expired',
  exhausted: 'Used up',
  burned: 'Burned',
  deleted: 'Deleted',
  removed: 'Removed',
  missing: 'Gone',
}

/** Every earlier upload from this browser, with live status. Lives only in this browser (no account). */
export default function MyLinks({ entries, statuses, onRemove, onClearEnded, onDeleted }: MyLinksProps) {
  const now = useNow(1000)
  if (entries.length === 0) return null

  const ended = entries.filter((e) => {
    const p = phaseOf(e, statuses[e.token], now)
    return p !== 'active' && p !== 'checking'
  })

  return (
    <Card aria-labelledby="my-links-title" className="space-y-4">
      <div className="flex items-center justify-between gap-3">
        <div className="flex items-center gap-2">
          <History className="h-5 w-5 text-fg-muted" aria-hidden="true" />
          <h2 id="my-links-title" className="text-lg font-semibold text-fg">
            My links
          </h2>
          <span className="rounded-full bg-hover px-2 py-0.5 text-xs font-medium text-fg-soft">{entries.length}</span>
        </div>
        {ended.length > 0 && (
          <Button variant="ghost" size="sm" onClick={() => onClearEnded(ended.map((e) => e.token))}>
            Clear ended
          </Button>
        )}
      </div>
      <p className="text-xs text-fg-muted">Saved in this browser only. Status and downloads update live.</p>
      <ul className="divide-y divide-line" aria-label="My links">
        {entries.map((entry) => (
          <LinkRow
            key={entry.token}
            entry={entry}
            status={statuses[entry.token]}
            now={now}
            onRemove={() => onRemove(entry.token)}
            onDeleted={() => onDeleted(entry.token, shareTitle(entry.files))}
          />
        ))}
      </ul>
    </Card>
  )
}

type RowProps = {
  entry: UploadData
  status: ShareStatusItem | undefined
  now: number
  onRemove: () => void
  onDeleted: () => void
}

function LinkRow({ entry, status, now, onRemove, onDeleted }: RowProps) {
  const toast = useToast()
  const [confirming, setConfirming] = useState(false)
  const del = useDeleteShare(entry.token, entry.deleteKey ?? '', onDeleted)
  const phase = phaseOf(entry, status, now)
  const live = phase === 'active' || phase === 'checking'
  const title = shareTitle(entry.files)
  const url = `${window.location.origin}/${entry.token}${entry.encryptionKey ? `#${entry.encryptionKey}` : ''}`

  const downloads = status ? Object.values(status.downloads).reduce((sum, n) => sum + n, 0) : null
  const max = status?.maxDownloads ?? entry.maxDownloads
  const downloadText =
    downloads === null
      ? null
      : entry.files.length === 1
        ? `${downloads} of ${max} downloads`
        : `${downloads} download${downloads === 1 ? '' : 's'} · ${entry.files.length} files`

  async function copy() {
    if (await copyText(url)) toast({ title: 'Link copied', description: title })
    else toast({ title: 'Could not copy the link', tone: 'error' })
  }

  return (
    <li className="flex flex-wrap items-center gap-3 py-3">
      <FilePreview name={entry.files[0]?.originalName} mimeType={entry.files[0]?.mimeType} />
      <div className="min-w-0 flex-1">
        <p className="truncate text-sm font-medium text-fg" title={title}>
          {title}
        </p>
        <p className="mt-0.5 flex flex-wrap items-center gap-x-2 text-xs text-fg-muted">
          <span
            className={
              phase === 'active'
                ? 'font-medium text-emerald-700 dark:text-emerald-400'
                : live
                  ? ''
                  : 'font-medium text-fg-soft'
            }
          >
            {phase === 'active' ? `Active · ${formatTimeLeft(new Date(entry.expiresAt).getTime() - now)} left` : PHASE_LABEL[phase]}
          </span>
          {downloadText && <span>· {downloadText}</span>}
        </p>
        {del.error && (
          <p className="mt-1 text-xs text-red-700 dark:text-red-400" role="alert">
            {errorMessage(del.error)}
          </p>
        )}
      </div>

      {confirming ? (
        <div className="flex items-center gap-2">
          <Button variant="danger" size="sm" loading={del.deleting} onClick={() => void del.run()}>
            {del.deleting ? 'Deleting…' : 'Delete'}
          </Button>
          <Button variant="secondary" size="sm" disabled={del.deleting} onClick={() => setConfirming(false)}>
            Keep
          </Button>
        </div>
      ) : (
        <div className="flex items-center gap-1">
          {live && (
            <>
              <Button variant="ghost" size="sm" onClick={() => void copy()} aria-label={`Copy link to ${title}`} className="px-2">
                <Copy className="h-4 w-4" aria-hidden="true" />
              </Button>
              <Link
                to={{ pathname: `/${entry.token}`, hash: entry.encryptionKey ?? '' }}
                aria-label={`Open ${title}`}
                className={buttonClasses('ghost', 'sm', 'px-2')}
              >
                <ExternalLink className="h-4 w-4" aria-hidden="true" />
              </Link>
              {entry.deleteKey && (
                <Button
                  variant="danger-ghost"
                  size="sm"
                  onClick={() => setConfirming(true)}
                  aria-label={`Delete ${title}`}
                  className="px-2"
                >
                  <Trash2 className="h-4 w-4" aria-hidden="true" />
                </Button>
              )}
            </>
          )}
          {!live && (
            <Button variant="ghost" size="sm" onClick={onRemove} aria-label={`Remove ${title} from the list`} className="px-2">
              <X className="h-4 w-4" aria-hidden="true" />
            </Button>
          )}
        </div>
      )}
    </li>
  )
}
