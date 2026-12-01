import { useMemo, useRef, useState } from 'react'
import type { FormEvent } from 'react'
import axios from 'axios'
import { useDropzone } from 'react-dropzone'
import { CircleCheck, CloudUpload, Eye, EyeOff, RotateCcw, X } from 'lucide-react'

import type { UploadData } from '@templink/shared/types'
import { uploadFormData } from '../services/api'
import { useConfig } from '../hooks/useConfig'
import { useNow } from '../hooks/useNow'
import { errorMessage, type UiError } from '../utils/errors'
import { formatBytes, formatDate, formatHours, toLocalInputValue } from '../utils/format'
import UploadProgress from './UploadProgress'
import FilePreview from './FilePreview'
import Button from './ui/Button'
import Card from './ui/Card'
import { hintClasses, inputClasses, labelClasses } from './ui/styles'

type FileUploadProps = {
  /** Called with the server's answer and the uploaded File (the File powers the preview). */
  onSuccess?: (data: UploadData, file: File) => void
}

type UploadState =
  | { status: 'idle' }
  | { status: 'loading' }
  | { status: 'cancelled' }
  | { status: 'error'; error: UiError }
  | { status: 'success' }

/** null = "not touched yet": the server's default preset is shown as selected. */
type ExpiryChoice = { kind: 'preset'; hours: number } | { kind: 'custom' } | null

const EXPIRY_PRESET_HOURS = [1, 6, 24, 72, 168]

function badRequest(message: string): UploadState {
  return { status: 'error', error: { code: 'BAD_REQUEST', message } }
}

