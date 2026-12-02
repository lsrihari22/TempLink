// Preview pictures ("thumbnails") are made HERE, in the uploader's browser, and uploaded next to the files.
// Why not on the server? The server would need image/PDF libraries (heavy, and a classic attack surface).
// Why not just show the real file as the preview? Then anyone could save the full image from the page and
// skip the download limit. A small 480 px JPEG is enough to recognise a photo or a document, nothing more.
// Bonus: re-drawing on a canvas drops all metadata (e.g. a photo's GPS location).

/** Longest side of a preview, in pixels. */
export const THUMBNAIL_MAX_SIDE = 480
/** The server refuses bigger previews (same limit there). */
export const THUMBNAIL_MAX_BYTES = 256 * 1024
const TIMEOUT_MS = 8000

/** Which picked files get a preview. SVG is left out on purpose (it can contain scripts). */
export function previewKind(file: File): 'image' | 'pdf' | null {
  const type = file.type.toLowerCase()
  if (type === 'application/pdf' || /\.pdf$/i.test(file.name)) return 'pdf'
  if (/^image\/(jpeg|png|gif|webp|bmp|avif)$/.test(type)) return 'image'
  return null
}

// One attempt per picked File, started as soon as it is picked; the upload just waits for the result.
const cache = new WeakMap<File, Promise<Blob | null>>()

/** The file's preview as a JPEG, or null (not an image/PDF, couldn't be read, too slow, too big). Never throws. */
export function thumbnailFor(file: File): Promise<Blob | null> {
  let pending = cache.get(file)
  if (!pending) {
    pending = withTimeout(makeThumbnail(file), TIMEOUT_MS).catch(() => null)
    cache.set(file, pending)
  }
  return pending
}

async function makeThumbnail(file: File): Promise<Blob | null> {
  const kind = previewKind(file)
  if (!kind) return null
  const canvas = kind === 'image' ? await drawImage(file) : await drawPdfFirstPage(file)
  const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, 'image/jpeg', 0.8))
  return blob && blob.size <= THUMBNAIL_MAX_BYTES ? blob : null
}

/** Scale (w, h) down so the longest side is at most THUMBNAIL_MAX_SIDE (never up). */
export function fitInside(width: number, height: number): [number, number] {
  const scale = Math.min(1, THUMBNAIL_MAX_SIDE / Math.max(width, height))
  return [Math.max(1, Math.round(width * scale)), Math.max(1, Math.round(height * scale))]
}

function whiteCanvas(width: number, height: number) {
  const canvas = document.createElement('canvas')
  canvas.width = width
  canvas.height = height
  const ctx = canvas.getContext('2d')
  if (!ctx) throw new Error('no 2d canvas')
  ctx.fillStyle = '#ffffff' // JPEG has no transparency: transparent PNGs get a white background, not black
  ctx.fillRect(0, 0, width, height)
  return { canvas, ctx }
}

async function drawImage(file: File): Promise<HTMLCanvasElement> {
  const bitmap = await createImageBitmap(file) // decodes the image (and applies the photo's rotation)
  try {
    const [w, h] = fitInside(bitmap.width, bitmap.height)
    const { canvas, ctx } = whiteCanvas(w, h)
    ctx.drawImage(bitmap, 0, 0, w, h)
    return canvas
  } finally {
    bitmap.close()
  }
}

async function drawPdfFirstPage(file: File): Promise<HTMLCanvasElement> {
  // pdf.js is big (~1 MB), so it is only downloaded the first time someone picks a PDF.
  // The "legacy" build also runs on older phones' browsers.
  const [pdfjs, worker] = await Promise.all([
    import('pdfjs-dist/legacy/build/pdf.mjs'),
    import('pdfjs-dist/legacy/build/pdf.worker.min.mjs?url'),
  ])
  pdfjs.GlobalWorkerOptions.workerSrc = worker.default
  const task = pdfjs.getDocument({ data: new Uint8Array(await file.arrayBuffer()) })
  try {
    const doc = await task.promise // fails for broken or password-protected PDFs → no preview
    const page = await doc.getPage(1)
    const natural = page.getViewport({ scale: 1 })
    const viewport = page.getViewport({ scale: THUMBNAIL_MAX_SIDE / Math.max(natural.width, natural.height) })
    const { canvas, ctx } = whiteCanvas(Math.round(viewport.width), Math.round(viewport.height))
    await page.render({ canvas, canvasContext: ctx, viewport }).promise
    return canvas
  } finally {
    void task.destroy() // stops the pdf.js worker and frees the memory
  }
}

function withTimeout<T>(promise: Promise<T>, ms: number): Promise<T> {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error('timeout')), ms)
    promise.then(
      (value) => {
        clearTimeout(timer)
        resolve(value)
      },
      (err) => {
        clearTimeout(timer)
        reject(err)
      },
    )
  })
}
