import { useMemo, useRef, useState } from 'react'
import type { FormEvent } from 'react'
import axios from 'axios'
import { useDropzone } from 'react-dropzone'

import type { UploadData } from '@templink/shared/types'
import { uploadFormData } from '../services/api'
import { useConfig } from '../hooks/useConfig'
import { errorMessage, type UiError } from '../utils/errors'
import { formatBytes, formatHours, toLocalInputValue } from '../utils/format'
import UploadProgress from './UploadProgress'

type FileUploadProps = {
  onSuccess?: (data: UploadData) => void
}

type UploadState =
  | { status: 'idle' }
  | { status: 'loading' }
  | { status: 'cancelled' }
  | { status: 'error'; error: UiError }
  | { status: 'success' }

const EXPIRY_PRESET_HOURS = [1, 6, 24, 72, 168]

function badRequest(message: string): UploadState {
  return { status: 'error', error: { code: 'BAD_REQUEST', message } }
}

export default function FileUpload({ onSuccess }: FileUploadProps) {
  const config = useConfig()
  const [file, setFile] = useState<File | null>(null)
  const [maxDownloads, setMaxDownloads] = useState('')
  const [expiresAt, setExpiresAt] = useState('')
  const [password, setPassword] = useState('')
  const [showPassword, setShowPassword] = useState(false)
  const [state, setState] = useState<UploadState>({ status: 'idle' })
  const [progress, setProgress] = useState<number | null>(null)
  const controllerRef = useRef<AbortController | null>(null)
  const lastFormData = useRef<FormData | null>(null)

  const loading = state.status === 'loading'
  const canSubmit = file !== null && !loading

  const presets = useMemo(
    () => EXPIRY_PRESET_HOURS.filter((h) => h <= config.maxExpiryHours),
    [config.maxExpiryHours],
  )

  function applyPreset(hours: number) {
    setExpiresAt(toLocalInputValue(new Date(Date.now() + hours * 3_600_000)))
  }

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

    const trimmedMax = maxDownloads.trim()
    if (trimmedMax) {
      const n = Number(trimmedMax)
      if (!Number.isInteger(n) || n < 1) {
        setState(badRequest('Max downloads must be a whole number of at least 1.'))
        return null
      }
      if (n > config.maxDownloadsCap) {
        setState(badRequest(`Max downloads cannot exceed ${config.maxDownloadsCap}.`))
        return null
      }
      fd.append('maxDownloads', String(n))
    }

    if (expiresAt.trim()) {
      const date = new Date(expiresAt)
      if (Number.isNaN(date.getTime())) {
        setState(badRequest('Expiration must be a valid date.'))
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
      onSuccess?.(response.data)
      lastFormData.current = null
      setMaxDownloads('')
      setExpiresAt('')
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

  function renderMessage() {
    switch (state.status) {
      case 'loading':
        return <p className="text-sm text-gray-500">Uploading…</p>
      case 'cancelled':
        return <p className="text-sm text-gray-500">Upload cancelled.</p>
      case 'error':
        return <p className="text-sm text-red-600" role="alert">{errorMessage(state.error)}</p>
      case 'success':
        return <p className="text-sm text-green-600">Upload complete! Share the link below.</p>
      default:
        return null
    }
  }

  return (
    <form className="space-y-4 rounded border border-gray-200 bg-white p-6 shadow-sm" onSubmit={handleSubmit}>
      <div className="space-y-1">
        <h2 className="text-xl font-semibold">Upload a file</h2>
        <p className="text-sm text-gray-500">
          Max {formatBytes(config.maxFileSizeBytes)}. Links expire automatically
          (default {formatHours(config.defaultExpiryHours)}, up to {formatHours(config.maxExpiryHours)}).
        </p>
      </div>

      <DropArea file={file} onFile={setFile} maxBytes={config.maxFileSizeBytes} />

      <div className="grid gap-4 md:grid-cols-2">
        <div className="space-y-1">
          <label className="block text-sm font-medium text-gray-700" htmlFor="maxDownloads">
            Max downloads (optional)
          </label>
          <input
            id="maxDownloads"
            type="number"
            min={1}
            max={config.maxDownloadsCap}
            placeholder={`1-${config.maxDownloadsCap}`}
            className="w-full rounded border border-gray-300 px-3 py-2"
            value={maxDownloads}
            onChange={(e) => setMaxDownloads(e.target.value)}
          />
          <p className="text-xs text-gray-500">Blank = {config.defaultMaxDownloads}.</p>
        </div>

        <div className="space-y-1">
          <label className="block text-sm font-medium text-gray-700" htmlFor="password">
            Password (optional)
          </label>
          <div className="flex gap-2">
            <input
              id="password"
              type={showPassword ? 'text' : 'password'}
              autoComplete="new-password"
              minLength={config.passwordMinLength}
              maxLength={config.passwordMaxLength}
              placeholder={`At least ${config.passwordMinLength} characters`}
              className="w-full rounded border border-gray-300 px-3 py-2"
              value={password}
              onChange={(e) => setPassword(e.target.value)}
            />
            <button
              type="button"
              className="rounded border border-gray-300 px-2 text-sm hover:bg-gray-100"
              onClick={() => setShowPassword((v) => !v)}
            >
              {showPassword ? 'Hide' : 'Show'}
            </button>
          </div>
          <p className="text-xs text-gray-500">Recipients must enter it before they can download.</p>
        </div>
      </div>

      <div className="space-y-1">
        <label className="block text-sm font-medium text-gray-700" htmlFor="expiresAt">
          Expires (optional)
        </label>
        <div className="flex flex-wrap items-center gap-2">
          <input
            id="expiresAt"
            type="datetime-local"
            className="rounded border border-gray-300 px-3 py-2"
            value={expiresAt}
            onChange={(e) => setExpiresAt(e.target.value)}
          />
          {presets.map((h) => (
            <button
              key={h}
              type="button"
              className="rounded-full border border-gray-300 px-3 py-1 text-xs hover:bg-gray-100"
              onClick={() => applyPreset(h)}
            >
              {formatHours(h)}
            </button>
          ))}
          {expiresAt && (
            <button type="button" className="text-xs text-gray-500 underline" onClick={() => setExpiresAt('')}>
              Clear
            </button>
          )}
        </div>
      </div>

      <div className="flex flex-wrap items-center gap-3">
        <button
          type="submit"
          className="inline-flex items-center rounded bg-blue-600 px-4 py-2 text-white hover:bg-blue-700 disabled:cursor-not-allowed disabled:bg-blue-300"
          disabled={!canSubmit}
        >
          {loading ? 'Uploading…' : 'Upload file'}
        </button>
        {loading && (
          <button
            type="button"
            onClick={cancelUpload}
            className="inline-flex items-center rounded border border-gray-300 px-3 py-2 text-sm hover:bg-gray-100"
          >
            Cancel
          </button>
        )}
        {state.status === 'error' && lastFormData.current && (
          <button
            type="button"
            onClick={retryUpload}
            className="inline-flex items-center rounded border border-gray-300 px-3 py-2 text-sm hover:bg-gray-100"
          >
            Retry
          </button>
        )}
        {renderMessage()}
      </div>
      <UploadProgress progress={progress} status={state.status === 'cancelled' ? 'idle' : state.status} />
    </form>
  )
}

type DropAreaProps = {
  file: File | null
  onFile: (f: File | null) => void
  maxBytes: number
}

function DropArea({ file, onFile, maxBytes }: DropAreaProps) {
  const { getRootProps, getInputProps, isDragActive } = useDropzone({
    onDrop: (accepted) => onFile(accepted[0] ?? null),
    multiple: false,
  })

  return (
    <div className="space-y-2">
      <label className="block text-sm font-medium text-gray-700">File</label>
      <div
        {...getRootProps({
          className:
            'flex cursor-pointer items-center justify-center rounded border-2 border-dashed px-4 py-10 text-center transition-colors ' +
            (isDragActive ? 'border-blue-500 bg-blue-50' : 'border-gray-300 hover:bg-gray-50'),
        })}
      >
        <input {...getInputProps()} />
        <div>
          <div className="text-sm font-medium">
            {isDragActive ? 'Drop the file here' : 'Drag & drop a file here, or click to select'}
          </div>
          <div className="mt-1 text-xs text-gray-500">Up to {formatBytes(maxBytes)}</div>
        </div>
      </div>
      {file && (
        <p className="text-xs text-gray-500">
          Selected: {file.name} ({formatBytes(file.size)})
          {file.size > maxBytes && <span className="text-red-600"> - too large</span>}
        </p>
      )}
    </div>
  )
}
