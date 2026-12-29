import type { ImagePageOptions } from './convert/convert'
import type { FontRef } from './text/fonts'
import type { TextAlign } from './text/text-layout'
import type { SignatureKind, SignaturePayload } from './signing/signatures'
import type { FormEntry } from './document/form-data'
import type { LabelRange } from './pages/page-labels'
import type { NewBookmark, OutlinePath } from './document/structure'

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
  /** A step found nothing to change (M12: the file can't be made smaller); not an error. */
  | 'NO_CHANGE'
  | 'READ_ONLY'
  | 'NOT_FOUND'
  | 'UNSUPPORTED'
  | 'BAD_XFDF'
  | 'ALL_PAGES'
  | 'BAD_CROP'
  | 'FIELD_NOT_FOUND'
  | 'FIELD_READ_ONLY'
  | 'BAD_VALUE'
  | 'BUTTON_ACTION'
  | 'BAD_NAME'
  | 'NAME_TAKEN'
  | 'MISSING_GLYPHS'
  | 'CONTENT_UNREADABLE'
  | 'BAD_IMAGE'
  | 'BAD_LINK'
  | 'ALREADY_SIGNED'
  | 'NOT_A_SIGNATURE_FIELD'
  | 'SIGN_ENCRYPTED'
  /** Edit Text (X1): the line changed or went since it was opened. */
  | 'TEXT_NOT_FOUND'
  /** Edit Text (X1): replacing removes text by redaction, which would apply the page's own marks too. */
  | 'REDACTIONS_PENDING'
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
  /** Signed signature fields in the file as opened (M9): saves must keep them valid. */
  readonly signatures: number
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
export type EditCommand =
  | {
      readonly kind: 'rotatePage'
      readonly page: number
      readonly delta: 90 | -90 | 180
    }
  | {
      /** Rotates several pages (M5 organizer). */
      readonly kind: 'rotatePages'
      readonly pages: readonly number[]
      readonly delta: 90 | -90 | 180
    }
  | {
      /** Moves pages, in document order, before page `to` (0..count; count = the end). */
      readonly kind: 'movePages'
      readonly pages: readonly number[]
      readonly to: number
    }
  | {
      readonly kind: 'deletePages'
      readonly pages: readonly number[]
    }
  | {
      /** Copies each page right after itself. */
      readonly kind: 'duplicatePages'
      readonly pages: readonly number[]
    }
  | {
      /** Blank pages (size in points) before page `at` (0..count). */
      readonly kind: 'insertBlankPages'
      readonly at: number
      readonly count: number
      readonly width: number
      readonly height: number
    }
  | {
      /**
       * Crops pages (M5): each page's new crop box in page space (as its
       * size reports it), or null to show the whole page again.
       */
      readonly kind: 'cropPages'
      readonly boxes: readonly {
        readonly page: number
        readonly rect: readonly [number, number, number, number] | null
      }[]
    }
  | {
      /**
       * Resizes pages (M5) to a size as they are shown, in points: the
       * content is scaled to fit and centred; annotations move with it.
       */
      readonly kind: 'resizePages'
      readonly items: readonly { readonly page: number; readonly width: number; readonly height: number }[]
    }
  | {
      /** Fills a text or choice field (M6): text, one option, or several (multi-select list). */
      readonly kind: 'setFieldValue'
      readonly page: number
      /** A widget of the field. */
      readonly id: number
      readonly value: string | readonly string[]
    }
  | {
      /** Form designer (M6): a new field at `rect` (page space); a radio button joins `group`'s group. */
      readonly kind: 'addField'
      readonly page: number
      readonly field: NewFieldKind
      readonly rect: readonly [number, number, number, number]
      readonly group: number | null
    }
  | {
      /** Form designer (M6): a field's name, default value, flags, font size, options, export value. */
      readonly kind: 'setFieldProps'
      readonly page: number
      readonly id: number
      readonly props: FieldProps
    }
  | {
      /** Form designer (M6): deletes widgets (a field with none left goes too). */
      readonly kind: 'deleteFields'
      readonly page: number
      readonly ids: readonly number[]
    }
  | {
      /** Imports form data by full field name (M6): JSON, FDF, XFDF. */
      readonly kind: 'importFormData'
      readonly entries: readonly FormEntry[]
    }
  | {
      /** Resets every field to its default (M6). */
      readonly kind: 'resetForm'
    }
  | {
      /** Presses a push button: its ResetForm action runs; other actions never do (M6). */
      readonly kind: 'pressButton'
      readonly page: number
      readonly id: number
    }
  | {
      /** Toggles a check box; turns a radio button on (M6). */
      readonly kind: 'toggleField'
      readonly page: number
      readonly id: number
    }
  | {
      /**
       * Title, author, subject and keywords (M13), in Info and XMP together.
       * `at` is the modification time (ms) and `offset` the UTC offset in minutes.
       */
      readonly kind: 'setMetadata'
      readonly title: string
      readonly author: string
      readonly subject: string
      readonly keywords: string
      readonly at: number
      readonly offset: number
    }
  | {
      /** A page holding one image (M14, Paste Image as New Page), inserted before page `at`. */
      readonly kind: 'insertImagePage'
      readonly at: number
      /** An image file MuPDF reads (the clipboard gives PNG). */
      readonly image: Uint8Array
      readonly options: ImagePageOptions
    }
  | {
      /** Replaces the page labels (M5); no ranges: plain page numbers. */
      readonly kind: 'setPageLabels'
      readonly ranges: readonly LabelRange[]
    }
  | {
      /** Adds a bookmark (M16) as child `index` of `parent`. */
      readonly kind: 'addBookmark'
      readonly parent: OutlinePath
      readonly index: number
      readonly bookmark: NewBookmark
    }
  | { readonly kind: 'renameBookmark'; readonly path: OutlinePath; readonly title: string }
  | {
      /** Moves a bookmark (with its children) to be child `index` of `parent` (index without it). */
      readonly kind: 'moveBookmark'
      readonly from: OutlinePath
      readonly parent: OutlinePath
      readonly index: number
    }
  | { readonly kind: 'deleteBookmarks'; readonly paths: readonly OutlinePath[] }
  | {
      /** Attaches a file to the document (M16); `at` is the time it was added (ms). */
      readonly kind: 'addAttachment'
      readonly name: string
      readonly mime: string
      readonly bytes: Uint8Array
      readonly modified: number
      readonly at: number
    }
  | { readonly kind: 'removeAttachment'; readonly key: string }
  | {
      /** Bookmarks from headings (M16): replace the outline or add after it. */
      readonly kind: 'setBookmarks'
      readonly items: readonly NewBookmark[]
      readonly mode: 'replace' | 'append'
    }
  | {
      /** Copies pages of another PDF (0-based, in this order) before page `at`. */
      readonly kind: 'insertPagesFrom'
      readonly at: number
      readonly source: Uint8Array
      readonly password?: string
      readonly pages: readonly number[]
    }
  | {
      /** Adds a text box as page content (M8): top-left (x, y) in page space, `width` wide; its height fits the text. */
      readonly kind: 'addTextBox'
      readonly page: number
      readonly at: { readonly x: number; readonly y: number; readonly width: number }
      readonly spec: TextBoxSpec
      /** The font file, for fonts that are embedded (not the standard 14). */
      readonly fontBytes?: Uint8Array
    }
  | {
      /**
       * Edits one line of the page's own text (X1, D-045): in place in its
       * own font when it can, else replaced (the old glyphs removed by
       * text-only redaction, the new text added in `fallback`).
       */
      readonly kind: 'replaceTextLine'
      readonly page: number
      /** The line as textLineAt gave it: found again by its box and text. */
      readonly line: { readonly bbox: readonly [number, number, number, number]; readonly text: string }
      readonly text: string
      /** The font for a replacement. */
      readonly fallback: FontRef
      readonly fontBytes?: Uint8Array
    }
  | {
      /** Rewrites a text box PaperTidy added (M8); its top-left stays. */
      readonly kind: 'editTextBox'
      readonly page: number
      readonly id: number
      readonly spec: TextBoxSpec
      /** A new width (resizing); missing keeps the old one. */
      readonly width?: number
      readonly fontBytes?: Uint8Array
    }
  | {
      /** Moves content PaperTidy added (M8) by a page-space offset. */
      readonly kind: 'moveContent'
      readonly page: number
      readonly ids: readonly number[]
      readonly dx: number
      readonly dy: number
    }
  | {
      /** Adds a link over a page-space box (M8). */
      readonly kind: 'addLink'
      readonly page: number
      readonly rect: readonly [number, number, number, number]
      readonly target: LinkEditTarget
    }
  | {
      /** Moves or resizes a link, or changes where it goes (M8). */
      readonly kind: 'editLink'
      readonly page: number
      readonly id: number
      readonly rect?: readonly [number, number, number, number]
      readonly target?: LinkEditTarget
    }
  | {
      readonly kind: 'deleteLinks'
      readonly page: number
      readonly ids: readonly number[]
    }
  | {
      /** Fits content (an image) into a new page-space box (M8). */
      readonly kind: 'resizeContent'
      readonly page: number
      readonly id: number
      readonly rect: readonly [number, number, number, number]
    }
  | {
      /** Places a PNG or JPEG in a page-space box (M8). */
      readonly kind: 'addImage'
      readonly page: number
      readonly rect: readonly [number, number, number, number]
      readonly image: Uint8Array
    }
  | {
      /** Replaces an image (PaperTidy's or the page's own) with another, fitted in the same box (M8). */
      readonly kind: 'replaceImage'
      readonly page: number
      readonly id: number
      readonly image: Uint8Array
    }
  | {
      /** Removes content PaperTidy added, or an image of the page (M8). */
      readonly kind: 'deleteContent'
      readonly page: number
      readonly ids: readonly number[]
    }
  | {
      /** Places a signature or initials from the library as a stamp (M7). */
      readonly kind: 'addSignature'
      readonly page: number
      readonly signature: SignatureKind
      readonly payload: SignaturePayload
      /** Page space. */
      readonly center: readonly [number, number]
      /** Points, before turning. */
      readonly width: number
      /** Degrees clockwise. */
      readonly rotation: number
      readonly author: string
    }
  | {
      /** Turns a placed signature about its centre (M7). */
      readonly kind: 'rotateSignature'
      readonly page: number
      readonly id: number
      /** Degrees clockwise. */
      readonly rotation: number
    }
  | {
      /**
       * Marks for redaction (M10): text by its quads (page space, one per
       * line) or an area. Marks are Redact annotations until applied.
       */
      readonly kind: 'addRedactions'
      readonly items: readonly {
        readonly page: number
        readonly quads?: readonly (readonly number[])[]
        readonly rect?: readonly [number, number, number, number]
      }[]
    }
  | {
      /** Removes redaction marks (M10), on any pages, as one step. */
      readonly kind: 'removeRedactions'
      readonly items: readonly { readonly page: number; readonly ids: readonly number[] }[]
    }
  | {
      /** Adds annotations, possibly on several pages (a highlight across a page break). */
      readonly kind: 'addAnnotations'
      readonly items: readonly { readonly page: number; readonly spec: AnnotSpec }[]
    }
  | {
      /** Moves annotations of one page by a page-space offset (their own appearance moves with them). */
      readonly kind: 'moveAnnotations'
      readonly page: number
      readonly ids: readonly number[]
      readonly dx: number
      readonly dy: number
    }
  | {
      /** Resizes one annotation to new bounds (page space). */
      readonly kind: 'resizeAnnotation'
      readonly page: number
      readonly id: number
      readonly rect: readonly [number, number, number, number]
    }
  | {
      /**
       * M21: pastes annotations copied with copyAnnotations (a one-page PDF)
       * onto a page: the group's top-left at `at` (page space), or where it
       * was on its own page when null.
       */
      readonly kind: 'pasteAnnotations'
      readonly page: number
      readonly data: Uint8Array
      readonly at: ShapePoint | null
      readonly count: number
    }
  | {
      /** M21: moves a polyline's or polygon's vertices (all of them, in order). */
      readonly kind: 'setVertices'
      readonly page: number
      readonly id: number
      readonly vertices: readonly ShapePoint[]
    }
  | {
      /** Moves a line's end points. */
      readonly kind: 'setLineEnds'
      readonly page: number
      readonly id: number
      readonly line: readonly [ShapePoint, ShapePoint]
    }
  | {
      /** Replies to an annotation (a note's thread): a note that points to it with /IRT. */
      readonly kind: 'addReply'
      readonly page: number
      readonly parentId: number
      readonly contents: string
      readonly author: string
    }
  | {
      /** Imports annotations from XFDF (replacing ones with the same name). */
      readonly kind: 'importXfdf'
      readonly xml: string
    }
  | {
      /** Changes properties of annotations of one page. */
      readonly kind: 'setAnnotationProps'
      readonly page: number
      readonly ids: readonly number[]
      readonly props: AnnotProps
    }
  | {
      /** Changes an annotation's text (note, comment, free-text box). */
      readonly kind: 'setAnnotationContents'
      readonly page: number
      readonly id: number
      readonly contents: string
    }
  | {
      /** The ink eraser: new strokes for ink annotations of one page; none left deletes it. */
      readonly kind: 'eraseInk'
      readonly page: number
      readonly edits: readonly { readonly id: number; readonly ink: readonly (readonly ShapePoint[])[] }[]
    }
  | {
      /** Deletes annotations of one page, with their replies and pop-ups. */
      readonly kind: 'deleteAnnotations'
      readonly page: number
      readonly ids: readonly number[]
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

/**
 * What an edit, undo or redo changed: the pages to re-render, and whether
 * their text (selection, search, links) may have changed too.
 */
export interface PageChange {
  /** 'all' after something document-wide (reload, page count change). */
  readonly pages: readonly number[] | 'all'
  readonly text: boolean
  /**
   * Pages were added, removed or moved (M5): for each page now, its index
   * before, or -1 for a new page (`shared/page-order`). Text changes too.
   */
  readonly order?: readonly number[]
  /** Page labels changed (M5): the viewer reloads them. */
  readonly labels?: boolean
  /** Bookmarks or attachments changed (M16): their panels reload; no page re-renders. */
  readonly structure?: boolean
  /** Page content was removed (X1): an incremental save would keep it in the file, so the next save is full. */
  readonly removes?: boolean
}

export interface EditResult {
  readonly state: EditState
  readonly change: PageChange
  /** Ids of annotations this step created (to select them). */
  readonly created?: readonly number[]
}

/** Where a link PaperTidy writes goes (M8): a page of this document, or a web or mail address. */
export type LinkEditTarget =
  { readonly kind: 'page'; readonly page: number } | { readonly kind: 'uri'; readonly uri: string }

/** A link as Edit Content shows it (M8). `other`: a target PaperTidy can't edit (named, remote, script…). */
export interface EditableLink {
  /** The link annotation's object number. */
  readonly id: number
  /** Page space. */
  readonly rect: readonly [number, number, number, number]
  readonly target: LinkEditTarget | { readonly kind: 'other' }
}

/** A text box PaperTidy adds as page content (M8). */
export interface TextBoxSpec {
  readonly text: string
  readonly font: FontRef
  /** Points. */
  readonly size: number
  /** RGB, 0..1. */
  readonly color: readonly [number, number, number]
  readonly align: TextAlign
}

/** A line of the page's own text, for Edit Text (X1, D-045). Geometry in page space. */
export interface TextLineInfo {
  readonly page: number
  readonly text: string
  readonly bbox: readonly [number, number, number, number]
  /** The first character's origin (on the baseline). */
  readonly origin: readonly [number, number]
  /** The baseline's direction (a unit vector). */
  readonly dir: readonly [number, number]
  readonly size: number
  /** RGB, 0..1. */
  readonly color: readonly [number, number, number]
  readonly font: {
    /** Without a subset prefix. */
    readonly name: string
    readonly bold: boolean
    readonly italic: boolean
    readonly serif: boolean
    readonly mono: boolean
  }
  /**
   * Edits in place, in its own font, as long as the new text uses only
   * `chars`; null when it can't be edited in place at all (see `reason`).
   */
  readonly inPlace: { readonly chars: string } | null
  readonly reason: string | null
}

/** Content PaperTidy added to a page (M8), as the edit-content layer shows it. */
export interface ContentObjectInfo {
  /** The form XObject's object number: stable through undo, redo and saves. */
  readonly id: number
  readonly kind: 'text' | 'image' | 'other'
  /** PaperTidy added it, or it is an image in the page's own content (M8). */
  readonly source: 'papertidy' | 'page'
  /** False for images inside forms (often shared between pages): shown, not changed. */
  readonly editable: boolean
  /** Page-space box (MuPDF page space). */
  readonly rect: readonly [number, number, number, number]
  /** Its size before any turning, in points. */
  readonly width: number
  readonly height: number
  readonly text?: TextBoxSpec
}

/** What every new annotation carries (M4). */
interface SpecBase {
  readonly author: string
  readonly color: AnnotColor
  /** 0..1 */
  readonly opacity: number
  readonly contents?: string
}

export type MarkupType = 'Highlight' | 'Underline' | 'StrikeOut' | 'Squiggly'

export type ShapePoint = readonly [number, number]

/** A new annotation, as the renderer asks for it. Geometry in page space. */
export type AnnotSpec =
  | (SpecBase & {
      readonly type: MarkupType
      /** MuPDF quads [ulx, uly, urx, ury, llx, lly, lrx, lry], one per line segment. */
      readonly quads: readonly (readonly number[])[]
    })
  | (SpecBase & {
      readonly type: 'Square' | 'Circle'
      readonly rect: readonly [number, number, number, number]
      readonly borderWidth: number
      /** Fill; [] for none. */
      readonly interiorColor: AnnotColor
    })
  | (SpecBase & {
      readonly type: 'Line'
      readonly line: readonly [ShapePoint, ShapePoint]
      readonly borderWidth: number
      /** e.g. { start: 'None', end: 'OpenArrow' } for an arrow. */
      readonly lineEndings: { readonly start: string; readonly end: string }
    })
  | (SpecBase & {
      /**
       * A free-text box. `color` is the text colour (the border is drawn in
       * it too, MuPDF's way, S11); `background` [] for none.
       */
      readonly type: 'FreeText'
      readonly rect: readonly [number, number, number, number]
      /** A PDF base-14 font: Helv, TiRo or Cour. */
      readonly font: string
      readonly size: number
      readonly background: AnnotColor
      readonly borderWidth: number
      /**
       * Typewriter text (Fill & Sign, M7): the box fits its text and grows as
       * it is typed; `rect` gives its top-left.
       */
      readonly intent?: 'FreeTextTypeWriter'
    })
  | (SpecBase & {
      /** A stamp: one of the standard ones (icon), or a PNG/JPEG image. */
      readonly type: 'Stamp'
      readonly rect: readonly [number, number, number, number]
      readonly icon?: string
      readonly image?: Uint8Array
    })
  | (SpecBase & {
      /** A sticky note: an icon at `at` (its top-left), with a pop-up. */
      readonly type: 'Text'
      readonly at: ShapePoint
      /** Note icon: Comment, Note, Help, Insert, Key, NewParagraph, Paragraph. */
      readonly icon: string
    })
  | (SpecBase & {
      readonly type: 'Ink'
      /** Strokes of page-space points, already smoothed. */
      readonly ink: readonly (readonly ShapePoint[])[]
      readonly borderWidth: number
    })
  | (SpecBase & {
      readonly type: 'PolyLine' | 'Polygon'
      readonly vertices: readonly ShapePoint[]
      readonly borderWidth: number
      readonly interiorColor: AnnotColor
    })

/** Properties to change on annotations (the properties panel, M4). Missing = unchanged. */
export interface AnnotProps {
  /** Stroke / markup / note colour; for free text, its background. */
  readonly color?: AnnotColor
  /** Fill of rectangles, ellipses and polygons. */
  readonly interiorColor?: AnnotColor
  readonly opacity?: number
  readonly borderWidth?: number
  readonly borderStyle?: 'Solid' | 'Dashed'
  readonly lineEndings?: { readonly start: string; readonly end: string }
  /** Free text: any of font name, size and text colour. */
  readonly font?: { readonly name?: string; readonly size?: number; readonly color?: AnnotColor }
  readonly author?: string
}

/** A colour as PDF stores it: [] none, [g], [r, g, b] or [c, m, y, k], each 0..1. */
export type AnnotColor = readonly number[]

/**
 * One annotation as the renderer sees it (M4). Geometry is in page space
 * (top-left origin, /Rotate applied). `id` is the PDF object number: stable
 * through undo, redo and saves (spike S16).
 */
export interface AnnotInfo {
  readonly id: number
  readonly page: number
  /** PDF /Subtype, e.g. "Highlight". Unknown types come through as they are. */
  readonly type: string
  /** Visual bounds in page space. */
  readonly rect: readonly [number, number, number, number]
  readonly quads?: readonly (readonly number[])[]
  readonly ink?: readonly (readonly (readonly [number, number])[])[]
  readonly vertices?: readonly (readonly [number, number])[]
  readonly line?: readonly [readonly [number, number], readonly [number, number]]
  readonly lineEndings?: { readonly start: string; readonly end: string }
  readonly color: AnnotColor
  readonly interiorColor: AnnotColor
  readonly opacity: number
  readonly borderWidth: number
  readonly borderStyle: string
  readonly author: string
  readonly contents: string
  /** Epoch ms, or null when the file has no (valid) date. */
  readonly created: number | null
  readonly modified: number | null
  readonly icon: string
  /** FreeText: font name, size and text colour from /DA. */
  readonly font?: { readonly name: string; readonly size: number; readonly color: AnnotColor }
  /** /IT, e.g. "FreeTextTypeWriter"; missing when none. */
  readonly intent?: string
  /** One of PaperTidy's signatures (M7): its kind and rotation (degrees clockwise). */
  readonly signature?: {
    readonly kind: SignatureKind
    readonly rotation: number
    /** Width / height before turning. */
    readonly aspect: number
  }
  /** The annotation this one replies to (/IRT), as an id. */
  readonly inReplyTo: number | null
  /** /RT: "R" for a reply, "Group" for grouped annotations. */
  readonly replyType: string | null
  /** Review state of a reply (/State), e.g. "Accepted"; null if none. */
  readonly state: string | null
  /** /NM, the annotation's unique name (used to match XFDF imports). */
  readonly name: string
  readonly flags: number
  readonly hidden: boolean
  /** Locked or read-only (flags): no changes at all. */
  readonly locked: boolean
  /** PaperTidy can edit it: a supported type, and not locked. */
  readonly editable: boolean
  /** PaperTidy may delete it (any type, unless locked). */
  readonly deletable: boolean
  /** Can be dragged to a new place (editable, and not text markup). */
  readonly movable: boolean
  /** Has resize handles (boxes, ink, polylines, stamps; lines use end points). */
  readonly resizable: boolean
  readonly hasPopup: boolean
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

/** How Split cuts a document (M5). Pages are 0-based. */
export type SplitPlan =
  | { readonly mode: 'ranges'; readonly groups: readonly (readonly number[])[] }
  | { readonly mode: 'every'; readonly pages: number }
  | { readonly mode: 'bookmarks' }
  | { readonly mode: 'size'; readonly maxBytes: number }

/** One file Split makes: a name suffix and its bytes. */
export interface SplitOutput {
  readonly label: string
  readonly pages: number
  readonly bytes: ArrayBuffer
}

/** A file to merge or interleave (M5): its bytes, password if locked, and which pages (0-based, in order). */
export interface MergeSource {
  readonly name: string
  readonly bytes: Uint8Array
  readonly password?: string
  readonly pages: readonly number[]
}

/** N-up (M5): how pages are put on sheets. */
export interface NUpOptions {
  readonly perSheet: 2 | 4
  /** Sheet size in points; null: page 1's size (turned for 2-up). */
  readonly sheet: { readonly width: number; readonly height: number } | null
  /** Fill each row first, or each column first. */
  readonly order: 'across' | 'down'
  /** Around the sheet and between pages, in points. */
  readonly margin: number
  readonly borders: boolean
}

/** A form field's type (M6). */
export type FieldKind = 'text' | 'checkbox' | 'radio' | 'combo' | 'list' | 'signature' | 'button'

/** One widget of a form field: a place on a page to fill (M6). */
export interface FieldInfo {
  /** The widget's object number. */
  readonly id: number
  readonly page: number
  /** Page space. */
  readonly rect: readonly [number, number, number, number]
  /** Fully qualified ("address.city"). */
  readonly name: string
  readonly kind: FieldKind
  /** Text, the chosen option's export value, a button's state ("Off" or its on-value), or "signed" for a signed signature field. */
  readonly value: string
  /** What Reset Form sets (/DV): text, an option, or a button state. */
  readonly defaultValue: string
  /** All chosen options of a multi-select list (else the value, or nothing). */
  readonly values: readonly string[]
  /** Choices: what's shown and what's stored. */
  readonly options: readonly { readonly label: string; readonly value: string }[]
  /** Check boxes and radio buttons: this widget's "on" state. */
  readonly onValue: string
  readonly checked: boolean
  readonly multiline: boolean
  readonly comb: boolean
  /** 0: no limit. */
  readonly maxLen: number
  readonly password: boolean
  readonly readOnly: boolean
  readonly required: boolean
  readonly multiSelect: boolean
  /** A combo box that takes typed text. */
  readonly editable: boolean
  /** A push button's action: only reset runs (scripts and sending forms never do). */
  readonly action: 'reset' | 'submit' | 'script' | 'other' | null
  /** From /DA; 0 means the size fits the field. */
  readonly fontSize: number
  /** 0 left, 1 centred, 2 right. */
  readonly align: 0 | 1 | 2
  readonly tooltip: string
}

/** A field in tab order (M6). */
export interface FieldRef {
  readonly id: number
  readonly page: number
  /** Page space (to scroll to it). */
  readonly rect: readonly [number, number, number, number]
  readonly name: string
  readonly kind: FieldKind
  readonly readOnly: boolean
  readonly required: boolean
}

/** What the form bar tells (M6). */
export interface FormInfo {
  /** Top-level fields in /AcroForm. */
  readonly fields: number
  /** JavaScript that PaperTidy never runs (calculations, checks, document scripts). */
  readonly scripts: boolean
  readonly xfa: 'none' | 'hybrid' | 'pure'
}

/** Fields the form designer makes (M6 Part B). */
export type NewFieldKind = 'text' | 'checkbox' | 'radio' | 'combo' | 'signature'

/** What the field properties panel changes (M6 Part B); absent keys stay as they are. */
export interface FieldProps {
  readonly name?: string
  readonly defaultValue?: string
  readonly required?: boolean
  /** 0: fit the field. */
  readonly fontSize?: number
  readonly options?: readonly string[]
  /** A check box's or radio button's on-value. */
  readonly exportValue?: string
  readonly multiline?: boolean
}

/** A redaction mark (M10) as the Redact panel lists it. */
export interface MarkInfo {
  readonly page: number
  /** The Redact annotation's object number. */
  readonly id: number
  /** The boxes it covers, page space. */
  readonly boxes: readonly (readonly [number, number, number, number])[]
  /** The text under it (empty for an area with no text). */
  readonly text: string
  /** It covers the whole page. */
  readonly wholePage: boolean
}
