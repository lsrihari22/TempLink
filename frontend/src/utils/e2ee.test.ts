import { describe, expect, it } from 'vitest'
import { strFromU8, unzipSync, zipSync } from 'fflate'
import type { UploadData } from '@templink/shared/types'
import {
  ENCRYPTION_OVERHEAD,
  decryptBytes,
  decryptManifest,
  encryptBytes,
  encryptManifest,
  fileLabel,
  fromBase64Url,
  generateKey,
  importKey,
  keyFromHash,
  openSealedFile,
  openSealedZip,
  revealUpload,
  safeZipNames,
  sealUpload,
  thumbnailLabel,
  toBase64Url,
  type Manifest,
} from './e2ee'

const text = (buffer: ArrayBuffer) => new TextDecoder().decode(buffer)
const bytes = (value: string) => new TextEncoder().encode(value)

describe('e2ee', () => {
  it('base64url round-trips any bytes without +, / or padding', () => {
    const all = Uint8Array.from({ length: 256 }, (_, i) => i)
    const encoded = toBase64Url(all)
    expect(encoded).not.toMatch(/[+/=]/)
    expect(Array.from(fromBase64Url(encoded))).toEqual(Array.from(all))
  })

  it('reads the key from the part of the link after #', async () => {
    const { encoded } = await generateKey()
    expect(encoded).toMatch(/^[A-Za-z0-9_-]{43}$/)
    expect(keyFromHash(`#${encoded}`)).toBe(encoded)
    expect(keyFromHash('')).toBeNull()
    expect(keyFromHash('#short')).toBeNull()
    expect(keyFromHash(`#${encoded}x`)).toBeNull()
  })

  it('encrypts and decrypts; the result is 28 bytes longer and different every time', async () => {
    const { key } = await generateKey()
    const a = await encryptBytes(key, bytes('top secret'), fileLabel(0))
    const b = await encryptBytes(key, bytes('top secret'), fileLabel(0))
    expect(a.length).toBe(bytes('top secret').length + ENCRYPTION_OVERHEAD)
    expect(toBase64Url(a)).not.toBe(toBase64Url(b))
    expect(text(await decryptBytes(key, a, fileLabel(0)))).toBe('top secret')
  })

  it('refuses the wrong key, the wrong purpose, and tampered data', async () => {
    const { key } = await generateKey()
    const other = (await generateKey()).key
    const sealed = await encryptBytes(key, bytes('top secret'), fileLabel(0))
    await expect(decryptBytes(other, sealed, fileLabel(0))).rejects.toThrow()
    await expect(decryptBytes(key, sealed, fileLabel(1))).rejects.toThrow()
    await expect(decryptBytes(key, sealed, thumbnailLabel(0))).rejects.toThrow()
    const tampered = sealed.slice()
    tampered[20] ^= 1
    await expect(decryptBytes(key, tampered, fileLabel(0))).rejects.toThrow()
    await expect(decryptBytes(key, new Uint8Array(10), fileLabel(0))).rejects.toThrow()
  })

  it('the key text from the link opens what the original key locked', async () => {
    const { key, encoded } = await generateKey()
    const manifest: Manifest = { senderName: 'Sri', files: [{ name: 'a.txt', type: 'text/plain', size: 1, description: null }] }
    const sealed = await encryptManifest(key, manifest)
    const imported = await importKey(encoded)
    expect(imported).not.toBeNull()
    expect(await decryptManifest(imported!, sealed)).toEqual(manifest)
    expect(await importKey('not-a-key')).toBeNull()
    await expect(decryptManifest((await generateKey()).key, sealed)).rejects.toThrow()
  })

  it('sealUpload: the request carries no plain names, notes or sender, and everything opens with the key', async () => {
    const source = new FormData()
    source.append('files', new File(['top secret'], 'secret plan.txt', { type: 'text/plain' }))
    source.append('files', new File(['png'], 'photo.png', { type: 'image/png' }))
    source.append('maxDownloads', '2')
    source.append('fileDescriptions', JSON.stringify(['note one', null]))
    source.append('senderName', 'Sri')

    const sealed = await sealUpload(source, [new Blob(['jpeg-bytes']), null])
    const sent = sealed.formData

    expect(sent.get('senderName')).toBeNull()
    expect(sent.get('fileDescriptions')).toBeNull()
    expect(sent.get('maxDownloads')).toBe('2')
    expect(sent.get('encrypted')).toBe('true')
    const files = sent.getAll('files') as File[]
    expect(files.map((f) => f.name)).toEqual(['0.bin', '1.bin'])
    expect(text(await files[0].arrayBuffer())).not.toContain('top secret')

    const key = (await importKey(sealed.key))!
    expect(await decryptManifest(key, String(sent.get('encryptedManifest')))).toEqual({
      senderName: 'Sri',
      files: [
        { name: 'secret plan.txt', type: 'text/plain', size: 10, description: 'note one' },
        { name: 'photo.png', type: 'image/png', size: 3, description: null },
      ],
    })
    expect(text(await decryptBytes(key, await files[0].arrayBuffer(), fileLabel(0)))).toBe('top secret')

    const thumbs = sent.getAll('thumbnails') as File[]
    expect(thumbs.map((t) => t.name)).toEqual(['0.bin'])
    expect(text(await decryptBytes(key, await thumbs[0].arrayBuffer(), thumbnailLabel(0)))).toBe('jpeg-bytes')
    expect(sealed.originals.map((f) => f.name)).toEqual(['secret plan.txt', 'photo.png'])
  })

  it('revealUpload shows the uploader the real names and keeps the key', async () => {
    const source = new FormData()
    source.append('files', new File(['hello'], 'hello.txt', { type: 'text/plain' }))
    source.append('senderName', 'Sri')
    const sealed = await sealUpload(source, [])
    const fromServer: UploadData = {
      token: 'a1b2c3d4e5f6a7b8c9d0',
      links: { relative: { info: '', download: '' } },
      files: [{ id: 'f1', originalName: 'file-1.bin', mimeType: 'application/octet-stream', size: 33 }],
      totalSize: 33,
      expiresAt: new Date().toISOString(),
      maxDownloads: 1,
      passwordProtected: false,
      senderName: null,
      encrypted: true,
      deleteKey: 'k',
    }
    const shown = revealUpload(fromServer, sealed)
    expect(shown.files[0]).toMatchObject({ id: 'f1', originalName: 'hello.txt', mimeType: 'text/plain', size: 5 })
    expect(shown.totalSize).toBe(5)
    expect(shown.senderName).toBe('Sri')
    expect(shown.encryptionKey).toBe(sealed.key)
  })

  it('openSealedFile gives the decrypted file its real name and type', async () => {
    const { key } = await generateKey()
    const sealed = await encryptBytes(key, bytes('hello'), fileLabel(2))
    const file = await openSealedFile(key, sealed.slice().buffer, 2, { name: 'hi.txt', type: 'text/plain', size: 5, description: null })
    expect([file.name, file.type, await file.text()]).toEqual(['hi.txt', 'text/plain', 'hello'])
  })

  it('openSealedZip decrypts every entry and gives it its real, safe, unique name', async () => {
    const { key } = await generateKey()
    const manifest: Manifest = {
      senderName: null,
      files: ['notes.txt', 'notes.txt', '../evil.txt'].map((name) => ({ name, type: 'text/plain', size: 1, description: null })),
    }
    const sealedZip = zipSync({
      'file-1.bin': await encryptBytes(key, bytes('one'), fileLabel(0)),
      'file-3.bin': await encryptBytes(key, bytes('three'), fileLabel(2)),
      'file-2.bin': await encryptBytes(key, bytes('two'), fileLabel(1)),
    })
    const zip = await openSealedZip(key, sealedZip.slice().buffer, manifest, 'templink-a1b2c3d4.zip')
    expect(zip.name).toBe('templink-a1b2c3d4.zip')
    const entries = unzipSync(new Uint8Array(await zip.arrayBuffer()))
    expect(Object.fromEntries(Object.entries(entries).map(([n, b]) => [n, strFromU8(b)]))).toEqual({
      'notes.txt': 'one',
      'notes (2).txt': 'two',
      '_evil.txt': 'three',
    })
  })

  it('safeZipNames strips folders and hidden-file dots and numbers duplicates', () => {
    expect(safeZipNames(['a/b.txt', 'A_B.txt', '.env', '', 'x'])).toEqual(['a_b.txt', 'A_B (2).txt', 'env', 'file', 'x'])
  })
})
