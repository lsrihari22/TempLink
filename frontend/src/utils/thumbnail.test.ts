import { describe, expect, it } from 'vitest'
import { THUMBNAIL_MAX_SIDE, fitInside, previewKind, thumbnailFor } from './thumbnail'

const file = (name: string, type: string) => new File(['x'], name, { type })

describe('thumbnails', () => {
  it('only images and PDFs get a preview (never SVG, which can contain scripts)', () => {
    expect(previewKind(file('a.jpg', 'image/jpeg'))).toBe('image')
    expect(previewKind(file('a.webp', 'image/webp'))).toBe('image')
    expect(previewKind(file('doc.pdf', 'application/pdf'))).toBe('pdf')
    expect(previewKind(file('doc.PDF', ''))).toBe('pdf') // some systems send no type for PDFs
    expect(previewKind(file('logo.svg', 'image/svg+xml'))).toBeNull()
    expect(previewKind(file('notes.txt', 'text/plain'))).toBeNull()
  })

  it('shrinks to fit 480 px on the longest side, keeping the shape, never enlarging', () => {
    expect(fitInside(4000, 3000)).toEqual([THUMBNAIL_MAX_SIDE, 360])
    expect(fitInside(1000, 2000)).toEqual([240, THUMBNAIL_MAX_SIDE])
    expect(fitInside(100, 50)).toEqual([100, 50])
    expect(fitInside(10_000, 1)).toEqual([480, 1]) // never 0 px
  })

  it('gives null (never an error) when a preview cannot be made, and asks only once per file', async () => {
    const notes = file('notes.txt', 'text/plain')
    expect(await thumbnailFor(notes)).toBeNull()
    const broken = file('photo.jpg', 'image/jpeg') // the fake browser can't decode images
    const first = thumbnailFor(broken)
    expect(thumbnailFor(broken)).toBe(first) // same attempt reused
    expect(await first).toBeNull()
  })
})
