/** Types shared by the engine (workers), the renderer and tests. Plain data only. */

export type EngineErrorCode =
  | 'PASSWORD_REQUIRED'
  | 'WRONG_PASSWORD'
  | 'CORRUPT'
  | 'NOT_A_PDF'
  | 'OUT_OF_MEMORY'
  | 'RENDER_TOO_LARGE'
  | 'NO_SUCH_DOCUMENT'
  | 'NO_SUCH_PAGE'
  | 'WORKER_CRASHED'
  | 'PERMISSION_DENIED'
  | 'CANCELLED'
  | 'UNKNOWN'

export interface EngineError {
  readonly code: EngineErrorCode
  /** Readable, for the user. */
  readonly message: string
  /** Raw engine message, for logs. */
  readonly detail?: string
}

/**
 * Engine calls return results instead of throwing: Comlink only carries an
 * error's message across the worker boundary, and we need the code.
 */
export type EngineResult<T> =
  { readonly ok: true; readonly value: T } | { readonly ok: false; readonly error: EngineError }

export type DocumentPermission =
  'print' | 'copy' | 'edit' | 'annotate' | 'form' | 'accessibility' | 'assemble' | 'print-hq'

export type ViewRotation = 0 | 90 | 180 | 270

export interface DocInfo {
  readonly docId: string
  readonly pageCount: number
  readonly title: string | null
  readonly encrypted: boolean
  /** Which password opened it: none needed, the user (open) password, or the owner password. */
  readonly authenticatedAs: 'none' | 'user' | 'owner'
  readonly permissions: Readonly<Record<DocumentPermission, boolean>>
  /** MuPDF had to rebuild a broken xref. Incremental save is not possible. */
  readonly repaired: boolean
}

/** Page size in points, in MuPDF page space (see DECISIONS.md, coordinate spaces). */
export interface PageSize {
  readonly width: number
  readonly height: number
}

/** Where a link or outline entry points. Positions are MuPDF page space of the target page. */
export type LinkTarget =
  | { readonly kind: 'page'; readonly page: number; readonly x: number | null; readonly y: number | null }
  | { readonly kind: 'uri'; readonly uri: string }
  /** Internal link whose destination doesn't exist (e.g. a deleted page). */
  | { readonly kind: 'invalid'; readonly uri: string }

export interface PageLink {
  /** Hot area in MuPDF page space. */
  readonly rect: readonly [number, number, number, number]
  readonly target: LinkTarget
}

export interface OutlineNode {
  readonly title: string
  readonly target: LinkTarget | null
  readonly open: boolean
  readonly children: readonly OutlineNode[]
}

/** A rectangle in bitmap pixels of the full-page render (origin = its top-left). */
export type PixelRect = readonly [number, number, number, number]

export interface SearchHit {
  readonly page: number
  /** One quad per line of the match, in MuPDF page space. */
  readonly quads: readonly (readonly [number, number, number, number, number, number, number, number])[]
}

export interface SearchOptions {
  readonly caseSensitive?: boolean
  readonly regexp?: boolean
  readonly ignoreDiacritics?: boolean
}

/**
 * One line of page text in reading order. `quads` holds 8 numbers (MuPDF
 * page space) per UTF-16 code unit of `text`, so `text[i]` is drawn in
 * quads[8i .. 8i+7].
 */
export interface TextLine {
  readonly text: string
  readonly quads: readonly number[]
  /** Index of the text block (paragraph/column) the line belongs to. */
  readonly block: number
  readonly bbox: readonly [number, number, number, number]
  /** 0 = horizontal, 1 = vertical writing. */
  readonly wmode: number
}

export interface PageText {
  readonly page: number
  readonly lines: readonly TextLine[]
}

export interface TextSearchOptions {
  readonly caseSensitive?: boolean
  readonly wholeWord?: boolean
}

/** A search hit (M2): where it is, how to highlight it, how to select it, and its context. */
export interface TextHit {
  readonly page: number
  readonly start: { readonly line: number; readonly char: number }
  readonly end: { readonly line: number; readonly char: number }
  readonly quads: readonly (readonly number[])[]
  readonly snippet: { readonly before: string; readonly match: string; readonly after: string }
}

/** Edits that go through the command bus (M3+). Each is one journal operation. */
export type EditCommand = {
  readonly kind: 'rotatePage'
  readonly page: number
  readonly delta: 90 | -90 | 180
}

/** Undo/redo/dirty state of a document after an edit, undo, redo or save. */
export interface EditState {
  /** Bumped by every change to the document; render and text caches key on it. */
  readonly version: number
  readonly canUndo: boolean
  readonly canRedo: boolean
  readonly undoLabel: string | null
  readonly redoLabel: string | null
  /** Journal position; pass back to markSaved after the bytes are on disk. */
  readonly position: number
  readonly dirty: boolean
}

export interface SavedBytes {
  readonly bytes: Uint8Array
  /** What was actually written: incremental falls back to full for repaired files. */
  readonly mode: 'incremental' | 'full'
  readonly position: number
}

export interface RenderedPage {
  readonly width: number
  readonly height: number
  /** RGBA, premultiplied, opaque white background. Length = width × height × 4. */
  readonly pixels: Uint8ClampedArray<ArrayBuffer>
}
