import type { SharedFile, UploadData } from '@templink/shared/types'

/** How to name a share in the UI: its file name if it has one file, otherwise "3 files". */
export function shareTitle(files: Pick<SharedFile, 'originalName'>[]): string {
  if (files.length === 1) return files[0].originalName
  return `${files.length} files`
}

/** The File object (still in browser memory after uploading) that matches an uploaded file, if any. */
export function localFileFor(local: File[], file: Pick<SharedFile, 'originalName' | 'size'>): File | null {
  return local.find((f) => f.name === file.originalName && f.size === file.size) ?? null
}

/**
 * Shares saved by older versions of the app had a single `file` instead of `files`.
 * Converts such an entry so the rest of the UI only deals with the current shape.
 */
export function normalizeUpload(raw: unknown): UploadData | null {
  if (!raw || typeof raw !== 'object') return null
  const u = raw as Partial<UploadData> & { file?: Omit<SharedFile, 'id'> }
  if (typeof u.token !== 'string' || !u.expiresAt) return null
  if (Array.isArray(u.files)) return u as UploadData
  if (u.file) {
    return { ...(u as UploadData), files: [{ id: 'legacy', ...u.file }], totalSize: u.file.size }
  }
  return null
}

/** Pasted screenshots are all called "image.png"; give them a unique, readable name. */
export function renamePasted(file: File): File {
  if (!/^image\.(png|jpe?g|gif|webp)$/i.test(file.name)) return file
  const stamp = new Date().toISOString().slice(0, 19).replace('T', '_').replace(/:/g, '-')
  return new File([file], `pasted-${stamp}${file.name.slice(5)}`, { type: file.type, lastModified: file.lastModified })
}