export default function FileUpload({ onSuccess }: FileUploadProps) {
  const config = useConfig()
  const now = useNow(30_000)
  const [file, setFile] = useState<File | null>(null)
  // null = untouched: show (and send) the server's default instead of an empty box.
  const [maxDownloads, setMaxDownloads] = useState<string | null>(null)
  const [expiry, setExpiry] = useState<ExpiryChoice>(null)
  const [customExpiresAt, setCustomExpiresAt] = useState('')
  const [password, setPassword] = useState('')
  const [showPassword, setShowPassword] = useState(false)
  const [state, setState] = useState<UploadState>({ status: 'idle' })
  const [progress, setProgress] = useState<number | null>(null)
  const controllerRef = useRef<AbortController | null>(null)
  const lastFormData = useRef<FormData | null>(null)

  const loading = state.status === 'loading'
  const canSubmit = file !== null && !loading
  const maxDownloadsValue = maxDownloads ?? String(config.defaultMaxDownloads)

  const presets = useMemo(() => {
    const list = EXPIRY_PRESET_HOURS.filter((h) => h <= config.maxExpiryHours)
    if (!list.includes(config.defaultExpiryHours)) list.push(config.defaultExpiryHours)
    return list.sort((a, b) => a - b)
  }, [config.maxExpiryHours, config.defaultExpiryHours])

  const selectedHours = expiry === null ? config.defaultExpiryHours : expiry.kind === 'preset' ? expiry.hours : null
  const estimatedExpiry =
    selectedHours !== null ? new Date(now + selectedHours * 3_600_000) : customExpiresAt ? new Date(customExpiresAt) : null

  /** Returns a FormData ready to send, or sets an error state and returns null. */
  function buildFormData(): FormData | null {
    if (!file) {
      setState(badRequest('Select a file to upload.'))
      return null
    }
    if (file.size > config.maxFileSizeBytes) {
      setState({
        status: 'error',
        error: { code: 'INVALID_FILE', message: `File is too large (max ${formatBytes(config.maxFileSizeBytes)}).` },
      })
      return null
    }

    const fd = new FormData()
    fd.append('file', file)

    const n = Number(maxDownloadsValue.trim())
    if (!Number.isInteger(n) || n < 1) {
      setState(badRequest('Max downloads must be a whole number of at least 1.'))
      return null
    }
    if (n > config.maxDownloadsCap) {
      setState(badRequest(`Max downloads cannot exceed ${config.maxDownloadsCap}.`))
      return null
    }
    fd.append('maxDownloads', String(n))

    if (selectedHours !== null) {
      // Relative expiry: the server adds the hours using its own clock.
      fd.append('expiresInHours', String(selectedHours))
    } else {
      const date = new Date(customExpiresAt)
      if (!customExpiresAt || Number.isNaN(date.getTime())) {
        setState(badRequest('Pick a date and time for the custom expiry.'))
        return null
      }
      if (date.getTime() <= Date.now()) {
        setState(badRequest('Expiration must be in the future.'))
        return null
      }
      if (date.getTime() > Date.now() + config.maxExpiryHours * 3_600_000) {
        setState(badRequest(`Expiration cannot be more than ${formatHours(config.maxExpiryHours)} from now.`))
        return null
      }
      fd.append('expiresAt', date.toISOString())
    }

    if (password) {
      if (password.length < config.passwordMinLength) {
        setState(badRequest(`Password must be at least ${config.passwordMinLength} characters.`))
        return null
      }
      if (password.length > config.passwordMaxLength) {
        setState(badRequest(`Password must be at most ${config.passwordMaxLength} characters.`))
        return null
      }
      fd.append('password', password)
    }

    return fd
  }

  async function runUpload(fd: FormData) {
    lastFormData.current = fd
    setState({ status: 'loading' })
    setProgress(0)
    const controller = new AbortController()
    controllerRef.current = controller

    try {
      const response = await uploadFormData(fd, {
        onProgress: setProgress,
        signal: controller.signal,
      })
      if ('error' in response) {
        setState({ status: 'error', error: response.error })
        setProgress(null)
        return
      }
      setState({ status: 'success' })
      onSuccess?.(response.data, fd.get('file') as File)
      lastFormData.current = null
      setMaxDownloads(null)
      setExpiry(null)
      setCustomExpiresAt('')
      setPassword('')
      setFile(null)
    } catch (error) {
      if (axios.isCancel(error)) return // cancelUpload() already updated the UI
      console.error('Upload failed', error)
      setState({ status: 'error', error: { code: 'NETWORK', message: 'Network error' } })
      setProgress(null)
    } finally {
      controllerRef.current = null
    }
  }

  function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (loading) return
    const fd = buildFormData()
    if (fd) void runUpload(fd)
  }

  function cancelUpload() {
    controllerRef.current?.abort()
    setState({ status: 'cancelled' })
    setProgress(null)
  }

  function retryUpload() {
    if (loading || !lastFormData.current) return
    void runUpload(lastFormData.current)
  }

  function chooseCustomExpiry() {
    setExpiry({ kind: 'custom' })
    if (!customExpiresAt) {
      setCustomExpiresAt(toLocalInputValue(new Date(Date.now() + config.defaultExpiryHours * 3_600_000)))
    }
  }

  return (
    <Card>
      <form className="space-y-6" onSubmit={handleSubmit}>
        <div>
          <h1 className="text-2xl font-semibold tracking-tight text-fg">Share a file</h1>
          <p className="mt-1 text-sm text-fg-muted">
            Up to {formatBytes(config.maxFileSizeBytes)} · the link expires automatically.
          </p>
        </div>

        <DropArea file={file} onFile={setFile} maxBytes={config.maxFileSizeBytes} />

        <div className="grid gap-5 sm:grid-cols-2">
          <div className="space-y-1.5">
            <label className={labelClasses} htmlFor="maxDownloads">
              Max downloads
            </label>
            <input
              id="maxDownloads"
              type="number"
              inputMode="numeric"
              min={1}
              max={config.maxDownloadsCap}
              className={inputClasses}
              value={maxDownloadsValue}
              onChange={(e) => setMaxDownloads(e.target.value)}
            />
            <p className={hintClasses}>Between 1 and {config.maxDownloadsCap}. The link stops working after that.</p>
          </div>

          <div className="space-y-1.5">
            <label className={labelClasses} htmlFor="password">
              Password (optional)
            </label>
            <div className="relative">
              <input
                id="password"
                type={showPassword ? 'text' : 'password'}
                autoComplete="new-password"
                minLength={config.passwordMinLength}
                maxLength={config.passwordMaxLength}
                placeholder={`At least ${config.passwordMinLength} characters`}
                className={`${inputClasses} pr-10`}
                value={password}
                onChange={(e) => setPassword(e.target.value)}
              />
              <button
                type="button"
                className="absolute inset-y-0 right-0 flex items-center rounded-r-lg px-3 text-fg-muted hover:text-fg-soft focus-visible:outline focus-visible:outline-2 focus-visible:outline-brand-600"
                onClick={() => setShowPassword((v) => !v)}
                aria-label={showPassword ? 'Hide password' : 'Show password'}
                aria-pressed={showPassword}
              >
                {showPassword ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
              </button>
            </div>
            <p className={hintClasses}>Recipients must enter it before they can download.</p>
          </div>
        </div>

        <div className="space-y-2">
          <span id="expiry-label" className={labelClasses}>
            Link expires after
          </span>
          <div role="radiogroup" aria-labelledby="expiry-label" className="flex flex-wrap gap-2">
            {presets.map((h) => (
              <Chip key={h} selected={selectedHours === h} onClick={() => setExpiry({ kind: 'preset', hours: h })}>
                {formatHours(h)}
              </Chip>
            ))}
            <Chip selected={expiry?.kind === 'custom'} onClick={chooseCustomExpiry}>
              Custom
            </Chip>
          </div>
          {expiry?.kind === 'custom' && (
            <div className="max-w-xs">
              <label className="sr-only" htmlFor="expiresAt">
                Custom expiry date and time
              </label>
              <input
                id="expiresAt"
                type="datetime-local"
                className={inputClasses}
                min={toLocalInputValue(new Date(now))}
                max={toLocalInputValue(new Date(now + config.maxExpiryHours * 3_600_000))}
                value={customExpiresAt}
                onChange={(e) => setCustomExpiresAt(e.target.value)}
              />
            </div>
          )}
          {estimatedExpiry && !Number.isNaN(estimatedExpiry.getTime()) && (
            <p className={hintClasses}>Expires around {formatDate(estimatedExpiry)}.</p>
          )}
        </div>

        <div className="space-y-4 border-t border-line pt-6">
          {/* Only while uploading; afterwards the success message says it all. */}
          {loading && <UploadProgress progress={progress} status="loading" />}
          <div className="flex flex-wrap items-center gap-3">
            <Button type="submit" size="lg" disabled={!canSubmit} loading={loading} className="w-full sm:w-auto">
              {!loading && <CloudUpload className="h-5 w-5" aria-hidden="true" />}
              {loading ? 'Uploading…' : 'Upload file'}
            </Button>
            {loading && (
              <Button variant="secondary" size="lg" onClick={cancelUpload}>
                Cancel
              </Button>
            )}
            {state.status === 'error' && lastFormData.current && (
              <Button variant="secondary" size="lg" onClick={retryUpload}>
                <RotateCcw className="h-4 w-4" aria-hidden="true" />
                Retry
              </Button>
            )}
          </div>
          <StatusMessage state={state} />
        </div>
      </form>
    </Card>
  )
}

