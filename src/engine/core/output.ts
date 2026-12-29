import type * as Mupdf from 'mupdf'
import { mupdfModule } from '../annotations/annotations'
import { OUTPUT_OPTIONS } from '../pages/assemble'

/**
 * Saves a job's output document with `options` (garbage collection and
 * compression by default), safely.
 *
 * A stream that was `resolve()`d loses its data when its own document is
 * then saved with renumbering (garbage=2 and up), even after the object is
 * destroyed (D-003, found in M12: Sanitize and OCR Force redo emptied the
 * page images). So the document is written once without renumbering, and
 * that copy, which no code has touched, is the one garbage-collected.
 */
export function saveOutput(
  doc: Mupdf.PDFDocument,
  password?: string,
  options: string = OUTPUT_OPTIONS
): Uint8Array<ArrayBuffer> {
  const plain = doc.saveToBuffer('').asUint8Array().slice()
  const fresh = mupdfModule().Document.openDocument(plain, 'application/pdf').asPDF()
  if (!fresh) throw new Error('not a PDF')
  try {
    if (fresh.needsPassword() && password) fresh.authenticatePassword(password)
    return fresh.saveToBuffer(options).asUint8Array().slice()
  } finally {
    fresh.destroy()
  }
}
