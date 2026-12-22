import { useId, useState, type FormEvent } from 'react'
import { CircleCheck, Flag } from 'lucide-react'
import type { ReportReason } from '@templink/shared/types'
import { reportShare } from '../services/api'
import { errorMessage, type UiError } from '../utils/errors'
import { MAX_REPORT_DETAILS_LENGTH, REPORT_REASONS } from '../utils/reports'
import Button from './ui/Button'
import { hintClasses, inputClasses, labelClasses } from './ui/styles'

export default function ReportLink({ token }: { token: string }) {
  const id = useId()
  const [open, setOpen] = useState(false)
  const [reason, setReason] = useState<ReportReason | null>(null)
  const [details, setDetails] = useState('')
  const [sending, setSending] = useState(false)
  const [error, setError] = useState<UiError | null>(null)
  const [sent, setSent] = useState(false)

  if (sent) {
    return (
      <p className="flex items-center justify-center gap-2 text-sm text-emerald-700 dark:text-emerald-400" role="status">
        <CircleCheck className="h-4 w-4 shrink-0" aria-hidden="true" />
        Thanks for reporting. This link will be reviewed.
      </p>
    )
  }

  if (!open) {
    return (
      <div className="text-center">
        <Button variant="ghost" size="sm" onClick={() => setOpen(true)}>
          <Flag className="h-4 w-4" aria-hidden="true" />
          Report this link
        </Button>
      </div>
    )
  }

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (!reason || sending) return
    setSending(true)
    setError(null)
    try {
      const res = await reportShare(token, reason, details.trim())
      if ('error' in res) setError(res.error)
      else setSent(true)
    } catch {
      setError({ code: 'NETWORK', message: 'Network error' })
    } finally {
      setSending(false)
    }
  }

  return (
    <form onSubmit={submit} className="space-y-4 rounded-xl bg-surface-muted p-4 ring-1 ring-inset ring-line" aria-label="Report this link">
      <fieldset className="space-y-2">
        <legend className={`${labelClasses} mb-2`}>Why are you reporting this link?</legend>
        {REPORT_REASONS.map((r) => (
          <div key={r.value} className="flex items-center gap-2">
            <input
              id={`${id}-${r.value}`}
              type="radio"
              name={`${id}-reason`}
              value={r.value}
              checked={reason === r.value}
              onChange={() => setReason(r.value)}
              className="h-4 w-4 shrink-0 cursor-pointer accent-brand-600"
            />
            <label htmlFor={`${id}-${r.value}`} className="cursor-pointer text-sm text-fg-soft">
              {r.label}
            </label>
          </div>
        ))}
      </fieldset>
      <div className="space-y-1">
        <label htmlFor={`${id}-details`} className={labelClasses}>
          Details (optional)
        </label>
        <textarea
          id={`${id}-details`}
          rows={3}
          maxLength={MAX_REPORT_DETAILS_LENGTH}
          value={details}
          onChange={(e) => setDetails(e.target.value)}
          className={`${inputClasses} resize-y`}
        />
        <p className={hintClasses}>The person who shared the link is not told who sent the report.</p>
      </div>
      {error && (
        <p className="text-sm text-red-700 dark:text-red-400" role="alert">
          {errorMessage(error)}
        </p>
      )}
      <div className="flex flex-wrap justify-end gap-2">
        <Button
          variant="ghost"
          onClick={() => {
            setOpen(false)
            setError(null)
          }}
        >
          Cancel
        </Button>
        <Button type="submit" disabled={!reason} loading={sending}>
          Send report
        </Button>
      </div>
    </form>
  )
}
