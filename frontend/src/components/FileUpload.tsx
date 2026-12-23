import { useEffect, useMemo, useRef, useState } from 'react'
import type { FormEvent } from 'react'
import axios from 'axios'
import { useDropzone } from 'react-dropzone'
import { ChevronDown, CircleCheck, CloudUpload, Flame, KeyRound, Pencil, Plus, RotateCcw, X } from 'lucide-react'

import type { PublicConfig, UploadData } from '@templink/shared/types'
import { uploadFormData } from '../services/api'
import { useConfig } from '../hooks/useConfig'
import { useNow } from '../hooks/useNow'
import { errorMessage, type UiError } from '../utils/errors'
import { formatBytes, formatDate, formatHours, toLocalInputValue } from '../utils/format'
import { renamePasted } from '../utils/share'
import { MAX_DESCRIPTION_LENGTH, MAX_NAME_LENGTH, fileNameProblem, splitName } from '../utils/fileName'
import { SENDER_NAME_MAX, loadSenderName, saveSenderName } from '../utils/senderName'
import { thumbnailFor } from '../utils/thumbnail'
import { ENCRYPTION_OVERHEAD, encryptionSupported, revealUpload, sealUpload, type SealedUpload } from '../utils/e2ee'
import UploadProgress from './UploadProgress'
import FilePreview from './FilePreview'
import PasswordInput from './PasswordInput'
import Button from './ui/Button'
import Card from './ui/Card'
import { hintClasses, inputClasses, labelClasses } from './ui/styles'

