type UploadProgressProps = {
  progress: number | null
  status: 'idle' | 'loading' | 'success' | 'error'
}

export default function UploadProgress({ progress, status }: UploadProgressProps) {
  const showBar = status === 'loading' || (status === 'success' && progress !== null)
  if (!showBar) return null

  const clamped = Math.max(0, Math.min(100, progress ?? 100))
  const done = status === 'success'

  return (
    <div className="space-y-1.5">
      <div className="flex justify-between text-xs font-medium text-slate-600">
        <span>{done ? 'Upload complete' : 'Uploading…'}</span>
        <span className="tabular-nums">{clamped}%</span>
      </div>
      <div
        className="h-2 w-full overflow-hidden rounded-full bg-slate-200"
        role="progressbar"
        aria-label="Upload progress"
        aria-valuemin={0}
        aria-valuemax={100}
        aria-valuenow={clamped}
      >
        <div
          className={`h-full rounded-full transition-all duration-300 ${done ? 'bg-emerald-500' : 'bg-brand-600'}`}
          style={{ width: `${clamped}%` }}
        />
      </div>
    </div>
  )
}
