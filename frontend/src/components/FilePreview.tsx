import { useEffect, useState } from 'react'
import { File as FileIcon, FileArchive, FileAudio, FileCode, FileImage, FileText, FileVideo, Lock } from 'lucide-react'
import type { LucideIcon } from 'lucide-react'

type FilePreviewProps = {
  /** The real file (only available in the uploader's browser, right after picking/uploading it). */
  file?: File | null
  name?: string | null
  mimeType?: string | null
  /** Shows a lock instead of the type icon (password-protected file whose details are hidden). */
  locked?: boolean
  /** A preview picture from the server (download page), used when there is no local file. */
  previewUrl?: string | null
  size?: 'md' | 'lg'
}

/**
 * Small preview tile: a real thumbnail when one is available – from the local file (uploader's browser, via an
 * object URL, never re-downloaded) or from the server's preview picture (download page); otherwise an icon for
 * the file's kind plus its extension.
 */
export default function FilePreview({ file, name, mimeType, locked = false, previewUrl = null, size = 'md' }: FilePreviewProps) {
  const type = (mimeType || file?.type || '').toLowerCase()
  const isImage = type.startsWith('image/') && Boolean(file)
  const [localSrc, setLocalSrc] = useState<string | null>(null)
  // The browser couldn't show it (corrupt file, a format it doesn't support such as some HEIC photos, or the
  // preview link stopped working): fall back to the icon.
  const [broken, setBroken] = useState(false)
  const src = localSrc ?? (locked ? null : previewUrl)

  useEffect(() => {
    if (!file || !isImage) return
    const url = URL.createObjectURL(file)
    setLocalSrc(url)
    return () => {
      URL.revokeObjectURL(url) // free the memory when the preview goes away
      setLocalSrc(null)
    }
  }, [file, isImage])

  useEffect(() => setBroken(false), [src])

  const box = size === 'lg' ? 'h-16 w-16' : 'h-12 w-12'
  const base = `${box} shrink-0 overflow-hidden rounded-xl ring-1 ring-line`

  if (src && !broken) {
    return (
      <img
        src={src}
        alt={`Preview of ${name ?? file?.name ?? 'the file'}`}
        onError={() => setBroken(true)} // fall back to the type icon below instead of a broken-image icon
        className={`${base} bg-hover object-cover`}
      />
    )
  }

  const Icon = locked ? Lock : iconFor(type, name ?? file?.name ?? '')
  const ext = locked ? '' : extensionOf(name ?? file?.name ?? '')
  return (
    <div className={`${base} flex flex-col items-center justify-center gap-0.5 bg-brand-50 dark:bg-brand-500/10 text-brand-600 dark:text-brand-400`} aria-hidden="true">
      <Icon className={size === 'lg' ? 'h-7 w-7' : 'h-5 w-5'} />
      {ext && <span className="max-w-full truncate px-1 text-[10px] font-semibold uppercase leading-none">{ext}</span>}
    </div>
  )
}

function extensionOf(name: string): string {
  const m = /\.([a-z0-9]{1,5})$/i.exec(name)
  return m ? m[1] : ''
}

function iconFor(type: string, name: string): LucideIcon {
  const ext = extensionOf(name).toLowerCase()
  if (type.startsWith('image/')) return FileImage
  if (type.startsWith('video/')) return FileVideo
  if (type.startsWith('audio/')) return FileAudio
  if (/zip|compressed|tar|rar|7z/.test(type) || ['zip', 'rar', '7z', 'gz', 'tar'].includes(ext)) return FileArchive
  if (/json|javascript|xml|html|css/.test(type) || ['js', 'ts', 'json', 'html', 'css', 'py', 'java'].includes(ext)) {
    return FileCode
  }
  if (type.startsWith('text/') || type === 'application/pdf' || ['pdf', 'doc', 'docx', 'txt', 'md', 'csv'].includes(ext)) {
    return FileText
  }
  return FileIcon
}