function StatusMessage({ state }: { state: UploadState }) {
  switch (state.status) {
    case 'cancelled':
      return <p className="text-sm text-fg-muted">Upload cancelled.</p>
    case 'error':
      return (
        <p className="rounded-lg bg-red-50 dark:bg-red-500/10 px-3 py-2 text-sm text-red-700 dark:text-red-300 ring-1 ring-inset ring-red-200 dark:ring-red-500/30" role="alert">
          {errorMessage(state.error)}
        </p>
      )
    case 'success':
      return (
        <p className="flex items-center gap-2 text-sm font-medium text-emerald-700 dark:text-emerald-300" role="status">
          <CircleCheck className="h-4 w-4" aria-hidden="true" />
          Upload complete! Share the link below.
        </p>
      )
    default:
      return null
  }
}

function Chip({ selected, onClick, children }: { selected: boolean; onClick: () => void; children: string }) {
  return (
    <button
      type="button"
      role="radio"
      aria-checked={selected}
      onClick={onClick}
      className={
        'rounded-full px-3.5 py-1.5 text-sm font-medium transition-colors focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-600 ' +
        (selected
          ? 'bg-brand-600 text-white shadow-sm'
          : 'bg-surface text-fg-soft ring-1 ring-inset ring-line-strong hover:bg-surface-muted')
      }
    >
      {children}
    </button>
  )
}

