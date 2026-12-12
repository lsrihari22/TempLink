import { unzipSync, zipSync } from 'fflate'
import type { SharedFile, UploadData } from '@templink/shared/types'

export const ENCRYPTION_OVERHEAD = 28
const IV_BYTES = 12
const KEY_REGEX = /^[A-Za-z0-9_-]{43}$/
const MANIFEST_PURPOSE = 'manifest'

export type ManifestFile = { name: string; type: string; size: number; description: string | null }
export type Manifest = { senderName: string | null; files: ManifestFile[] }
export type SealedUpload = { formData: FormData; key: string; manifest: Manifest; originals: File[] }

export const fileLabel = (index: number) => `file:${index}`
export const thumbnailLabel = (index: number) => `thumb:${index}`

export function encryptionSupported(): boolean {
  return globalThis.isSecureContext !== false && Boolean(globalThis.crypto?.subtle)
}

export function toBase64Url(bytes: Uint8Array): string {
  let binary = ''
  for (let i = 0; i < bytes.length; i += 0x8000) binary += String.fromCharCode(...bytes.subarray(i, i + 0x8000))
  return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '')
}

export function fromBase64Url(text: string): Uint8Array<ArrayBuffer> {
  const base64 = text.replace(/-/g, '+').replace(/_/g, '/')
  const binary = atob(base64 + '='.repeat((4 - (base64.length % 4)) % 4))
  return Uint8Array.from(binary, (c) => c.charCodeAt(0))
}

