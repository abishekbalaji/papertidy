import type { EngineError, EngineErrorCode, EngineResult } from '@shared/engine-types'
import { ENGINE_FAULT } from '@shared/util/wasm-guard'

const MESSAGES: Record<EngineErrorCode, string> = {
  PASSWORD_REQUIRED: 'This document is password protected.',
  WRONG_PASSWORD: 'That password is not correct.',
  CORRUPT: 'This file is damaged and could not be opened.',
  NOT_A_PDF: "This file isn't a PDF document.",
  OUT_OF_MEMORY: 'There is not enough memory to process this document.',
  RENDER_TOO_LARGE: 'This page is too large to display at this zoom level.',
  NO_SUCH_DOCUMENT: 'The document is no longer open.',
  NO_SUCH_PAGE: 'That page does not exist.',
  WORKER_CRASHED: 'The document engine stopped unexpectedly.',
  PERMISSION_DENIED: "This document's security settings don't allow this change.",
  CANCELLED: 'The operation was cancelled.',
  NO_CHANGE: 'Nothing needed changing.',
  READ_ONLY: 'This annotation is locked and can’t be changed.',
  NOT_FOUND: 'That annotation is no longer there.',
  UNSUPPORTED: 'This annotation can’t be changed that way.',
  BAD_XFDF: 'This isn’t an XFDF file PaperTidy can read.',
  ALL_PAGES: 'A document needs at least one page.',
  FIELD_NOT_FOUND: 'That form field is no longer there.',
  FIELD_READ_ONLY: 'This field is read-only.',
  BUTTON_ACTION: 'PaperTidy doesn’t run this button’s action: scripts and sending forms never run.',
  BAD_NAME: 'Field names can’t be empty or contain a full stop.',
  NAME_TAKEN: 'Another field already has that name.',
  MISSING_GLYPHS: 'This font can’t show some of the characters. Choose another font, such as Noto Sans.',
  BAD_LINK: 'A link goes to a page of this document, or to a web (http, https) or mail address.',
  BAD_IMAGE: 'Only PNG and JPEG images up to 50 MB can be added.',
  CONTENT_UNREADABLE: 'PaperTidy can’t read this page’s content well enough to change it.',
  BAD_VALUE: 'That value isn’t one of the field’s choices.',
  BAD_CROP: 'That crop leaves too little of the page, or goes outside it.',
  ALREADY_SIGNED: 'This signature field is already signed.',
  NOT_A_SIGNATURE_FIELD: 'That field isn’t a signature field.',
  SIGN_ENCRYPTED:
    'PaperTidy can’t sign a password-protected document yet. Save a copy without the password first, then sign that.',
  TEXT_NOT_FOUND: 'That text is no longer there.',
  REDACTIONS_PENDING:
    'This page has redaction marks. Apply or remove them before replacing text on it (replacing applies redaction).',
  UNKNOWN: 'Something went wrong while processing this document.'
}

export function engineError(code: EngineErrorCode, detail?: string): EngineError {
  return detail === undefined ? { code, message: MESSAGES[code] } : { code, message: MESSAGES[code], detail }
}

export function ok<T>(value: T): EngineResult<T> {
  return { ok: true, value }
}

export function fail<T>(code: EngineErrorCode, detail?: string): EngineResult<T> {
  return { ok: false, error: engineError(code, detail) }
}

/**
 * Maps an exception thrown by MuPDF (C errors arrive as plain Error messages)
 * or by the WASM runtime to an error code.
 */
export function classifyError(err: unknown, context: 'open' | 'other'): EngineError {
  const detail = err instanceof Error ? err.message : String(err)
  const msg = detail.toLowerCase()
  // A trap inside WASM, or a call after one: the host replaces the worker (D-047).
  if (detail.startsWith(ENGINE_FAULT) || (err instanceof Error && err.name === 'RuntimeError'))
    return engineError('WORKER_CRASHED', detail)
  if (
    err instanceof RangeError ||
    msg.includes('out of memory') ||
    msg.includes('oom') ||
    msg.includes('malloc')
  ) {
    return engineError('OUT_OF_MEMORY', detail)
  }
  if (context === 'open') return engineError('CORRUPT', detail)
  return engineError('UNKNOWN', detail)
}