type DropAreaProps = {
  file: File | null
  onFile: (f: File | null) => void
  maxBytes: number
}

function DropArea({ file, onFile, maxBytes }: DropAreaProps) {
  const { getRootProps, getInputProps, isDragActive, open } = useDropzone({
    onDrop: (accepted) => onFile(accepted[0] ?? null),
    multiple: false,
  })
  const tooBig = file !== null && file.size > maxBytes

  return (
    <div>
      {/* The hidden <input type="file"> stays mounted so "Change" can reopen the file picker. */}
      <input {...getInputProps()} />
      {file ? (
        <div
          className={
            'flex items-center gap-4 rounded-xl p-3 ring-1 ring-inset ' +
            (tooBig ? 'bg-red-50 dark:bg-red-500/10 ring-red-200 dark:ring-red-500/30' : 'bg-surface-muted ring-line')
          }
        >
          <FilePreview file={file} name={file.name} size="lg" />
          <div className="min-w-0 flex-1">
            <p className="truncate text-sm font-medium text-fg" title={file.name}>
              {file.name}
            </p>
            <p className="text-xs text-fg-muted">
              {formatBytes(file.size)}
              {tooBig && <span className="font-medium text-red-600 dark:text-red-400"> · too large (max {formatBytes(maxBytes)})</span>}
            </p>
          </div>
          <Button variant="ghost" size="sm" onClick={open}>
            Change
          </Button>
          <Button variant="ghost" size="sm" onClick={() => onFile(null)} aria-label="Remove file" className="px-2">
            <X className="h-4 w-4" aria-hidden="true" />
          </Button>
        </div>
      ) : (
        <div
          {...getRootProps({
            className:
              'group flex cursor-pointer flex-col items-center justify-center gap-3 rounded-xl border-2 border-dashed px-6 py-10 text-center transition-colors focus-visible:outline focus-visible:outline-2 focus-visible:outline-brand-600 ' +
              (isDragActive ? 'border-brand-500 bg-brand-50 dark:bg-brand-500/10' : 'border-line-strong hover:border-brand-400 hover:bg-brand-50/40 dark:hover:bg-brand-500/5'),
          })}
        >
          <span className="flex h-12 w-12 items-center justify-center rounded-full bg-brand-100 dark:bg-brand-500/20 text-brand-600 dark:text-brand-400 ring-8 ring-brand-50 dark:ring-brand-500/10">
            <CloudUpload className="h-6 w-6" aria-hidden="true" />
          </span>
          <div>
            <p className="text-sm font-medium text-fg">
              {isDragActive ? (
                'Drop the file here'
              ) : (
                <>
                  Drag & drop a file, or <span className="text-brand-600 dark:text-brand-400 group-hover:underline">browse</span>
                </>
              )}
            </p>
            <p className="mt-1 text-xs text-fg-muted">Any file type · up to {formatBytes(maxBytes)}</p>
          </div>
        </div>
      )}
    </div>
  )
}
