import type * as Mupdf from 'mupdf'
import type { OptimizeOptions, OptimizeReport, SizeBreakdown } from '@shared/convert/optimize'
import { mupdfModule } from '../annotations/annotations'
import { analyzeSize } from './analyze'
import { grayContent } from './gray'
import { optimizeImages } from './images'
import { LOSSLESS_WRITE, pruneUnusedResources } from './lossless'

/** Where a run is: images (done of total), then writing the file. */
export type OptimizeProgress = (stage: 'images' | 'writing', done: number, total: number) => void

function open(bytes: Uint8Array, password: string | undefined): Mupdf.PDFDocument {
  const doc = mupdfModule().Document.openDocument(bytes, 'application/pdf').asPDF()
  if (!doc) throw new Error('not a PDF')
  if (doc.needsPassword() && password) doc.authenticatePassword(password)
  return doc
}

/** Runs `fn` on a fresh copy of `bytes`, then drops the copy. */
function withDoc<T>(bytes: Uint8Array, password: string | undefined, fn: (doc: Mupdf.PDFDocument) => T): T {
  const doc = open(bytes, password)
  try {
    return fn(doc)
  } finally {
    doc.destroy()
  }
}

const save = (doc: Mupdf.PDFDocument, options: string): Uint8Array =>
  doc.saveToBuffer(options).asUint8Array().slice()

/**
 * Optimizes a document (M12, D-035): images (if asked), grey content (if
 * asked), unused resources, then a lossless rewrite. Encryption is kept.
 * The report compares the sizes; when the result isn't smaller, the caller
 * keeps the document as it was (`smaller` is false).
 *
 * Every garbage-collecting save is made from a fresh copy that nothing has
 * touched: a stream `resolve()`d earlier loses its data when its document
 * is saved with renumbering (garbage=2 and up; D-003). So the work is done
 * on one copy, written without garbage collection, then rewritten from new.
 */
export function optimizeDocument(
  bytes: Uint8Array,
  password: string | undefined,
  opts: OptimizeOptions,
  onProgress?: OptimizeProgress
): { bytes: Uint8Array; report: OptimizeReport } {
  const before: SizeBreakdown = withDoc(bytes, password, (doc) => analyzeSize(doc, bytes.length))
  // Identical images merged first (garbage=4 keeps stream data as it is), so a
  // duplicate counts as one image drawn at the larger of its sizes.
  const merged = withDoc(bytes, password, (doc) => save(doc, 'garbage=4'))
  const worked = withDoc(merged, password, (doc) => {
    const images = optimizeImages(doc, { settings: opts.images, grayscale: opts.grayscale }, (done, total) =>
      onProgress?.('images', done, total)
    )
    const colors = opts.grayscale ? grayContent(doc) : { changed: 0, kept: 0 }
    const resourcesRemoved = pruneUnusedResources(doc)
    onProgress?.('writing', 0, 1)
    return { images, colors, resourcesRemoved, bytes: save(doc, '') }
  })
  const out = withDoc(worked.bytes, password, (doc) => save(doc, LOSSLESS_WRITE))
  const after = withDoc(out, password, (doc) => analyzeSize(doc, out.length))
  return {
    bytes: out,
    report: {
      before,
      after,
      images: worked.images,
      resourcesRemoved: worked.resourcesRemoved,
      colors: worked.colors,
      smaller: out.length < bytes.length
    }
  }
}
