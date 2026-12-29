import type * as Mupdf from 'mupdf'
import type { EngineErrorCode } from '@shared/engine-types'
import { mupdfModule } from '../annotations/annotations'

/** The "%PDF-" header within the first 1 KB (where readers look for it). */
export function looksLikePdf(data: Uint8Array): boolean {
  const head = data.subarray(0, 1024)
  for (let i = 0; i + 5 <= head.length; i++) {
    if (
      head[i] === 0x25 &&
      head[i + 1] === 0x50 &&
      head[i + 2] === 0x44 &&
      head[i + 3] === 0x46 &&
      head[i + 4] === 0x2d
    ) {
      return true
    }
  }
  return false
}

export type OpenedSource =
  | { readonly ok: true; readonly doc: Mupdf.PDFDocument }
  | { readonly ok: false; readonly code: EngineErrorCode }

/**
 * Opens another PDF to take pages from (M5: insert, merge). The caller owns
 * the document and must destroy it. Encrypted files need their password.
 */
export function openSource(bytes: Uint8Array, password?: string): OpenedSource {
  if (!looksLikePdf(bytes)) return { ok: false, code: 'NOT_A_PDF' }
  let doc: Mupdf.PDFDocument
  try {
    const opened = mupdfModule().Document.openDocument(bytes, 'application/pdf')
    const pdf = opened.asPDF()
    if (!pdf) {
      opened.destroy()
      return { ok: false, code: 'NOT_A_PDF' }
    }
    doc = pdf
  } catch {
    return { ok: false, code: 'CORRUPT' }
  }
  try {
    if (doc.needsPassword()) {
      if (!password) {
        doc.destroy()
        return { ok: false, code: 'PASSWORD_REQUIRED' }
      }
      if (doc.authenticatePassword(password) === 0) {
        doc.destroy()
        return { ok: false, code: 'WRONG_PASSWORD' }
      }
    }
    if (doc.countPages() < 1) {
      doc.destroy()
      return { ok: false, code: 'CORRUPT' }
    }
    return { ok: true, doc }
  } catch {
    doc.destroy()
    return { ok: false, code: 'CORRUPT' }
  }
}