export function keyFromHash(hash: string): string | null {
  const value = hash.replace(/^#/, '')
  return KEY_REGEX.test(value) ? value : null
}

export async function generateKey(): Promise<{ key: CryptoKey; encoded: string }> {
  const key = await crypto.subtle.generateKey({ name: 'AES-GCM', length: 256 }, true, ['encrypt', 'decrypt'])
  const raw = new Uint8Array(await crypto.subtle.exportKey('raw', key))
  return { key, encoded: toBase64Url(raw) }
}

export async function importKey(encoded: string): Promise<CryptoKey | null> {
  if (!KEY_REGEX.test(encoded)) return null
  try {
    return await crypto.subtle.importKey('raw', fromBase64Url(encoded), 'AES-GCM', false, ['encrypt', 'decrypt'])
  } catch {
    return null
  }
}

const purposeBytes = (purpose: string) => new TextEncoder().encode(`templink:v1:${purpose}`)

export async function encryptBytes(key: CryptoKey, data: ArrayBuffer | Uint8Array<ArrayBuffer>, purpose: string) {
  const iv = crypto.getRandomValues(new Uint8Array(IV_BYTES))
  const sealed = await crypto.subtle.encrypt({ name: 'AES-GCM', iv, additionalData: purposeBytes(purpose) }, key, data)
  const out = new Uint8Array(IV_BYTES + sealed.byteLength)
  out.set(iv)
  out.set(new Uint8Array(sealed), IV_BYTES)
  return out
}

export async function decryptBytes(key: CryptoKey, data: ArrayBuffer | Uint8Array, purpose: string): Promise<ArrayBuffer> {
  const bytes = new Uint8Array(data)
  if (bytes.length < ENCRYPTION_OVERHEAD) throw new Error('Encrypted data is too short')
  return crypto.subtle.decrypt(
    { name: 'AES-GCM', iv: bytes.slice(0, IV_BYTES), additionalData: purposeBytes(purpose) },
    key,
    bytes.slice(IV_BYTES),
  )
}

function isManifest(value: unknown): value is Manifest {
  if (!value || typeof value !== 'object') return false
  const m = value as Partial<Manifest>
  const textOrNull = (v: unknown) => v === null || typeof v === 'string'
  return (
    textOrNull(m.senderName) &&
    Array.isArray(m.files) &&
    m.files.every(
      (f) =>
        f &&
        typeof f.name === 'string' &&
        typeof f.type === 'string' &&
        typeof f.size === 'number' &&
        textOrNull(f.description),
    )
  )
}

export async function encryptManifest(key: CryptoKey, manifest: Manifest): Promise<string> {
  return toBase64Url(await encryptBytes(key, new TextEncoder().encode(JSON.stringify(manifest)), MANIFEST_PURPOSE))
}

export async function decryptManifest(key: CryptoKey, sealed: string): Promise<Manifest> {
  const plain = await decryptBytes(key, fromBase64Url(sealed), MANIFEST_PURPOSE)
  const parsed: unknown = JSON.parse(new TextDecoder().decode(plain))
  if (!isManifest(parsed)) throw new Error('Invalid manifest')
  return parsed
}

const PLAIN_ONLY_FIELDS = new Set(['files', 'thumbnails', 'senderName', 'fileDescriptions'])

export async function sealUpload(source: FormData, previews: (Blob | null)[]): Promise<SealedUpload> {
  const { key, encoded } = await generateKey()
  const originals = source.getAll('files').filter((v): v is File => v instanceof File)
  const notesRaw = source.get('fileDescriptions')
  const notes: unknown = typeof notesRaw === 'string' ? JSON.parse(notesRaw) : []
  const sender = source.get('senderName')
  const manifest: Manifest = {
    senderName: typeof sender === 'string' && sender ? sender : null,
    files: originals.map((f, i) => ({
      name: f.name,
      type: f.type || 'application/octet-stream',
      size: f.size,
      description: Array.isArray(notes) && typeof notes[i] === 'string' ? notes[i] : null,
    })),
  }

  const formData = new FormData()
  for (const [field, value] of source.entries()) {
    if (!PLAIN_ONLY_FIELDS.has(field)) formData.append(field, value)
  }
  formData.append('encrypted', 'true')
  formData.append('encryptedManifest', await encryptManifest(key, manifest))
  for (const [i, file] of originals.entries()) {
    const sealed = await encryptBytes(key, new Uint8Array(await file.arrayBuffer()), fileLabel(i))
    formData.append('files', new Blob([sealed], { type: 'application/octet-stream' }), `${i}.bin`)
  }
  for (const [i, preview] of previews.entries()) {
    if (!preview) continue
    const sealed = await encryptBytes(key, new Uint8Array(await preview.arrayBuffer()), thumbnailLabel(i))
    formData.append('thumbnails', new Blob([sealed], { type: 'application/octet-stream' }), `${i}.bin`)
  }
  return { formData, key: encoded, manifest, originals }
}

export function revealFiles<T extends SharedFile>(files: T[], manifest: Manifest): T[] {
  return files.map((f, i) => {
    const m = manifest.files[i]
    return m ? { ...f, originalName: m.name, mimeType: m.type, size: m.size, description: m.description } : f
  })
}

export function revealUpload(data: UploadData, sealed: SealedUpload): UploadData {
  const files = revealFiles(data.files, sealed.manifest)
  return {
    ...data,
    files,
    totalSize: files.reduce((sum, f) => sum + f.size, 0),
    senderName: sealed.manifest.senderName,
    encrypted: true,
    encryptionKey: sealed.key,
  }
}

export function safeZipNames(names: string[]): string[] {
  const seen = new Set<string>()
  return names.map((raw) => {
    const clean =
      raw
        .replace(/[\\/]/g, '_')
        .replace(/[\r\n\t\0]+/g, '')
        .replace(/^\.+/, '') || 'file'
    const dot = clean.lastIndexOf('.')
    const stem = dot > 0 ? clean.slice(0, dot) : clean
    const ext = dot > 0 ? clean.slice(dot) : ''
    let candidate = clean
    for (let n = 2; seen.has(candidate.toLowerCase()); n++) candidate = `${stem} (${n})${ext}`
    seen.add(candidate.toLowerCase())
    return candidate
  })
}

export async function openSealedFile(key: CryptoKey, bytes: ArrayBuffer, index: number, meta: ManifestFile): Promise<File> {
  const plain = await decryptBytes(key, bytes, fileLabel(index))
  return new File([plain], meta.name, { type: meta.type })
}

export async function openSealedZip(key: CryptoKey, bytes: ArrayBuffer, manifest: Manifest, zipName: string): Promise<File> {
  const entries = unzipSync(new Uint8Array(bytes))
  const picked = Object.keys(entries)
    .map((name) => ({ name, index: Number(/^file-(\d+)\.bin$/.exec(name)?.[1] ?? NaN) - 1 }))
    .filter((e) => Number.isInteger(e.index) && manifest.files[e.index] !== undefined)
    .sort((a, b) => a.index - b.index)
  const names = safeZipNames(picked.map((e) => manifest.files[e.index].name))
  const plain: Record<string, Uint8Array> = {}
  for (const [i, e] of picked.entries()) {
    plain[names[i]] = new Uint8Array(await decryptBytes(key, entries[e.name], fileLabel(e.index)))
  }
  return new File([zipSync(plain, { level: 0 })], zipName, { type: 'application/zip' })
}

export function saveFile(file: File) {
  const url = URL.createObjectURL(file)
  const link = document.createElement('a')
  link.href = url
  link.download = file.name
  link.rel = 'noopener'
  document.body.appendChild(link)
  link.click()
  link.remove()
  window.setTimeout(() => URL.revokeObjectURL(url), 60_000)
}