type FileUploadProps = {
  /** Called with the server's answer and the uploaded Files (the Files power the previews). */
  onSuccess?: (data: UploadData, files: File[]) => void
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

function invalidFile(message: string): UploadState {
  return { status: 'error', error: { code: 'INVALID_FILE', message } }
}

/** Same file picked twice (same name, size and modification time)? */
const sameFile = (a: File, b: File) => a.name === b.name && a.size === b.size && a.lastModified === b.lastModified

export default function FileUpload({ onSuccess }: FileUploadProps) {
  const config = useConfig()
  const now = useNow(30_000)
  const [files, setFiles] = useState<File[]>([])
  const [notice, setNotice] = useState<string | null>(null)
  // null = untouched: show (and send) the server's default instead of an empty box.
  // New names chosen by the user (file → name). Files not in the map keep their own name.
  const [names, setNames] = useState<Map<File, string>>(() => new Map())
  // Optional per-file notes (file → text), shown under each file on the download page.
  const [descriptions, setDescriptions] = useState<Map<File, string>>(() => new Map())
  const [maxDownloads, setMaxDownloads] = useState<string | null>(null)
  // "Burn after reading": exactly one download, then the whole link is destroyed.
  const [burn, setBurn] = useState(false)
  const [encrypt, setEncrypt] = useState(false)
  const [canEncrypt] = useState(encryptionSupported)
  const [moreOptions, setMoreOptions] = useState(false)
  const [expiry, setExpiry] = useState<ExpiryChoice>(null)
  const [customExpiresAt, setCustomExpiresAt] = useState('')
  const [password, setPassword] = useState('')
  // Who is sharing: remembered in this browser so it doesn't have to be typed every time.
  const [senderName, setSenderName] = useState(loadSenderName)
  const [state, setState] = useState<UploadState>({ status: 'idle' })
  const [progress, setProgress] = useState<number | null>(null)
  const controllerRef = useRef<AbortController | null>(null)
  const lastFormData = useRef<FormData | null>(null)
  const lastSealed = useRef<SealedUpload | null>(null)
  const cancelledWhilePreparing = useRef(false)

  const loading = state.status === 'loading'
  const canSubmit = files.length > 0 && !loading
  const maxDownloadsValue = burn ? '1' : (maxDownloads ?? String(config.defaultMaxDownloads))
  const totalSize = files.reduce((sum, f) => sum + f.size, 0)
  const optionInUse = password !== '' || burn || encrypt
  const showOptions = moreOptions || optionInUse

  const presets = useMemo(() => {
    const list = EXPIRY_PRESET_HOURS.filter((h) => h <= config.maxExpiryHours)
    if (!list.includes(config.defaultExpiryHours)) list.push(config.defaultExpiryHours)
    return list.sort((a, b) => a - b)
  }, [config.maxExpiryHours, config.defaultExpiryHours])

  const selectedHours = expiry === null ? config.defaultExpiryHours : expiry.kind === 'preset' ? expiry.hours : null
  const estimatedExpiry =
    selectedHours !== null ? new Date(now + selectedHours * 3_600_000) : customExpiresAt ? new Date(customExpiresAt) : null

  /** Adds files to the selection (skipping duplicates, up to the server's file limit). */
  function addFiles(incoming: File[]) {
    if (incoming.length === 0) return
    const next = [...files]
    let skipped = 0
    for (const f of incoming) {
      if (next.some((existing) => sameFile(existing, f))) continue
      if (next.length >= config.maxFiles) {
        skipped++
        continue
      }
      next.push(f)
    }
    setFiles(next)
    for (const f of next) void thumbnailFor(f) // start making previews now; the upload only waits for the result
    setNotice(skipped ? `Only ${config.maxFiles} files fit in one link; ${skipped} not added.` : null)
    if (state.status !== 'loading') setState({ status: 'idle' })
  }

  // Drop files anywhere on the page, or paste them (Ctrl+V). Window-level listeners; the latest
  // addFiles is read through a ref so the listeners don't need re-registering on every render.
  const [dragOver, setDragOver] = useState(false)
  const addFilesRef = useRef(addFiles)
  useEffect(() => {
    addFilesRef.current = addFiles
  })
  useEffect(() => {
    let depth = 0 // dragenter/dragleave fire for every child element; count to know when we really left
    const hasFiles = (e: DragEvent) => Array.from(e.dataTransfer?.types ?? []).includes('Files')
    const onEnter = (e: DragEvent) => {
      if (!hasFiles(e)) return
      depth++
      setDragOver(true)
    }
    const onLeave = (e: DragEvent) => {
      if (!hasFiles(e)) return
      depth = Math.max(0, depth - 1)
      if (depth === 0) setDragOver(false)
    }
    const onOver = (e: DragEvent) => {
      if (hasFiles(e)) e.preventDefault() // allows dropping anywhere (instead of the browser opening the file)
    }
    const onDrop = (e: DragEvent) => {
      depth = 0
      setDragOver(false)
      // The drop zone handles its own drops (React runs first and marks the event handled).
      if (!hasFiles(e) || e.defaultPrevented) return
      e.preventDefault()
      addFilesRef.current(Array.from(e.dataTransfer?.files ?? []))
    }
    const onPaste = (e: ClipboardEvent) => {
      const pasted = Array.from(e.clipboardData?.files ?? [])
      if (pasted.length === 0) return // normal text paste (e.g. into the password box)
      e.preventDefault()
      addFilesRef.current(pasted.map(renamePasted))
    }
    window.addEventListener('dragenter', onEnter)
    window.addEventListener('dragleave', onLeave)
    window.addEventListener('dragover', onOver)
    window.addEventListener('drop', onDrop)
    window.addEventListener('paste', onPaste)
    return () => {
      window.removeEventListener('dragenter', onEnter)
      window.removeEventListener('dragleave', onLeave)
      window.removeEventListener('dragover', onOver)
      window.removeEventListener('drop', onDrop)
      window.removeEventListener('paste', onPaste)
    }
  }, [])

  function renameFile(file: File, name: string) {
    setNames((current) => {
      const next = new Map(current)
      if (name === file.name) next.delete(file)
      else next.set(file, name)
      return next
    })
  }

  function removeFile(index: number) {
    const removed = files[index]
    setFiles(files.filter((_, i) => i !== index))
    setNames((current) => {
      const next = new Map(current)
      next.delete(removed) // re-adding the same file later starts with its own name again
      return next
    })
    setDescriptions((current) => {
      const next = new Map(current)
      next.delete(removed)
      return next
    })
    setNotice(null)
  }

  /** Returns a FormData ready to send, or sets an error state and returns null. */
  function buildFormData(): FormData | null {
    if (files.length === 0) {
      setState(badRequest('Select at least one file to upload.'))
      return null
    }
    const overhead = encrypt ? ENCRYPTION_OVERHEAD : 0
    const tooBig = files.find((f) => f.size + overhead > config.maxFileSizeBytes)
    if (tooBig) {
      setState(invalidFile(`“${tooBig.name}” is too large (max ${formatBytes(config.maxFileSizeBytes)} per file).`))
      return null
    }
    if (totalSize + overhead * files.length > config.maxTotalSizeBytes) {
      setState(invalidFile(`The files are too large together (max ${formatBytes(config.maxTotalSizeBytes)} in total).`))
      return null
    }

    const fd = new FormData()
    for (const f of files) {
      const name = names.get(f)
      // Renamed files are re-wrapped under the new name (no copying of the bytes).
      fd.append('files', name ? new File([f], name, { type: f.type, lastModified: f.lastModified }) : f)
    }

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
    if (burn) fd.append('burnAfterReading', 'true')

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

    // One entry per file, in upload order (null = no note). Sent only when at least one file has a note.
    const notes = files.map((f) => descriptions.get(f)?.trim() || null)
    if (notes.some((n) => n !== null)) fd.append('fileDescriptions', JSON.stringify(notes))

    const name = senderName.trim()
    if (name) fd.append('senderName', name)

    return fd
  }

  async function runUpload(fd: FormData, sealed: SealedUpload | null = null) {
    lastFormData.current = fd
    lastSealed.current = sealed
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
      onSuccess?.(
        sealed ? revealUpload(response.data, sealed) : response.data,
        sealed ? sealed.originals : (fd.getAll('files') as File[]),
      )
      lastFormData.current = null
      lastSealed.current = null
      setMaxDownloads(null)
      setBurn(false)
      setEncrypt(false)
      setExpiry(null)
      setCustomExpiresAt('')
      setPassword('')
      saveSenderName(senderName.trim()) // keep the name (not the password!) for next time
      setFiles([])
      setNames(new Map())
      setDescriptions(new Map())
      setNotice(null)
    } catch (error) {
      if (axios.isCancel(error)) return // cancelUpload() already updated the UI
      console.error('Upload failed', error)
      setState({ status: 'error', error: { code: 'NETWORK', message: 'Network error' } })
      setProgress(null)
    } finally {
      controllerRef.current = null
    }
  }

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (loading) return
    const fd = buildFormData()
    if (!fd) return
    // Small preview pictures of images and PDFs for the download page (none for burn-after-reading links).
    // Usually ready already: they started when the files were picked.
    let previews: (Blob | null)[] = []
    if (!burn || encrypt) {
      setState({ status: 'loading' })
      cancelledWhilePreparing.current = false
      if (!burn) previews = await Promise.all(files.map(thumbnailFor))
      if (cancelledWhilePreparing.current) return // "Cancel" was pressed before the upload even started
    }
    if (encrypt) {
      try {
        const sealed = await sealUpload(fd, previews)
        if (cancelledWhilePreparing.current) return
        void runUpload(sealed.formData, sealed)
      } catch {
        setState({ status: 'error', error: { code: 'INTERNAL', message: 'Could not encrypt the files' } })
      }
      return
    }
    previews.forEach((blob, index) => {
      if (blob) fd.append('thumbnails', blob, `${index}.jpg`) // the name says which file it belongs to
    })
    void runUpload(fd)
  }

  function cancelUpload() {
    cancelledWhilePreparing.current = true
    controllerRef.current?.abort()
    setState({ status: 'cancelled' })
    setProgress(null)
  }

  function retryUpload() {
    if (loading || !lastFormData.current) return
    void runUpload(lastFormData.current, lastSealed.current)
  }

  function chooseCustomExpiry() {
    setExpiry({ kind: 'custom' })
    if (!customExpiresAt) {
      setCustomExpiresAt(toLocalInputValue(new Date(Date.now() + config.defaultExpiryHours * 3_600_000)))
    }
  }

  const uploadLabel = files.length > 1 ? `Upload ${files.length} files` : 'Upload file'

  return (
    <Card accent>
      {dragOver && (
        <div
          aria-hidden="true"
          data-testid="drop-overlay"
          className="pointer-events-none fixed inset-0 z-40 flex items-center justify-center bg-brand-600/10 p-6 backdrop-blur-sm"
        >
          <div className="flex h-full w-full flex-col items-center justify-center gap-3 rounded-3xl border-4 border-dashed border-brand-500 text-brand-700 dark:text-brand-300">
            <CloudUpload className="h-12 w-12 animate-bounce" />
            <p className="text-lg font-semibold">Drop files to add them</p>
          </div>
        </div>
      )}
      <form className="space-y-6" onSubmit={handleSubmit}>
        <div>
          <h2 className="text-2xl font-semibold tracking-tight text-fg">Share files</h2>
          <p className="mt-1 text-sm text-fg-muted">
            Up to {config.maxFiles} files in one link · {formatBytes(config.maxFileSizeBytes)} each · the link expires
            automatically.
          </p>
        </div>

        <DropArea
          files={files}
          names={names}
          descriptions={descriptions}
          config={config}
          totalSize={totalSize}
          onAdd={addFiles}
          onRename={renameFile}
          onDescribe={(file, text) => setDescriptions((current) => new Map(current).set(file, text))}
          onRemove={removeFile}
        />
        {notice && (
          <p className="text-sm text-amber-700 dark:text-amber-300" role="status">
            {notice}
          </p>
        )}

        <div className="space-y-1.5">
          <label className={labelClasses} htmlFor="senderName">
            Your name (optional)
          </label>
          <input
            id="senderName"
            type="text"
            autoComplete="name"
            maxLength={SENDER_NAME_MAX}
            placeholder="e.g. Sri"
            className={inputClasses}
            value={senderName}
            onChange={(e) => setSenderName(e.target.value)}
          />
          <p className={hintClasses}>
            Shown on the download page – “{senderName.trim() || 'Someone'} shared {files.length > 1 ? 'files' : 'a file'} with you” –
            so recipients know who sent it. Anyone with the link can see it.
          </p>
        </div>

        <div className="grid gap-5 sm:grid-cols-2">
          <div className="space-y-1.5">
            <label className={labelClasses} htmlFor="maxDownloads">
              Max downloads{files.length > 1 ? ' (per file)' : ''}
            </label>
            <input
              id="maxDownloads"
              type="number"
              inputMode="numeric"
              min={1}
              max={config.maxDownloadsCap}
              className={inputClasses}
              value={maxDownloadsValue}
              disabled={burn}
              onChange={(e) => setMaxDownloads(e.target.value)}
            />
            <p className={hintClasses}>
              {burn
                ? 'Burn after reading: exactly one download.'
                : files.length > 1
                  ? `Each file, 1–${config.maxDownloadsCap}. “Download all” counts once for each file.`
                  : `Between 1 and ${config.maxDownloadsCap}. The link stops working after that.`}
            </p>
          </div>

          <button
            type="button"
            aria-expanded={showOptions}
            aria-controls="password-option burn-option encrypt-option"
            disabled={optionInUse}
            onClick={() => setMoreOptions((open) => !open)}
            className="flex items-center justify-between gap-3 rounded-xl bg-surface-muted px-3 py-2.5 text-left text-sm font-medium text-fg-soft ring-1 ring-inset ring-line focus-visible:outline focus-visible:outline-2 focus-visible:outline-brand-600 sm:hidden"
          >
            <span>
              More options
              <span className="block text-xs font-normal text-fg-muted">Password, burn after reading, encryption</span>
            </span>
            <ChevronDown className={`h-4 w-4 shrink-0 transition-transform ${showOptions ? 'rotate-180' : ''}`} aria-hidden="true" />
          </button>

          <div id="password-option" className={`space-y-1.5 ${showOptions ? '' : 'hidden sm:block'}`}>
            <label className={labelClasses} htmlFor="password">
              Password (optional)
            </label>
            <PasswordInput
              id="password"
              autoComplete="new-password"
              minLength={config.passwordMinLength}
              maxLength={config.passwordMaxLength}
              placeholder={`At least ${config.passwordMinLength} characters`}
              value={password}
              onChange={(e) => setPassword(e.target.value)}
            />
            <p className={hintClasses}>Recipients must enter it before they can download.</p>
          </div>
        </div>

        <div
          id="burn-option"
          className={
            (showOptions ? 'flex ' : 'hidden sm:flex ') +
            'items-start gap-3 rounded-xl p-3 ring-1 ring-inset transition-colors ' +
            (burn ? 'bg-orange-50 ring-orange-300 dark:bg-orange-500/10 dark:ring-orange-500/40' : 'bg-surface-muted ring-line')
          }
        >
          <input
            id="burnAfterReading"
            type="checkbox"
            checked={burn}
            onChange={(e) => setBurn(e.target.checked)}
            aria-describedby="burn-hint"
            className="mt-0.5 h-4 w-4 shrink-0 cursor-pointer accent-orange-600"
          />
          <div className="space-y-0.5">
            <label htmlFor="burnAfterReading" className="flex cursor-pointer items-center gap-1.5 text-sm font-medium text-fg">
              <Flame className="h-4 w-4 text-orange-600 dark:text-orange-400" aria-hidden="true" />
              Burn after reading
            </label>
            <p id="burn-hint" className={hintClasses}>
              The first download deletes the link and {files.length > 1 ? 'all the files (downloaded together as a zip)' : 'the file'}{' '}
              straight away, and no preview is shown. For something meant for one person, once.
            </p>
          </div>
        </div>

        <div
          id="encrypt-option"
          className={
            (showOptions ? 'flex ' : 'hidden sm:flex ') +
            'items-start gap-3 rounded-xl p-3 ring-1 ring-inset transition-colors ' +
            (encrypt ? 'bg-brand-50 ring-brand-300 dark:bg-brand-500/10 dark:ring-brand-500/40' : 'bg-surface-muted ring-line')
          }
        >
          <input
            id="encrypt"
            type="checkbox"
            checked={encrypt}
            disabled={!canEncrypt}
            onChange={(e) => setEncrypt(e.target.checked)}
            aria-describedby="encrypt-hint"
            className="mt-0.5 h-4 w-4 shrink-0 cursor-pointer accent-brand-600 disabled:cursor-not-allowed"
          />
          <div className="space-y-0.5">
            <label htmlFor="encrypt" className="flex cursor-pointer items-center gap-1.5 text-sm font-medium text-fg">
              <KeyRound className="h-4 w-4 text-brand-600 dark:text-brand-400" aria-hidden="true" />
              End-to-end encryption
            </label>
            <p id="encrypt-hint" className={hintClasses}>
              {canEncrypt
                ? 'Files, names, notes and previews are locked in this browser before upload. The key travels only inside the link, so TempLink can never open them.'
                : 'Needs a secure connection (HTTPS or localhost), so it is not available on this address.'}
            </p>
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
              {loading ? 'Uploading…' : uploadLabel}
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
        <p
          className="rounded-lg bg-red-50 px-3 py-2 text-sm text-red-700 ring-1 ring-inset ring-red-200 dark:bg-red-500/10 dark:text-red-300 dark:ring-red-500/30"
          role="alert"
        >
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

type SelectedFileRowProps = {
  file: File
  /** Name it will be uploaded under (the original, or what the user renamed it to). */
  name: string
  maxBytes: number
  /** Optional note shown under the file on the download page. */
  description: string
  onRename: (name: string) => void
  onDescribe: (description: string) => void
  onRemove: () => void
}

/** One picked file: preview, name (renamable – the extension stays), size, description, remove. */
function SelectedFileRow({ file, name, maxBytes, description, onRename, onDescribe, onRemove }: SelectedFileRowProps) {
  const [describing, setDescribing] = useState(description !== '')
  const [editing, setEditing] = useState(false)
  const [draft, setDraft] = useState('')
  const [problem, setProblem] = useState<string | null>(null)
  const { ext } = splitName(name)
  const tooBig = file.size > maxBytes
  const renamed = name !== file.name

  function startEditing() {
    setDraft(splitName(name).base)
    setProblem(null)
    setEditing(true)
  }

  /** Returns false (and shows why) when the name can't be used. */
  function save(): boolean {
    const issue = fileNameProblem(draft)
    if (issue) {
      setProblem(issue)
      return false
    }
    onRename(draft.trim() + ext)
    setEditing(false)
    return true
  }

  function cancel() {
    setEditing(false)
    setProblem(null)
  }

  return (
    <li
      className={
        'flex flex-wrap items-center gap-x-3 gap-y-2 rounded-xl p-2.5 ring-1 ring-inset ' +
        (tooBig ? 'bg-red-50 ring-red-200 dark:bg-red-500/10 dark:ring-red-500/30' : 'bg-surface-muted ring-line')
      }
    >
      <FilePreview file={file} name={name} />
      <div className="min-w-0 flex-1">
        {editing ? (
          <div className="flex items-center gap-1.5">
            <input
              autoFocus
              value={draft}
              onChange={(e) => {
                setDraft(e.target.value)
                setProblem(null)
              }}
              onKeyDown={(e) => {
                // Enter would submit the whole upload form; here it only saves the name.
                if (e.key === 'Enter') {
                  e.preventDefault()
                  save()
                } else if (e.key === 'Escape') {
                  e.preventDefault()
                  cancel()
                }
              }}
              // Clicking elsewhere saves a valid name, or quietly keeps the old one.
              onBlur={() => {
                if (!save()) cancel()
              }}
              maxLength={MAX_NAME_LENGTH}
              aria-label={`New name for ${name}`}
              aria-invalid={problem !== null}
              className={`${inputClasses} py-1`}
            />
            {ext && <span className="shrink-0 text-sm text-fg-muted">{ext}</span>}
          </div>
        ) : (
          <p className="truncate text-sm font-medium text-fg" title={name}>
            {name}
          </p>
        )}
        {problem ? (
          <p className="mt-0.5 text-xs font-medium text-red-700 dark:text-red-400" role="alert">
            {problem}
          </p>
        ) : (
          <p className="truncate text-xs text-fg-muted">
            {formatBytes(file.size)}
            {renamed && <span title={file.name}> · renamed from {file.name}</span>}
            {tooBig && (
              <span className="font-medium text-red-700 dark:text-red-400"> · too large (max {formatBytes(maxBytes)})</span>
            )}
          </p>
        )}
      </div>
      {!editing && (
        <Button variant="ghost" size="sm" onClick={startEditing} aria-label={`Rename ${name}`} className="px-2">
          <Pencil className="h-4 w-4" aria-hidden="true" />
        </Button>
      )}
      <Button variant="ghost" size="sm" onClick={onRemove} aria-label={`Remove ${name}`} className="px-2">
        <X className="h-4 w-4" aria-hidden="true" />
      </Button>

      {/* Full-width second line, indented to line up with the file name (preview 3rem + gap 0.75rem). */}
      {describing ? (
        <div className="basis-full space-y-1 sm:pl-[3.75rem]">
          <textarea
            rows={2}
            maxLength={MAX_DESCRIPTION_LENGTH}
            value={description}
            onChange={(e) => onDescribe(e.target.value)}
            placeholder="What is this file? e.g. “Signed copy – please print”"
            aria-label={`Description for ${name}`}
            className={`${inputClasses} resize-y`}
          />
          <div className="flex items-center justify-between text-xs text-fg-muted">
            <button
              type="button"
              className="hover:text-fg hover:underline"
              onClick={() => {
                onDescribe('')
                setDescribing(false)
              }}
            >
              Remove description
            </button>
            <span className="tabular-nums">
              {description.length}/{MAX_DESCRIPTION_LENGTH}
            </span>
          </div>
        </div>
      ) : (
        <button
          type="button"
          onClick={() => setDescribing(true)}
          className="flex basis-full items-center gap-1 text-left text-xs font-medium text-brand-600 hover:underline sm:pl-[3.75rem] dark:text-brand-400"
          // The spoken name starts with the visible words, so voice control ("click Add description") works.
          aria-label={`Add description for ${name}`}
        >
          <Plus className="h-3.5 w-3.5" aria-hidden="true" />
          Add description
        </button>
      )}
    </li>
  )
}

type DropAreaProps = {
  files: File[]
  names: Map<File, string>
  descriptions: Map<File, string>
  config: PublicConfig
  totalSize: number
  onAdd: (files: File[]) => void
  onRename: (file: File, name: string) => void
  onDescribe: (file: File, description: string) => void
  onRemove: (index: number) => void
}

function DropArea({ files, names, descriptions, config, totalSize, onAdd, onRename, onDescribe, onRemove }: DropAreaProps) {
  const { getRootProps, getInputProps, isDragActive } = useDropzone({
    onDrop: onAdd,
    multiple: true,
    // By default react-dropzone cancels every drop OUTSIDE its zone (so the browser doesn't open the file).
    // We accept drops anywhere on the page ourselves (see FileUpload), so turn that off.
    preventDropOnDocument: false,
  })
  const overTotal = totalSize > config.maxTotalSizeBytes
  const full = files.length >= config.maxFiles

  const zoneBase =
    'group flex cursor-pointer items-center justify-center rounded-xl border-2 border-dashed text-center transition-colors focus-visible:outline focus-visible:outline-2 focus-visible:outline-brand-600 ' +
    (isDragActive
      ? 'border-brand-500 bg-brand-50 dark:bg-brand-500/10'
      : 'border-line-strong bg-surface-muted/60 hover:border-brand-400 hover:bg-brand-50/60 dark:bg-transparent dark:hover:bg-brand-500/5')

  return (
    <div className="space-y-3">
      {/* One hidden <input type="file" multiple>, shared by both drop zones below. */}
      {/* aria-label: screen readers need a name for it (found by the axe accessibility check). */}
      <input {...getInputProps({ 'aria-label': 'Choose files to share' })} />

      {files.length === 0 ? (
        <div {...getRootProps({ className: `${zoneBase} flex-col gap-3 px-6 py-10` })}>
          <span className="flex h-12 w-12 items-center justify-center rounded-full bg-brand-100 text-brand-600 ring-8 ring-brand-50 dark:bg-brand-500/20 dark:text-brand-400 dark:ring-brand-500/10">
            <CloudUpload className="h-6 w-6" aria-hidden="true" />
          </span>
          <div>
            <p className="text-sm font-medium text-fg">
              {isDragActive ? (
                'Drop the files here'
              ) : (
                <>
                  Drag & drop files, or <span className="text-brand-600 group-hover:underline dark:text-brand-400">browse</span>
                </>
              )}
            </p>
            <p className="mt-1 text-xs text-fg-muted">
              Any file type · up to {config.maxFiles} files · {formatBytes(config.maxTotalSizeBytes)} in total
            </p>
            <p className="mt-1 hidden text-xs text-fg-muted sm:block">
              Tip: drop files anywhere on the page, or paste them with{' '}
              <kbd className="rounded border border-line-strong px-1 font-sans text-[10px]">Ctrl</kbd>+
              <kbd className="rounded border border-line-strong px-1 font-sans text-[10px]">V</kbd>
            </p>
          </div>
        </div>
      ) : (
        <>
          <ul className="space-y-2" aria-label="Selected files">
            {files.map((file, index) => (
              <SelectedFileRow
                key={`${file.name}-${file.size}-${file.lastModified}`}
                file={file}
                name={names.get(file) ?? file.name}
                description={descriptions.get(file) ?? ''}
                maxBytes={config.maxFileSizeBytes}
                onRename={(name) => onRename(file, name)}
                onDescribe={(text) => onDescribe(file, text)}
                onRemove={() => onRemove(index)}
              />
            ))}
          </ul>
          <div className="flex flex-wrap items-center justify-between gap-2">
            <p className={`text-xs ${overTotal ? 'font-medium text-red-700 dark:text-red-400' : 'text-fg-muted'}`}>
              {files.length} file{files.length === 1 ? '' : 's'} · {formatBytes(totalSize)} of{' '}
              {formatBytes(config.maxTotalSizeBytes)}
              {overTotal && ' – too large together'}
            </p>
            {!full && (
              <div {...getRootProps({ className: `${zoneBase} gap-1.5 px-3 py-1.5 text-sm font-medium text-fg-soft` })}>
                <Plus className="h-4 w-4" aria-hidden="true" />
                {isDragActive ? 'Drop to add' : 'Add more files'}
              </div>
            )}
          </div>
        </>
      )}
    </div>
  )
}
