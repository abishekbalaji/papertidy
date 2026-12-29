import { documentProperties, fontsOnPages } from './document/properties'
import type { DocumentProperties, FontInfo } from '@shared/document/properties'
import type * as Mupdf from 'mupdf'
import type {
  AnnotInfo,
  DocInfo,
  DocumentPermission,
  EditCommand,
  EditResult,
  EditState,
  EngineResult,
  FieldInfo,
  ContentObjectInfo,
  EditableLink,
  FieldRef,
  FormInfo,
  LinkTarget,
  OutlineNode,
  PageChange,
  PageLink,
  PageSize,
  PageText,
  PixelRect,
  RenderedPage,
  SavedBytes,
  SearchHit,
  SearchOptions,
  TextHit,
  TextSearchOptions,
  ViewRotation
} from '@shared/engine-types'
import { renderBox, viewMatrix } from '@shared/geometry'
import { classifyError, fail, ok } from './core/errors'
import { joinLines, searchPage } from '@shared/text/text'
import { PageTextCache, extractLines } from './text/text'
import { readAnnotations, provideMupdf } from './annotations/annotations'
import { exportXfdf } from './annotations/xfdf'
import { copyAnnotations, type CopiedAnnotations } from './annotations/annot-clipboard'
import { looksLikePdf, openSource } from './core/source'
import { readLabelRanges } from './pages/labels'
import { attachmentBytes, listAttachments } from './structure/attachments'
import { readLayers, showLayer } from './structure/layers'
import type { AttachmentInfo, AttachmentRef, LayerInfo } from '@shared/document/structure'
import { formIndex, formInfo, pageFields } from './forms/forms'
import { countSignatures } from './annotations/flatten'
import { listContentObjects, missingGlyphs } from './content/content-objects'
import { listLinks } from './content/links-edit'
import type { FontRef } from '@shared/text/fonts'
import { formValues } from './forms/fill'
import { countSignedFields, signatureFields, verifySignatures } from './signing/verify-signatures'
import type { SignatureDetails, SignatureField, SignatureTarget } from '@shared/signing/digital-signatures'
import { checkTarget, prepareSignature } from './signing/sign-fields'
import { listMarks } from './redaction/redact'
import type { MarkInfo, TextLineInfo } from '@shared/engine-types'
import { lineAt, lineInfo, stextLines, verdict } from './content/text-edit'
import type { FormEntry } from '@shared/document/form-data'
import { labelsFor, type LabelRange } from '@shared/pages/page-labels'

export { looksLikePdf }
import { invertOrder, removesPages } from '@shared/pages/page-order'
import {
  ALL_CHANGED,
  commandCheck,
  commandLabel,
  commandPermission,
  commandTouches,
  commandResyncs,
  editState,
  mutate,
  newTrack,
  recordStep,
  type EditTrack
} from './edit'

export type MupdfModule = typeof Mupdf

/** mupdf.d.ts doesn't export its OutlineItem type. */
type MupdfOutlineItem = NonNullable<ReturnType<Mupdf.PDFDocument['loadOutline']>>[number]

const PERMISSIONS: readonly DocumentPermission[] = [
  'print',
  'copy',
  'edit',
  'annotate',
  'form',
  'accessibility',
  'assemble',
  'print-hq'
]

/** Largest bitmap we'll allocate for one render (WASM heap is capped at 2 GiB). */
export const MAX_RENDER_PIXELS = 40_000_000

interface OpenDoc {
  readonly doc: Mupdf.PDFDocument
  /** Kept current: page operations change the page count. */
  info: DocInfo
  readonly track: EditTrack
  /** The bytes it was opened from, kept only when it has signatures to verify (M9). */
  readonly source: Uint8Array | null
  /** The verification of `source`, done once. */
  verified?: Promise<SignatureField[]> | undefined
}

/**
 * The PDF engine. Pure TS over MuPDF.js: no DOM, no Electron, so it runs in a
 * Web Worker and in plain Node (tests, CLI). One instance per MuPDF runtime.
 */
export class Engine {
  private readonly docs = new Map<string, OpenDoc>()
  private readonly text = new PageTextCache()

  constructor(private readonly mupdf: MupdfModule) {
    provideMupdf(mupdf)
  }

  /**
   * `startVersion` keeps versions increasing across reopenings of one tab
   * (a restarted worker), so renders cached for older content never match.
   */
  open(
    docId: string,
    bytes: Uint8Array | ArrayBuffer,
    password?: string,
    startVersion = 1
  ): EngineResult<DocInfo> {
    const data = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes)
    if (!looksLikePdf(data)) return fail('NOT_A_PDF')

    let doc: Mupdf.PDFDocument
    try {
      const opened = this.mupdf.Document.openDocument(data, 'application/pdf')
      const pdf = opened.asPDF()
      if (!pdf) {
        opened.destroy()
        return fail('NOT_A_PDF')
      }
      doc = pdf
    } catch (err) {
      return { ok: false, error: classifyError(err, 'open') }
    }

    try {
      // needsPassword() is false for owner-restricted files (empty user
      // password), so "encrypted" comes from the encryption metadata.
      const encryption = doc.getMetaData('encryption')
      const encrypted = encryption !== undefined && encryption !== 'None'
      let authenticatedAs: DocInfo['authenticatedAs'] = 'none'
      if (doc.needsPassword()) {
        // MuPDF will happily load pages of a locked document; we must gate it.
        if (password === undefined || password === '') {
          doc.destroy()
          return fail('PASSWORD_REQUIRED')
        }
        const level = doc.authenticatePassword(password)
        if (level === 0) {
          doc.destroy()
          return fail('WRONG_PASSWORD')
        }
        authenticatedAs = (level & 4) !== 0 ? 'owner' : 'user'
      } else if (encrypted && password) {
        // Restricted file: an owner password lifts the restrictions.
        if ((doc.authenticatePassword(password) & 4) !== 0) authenticatedAs = 'owner'
      }

      const pageCount = doc.countPages()
      const permissions = Object.fromEntries(PERMISSIONS.map((p) => [p, doc.hasPermission(p)])) as Record<
        DocumentPermission,
        boolean
      >
      const title = doc.getMetaData('info:Title') ?? null

      const info: DocInfo = {
        docId,
        pageCount,
        title: title === '' ? null : title,
        encrypted,
        authenticatedAs,
        permissions,
        repaired: doc.wasRepaired(),
        signatures: countSignedFields(doc)
      }
      this.close(docId)
      // Rule 8: never run a PDF's JavaScript. The WASM build has none (S27); this keeps it so.
      if (doc.isJSSupported()) doc.disableJS()
      // Undo/redo is MuPDF's journal (D-005).
      doc.enableJournal()
      this.docs.set(docId, {
        doc,
        info,
        track: newTrack(startVersion),
        source: info.signatures > 0 ? data : null
      })
      return ok(info)
    } catch (err) {
      doc.destroy()
      return { ok: false, error: classifyError(err, 'open') }
    }
  }

  info(docId: string): EngineResult<DocInfo> {
    const d = this.docs.get(docId)
    return d ? ok(d.info) : fail('NO_SUCH_DOCUMENT')
  }

  pageSize(docId: string, pageIndex: number): EngineResult<PageSize> {
    return this.withPage(docId, pageIndex, (page) => {
      const [x0, y0, x1, y1] = page.getBounds()
      return ok({ width: x1 - x0, height: y1 - y0 })
    })
  }

  /** Every page's size, for laying out the scroll view. ~17 ms for 1500 pages. */
  /**
   * Unlocks an open document with its permissions password (M13): the
   * restrictions are lifted for this session. Another password (or the
   * open password) is refused as WRONG_PASSWORD; nothing changes then.
   */
  authenticate(docId: string, password: string): EngineResult<DocInfo> {
    const d = this.docs.get(docId)
    if (!d) return fail('NO_SUCH_DOCUMENT')
    if ((d.doc.authenticatePassword(password) & 4) === 0) return fail('WRONG_PASSWORD')
    const permissions = Object.fromEntries(PERMISSIONS.map((p) => [p, d.doc.hasPermission(p)])) as Record<
      DocumentPermission,
      boolean
    >
    d.info = { ...d.info, authenticatedAs: 'owner', permissions }
    return { ok: true, value: d.info }
  }

  /** File > Document Properties… (M13): Info, dates, version, tagging, security. */
  properties(docId: string): EngineResult<DocumentProperties> {
    const d = this.docs.get(docId)
    if (!d) return fail('NO_SUCH_DOCUMENT')
    try {
      return { ok: true, value: documentProperties(d.doc, d.info.authenticatedAs) }
    } catch (err) {
      return { ok: false, error: classifyError(err, 'other') }
    }
  }

  /** The fonts pages [from, to) use (M13); the dialog asks in chunks, as search does (D-010). */
  fonts(docId: string, from: number, to: number): EngineResult<(FontInfo & { readonly id: number })[]> {
    const d = this.docs.get(docId)
    if (!d) return fail('NO_SUCH_DOCUMENT')
    try {
      return { ok: true, value: fontsOnPages(d.doc, from, to) }
    } catch (err) {
      return { ok: false, error: classifyError(err, 'other') }
    }
  }

  pageSizes(docId: string): EngineResult<PageSize[]> {
    const d = this.docs.get(docId)
    if (!d) return fail('NO_SUCH_DOCUMENT')
    const sizes: PageSize[] = []
    for (let i = 0; i < d.info.pageCount; i++) {
      const r = this.pageSize(docId, i)
      if (!r.ok) return r
      sizes.push(r.value)
    }
    return ok(sizes)
  }

  /** Links on a page with resolved targets. */
  pageLinks(docId: string, pageIndex: number): EngineResult<PageLink[]> {
    const d = this.docs.get(docId)
    if (!d) return fail('NO_SUCH_DOCUMENT')
    return this.withPage(docId, pageIndex, (page) => {
      const links: PageLink[] = []
      for (const link of page.getLinks()) {
        try {
          const [x0, y0, x1, y1] = link.getBounds()
          links.push({
            rect: [x0, y0, x1, y1],
            target: this.resolveTarget(d.doc, link.getURI(), link.isExternal())
          })
        } finally {
          link.destroy()
        }
      }
      return ok(links)
    })
  }

  /** The document outline (bookmarks), or an empty list. */
  outline(docId: string): EngineResult<OutlineNode[]> {
    const d = this.docs.get(docId)
    if (!d) return fail('NO_SUCH_DOCUMENT')
    try {
      const doc = d.doc
      const convert = (items: readonly MupdfOutlineItem[]): OutlineNode[] =>
        items.map((item) => ({
          title: item.title ?? '',
          open: item.open,
          target: item.uri ? this.resolveTarget(doc, item.uri, !item.uri.startsWith('#')) : null,
          children: convert(item.down ?? [])
        }))
      return ok(convert(doc.loadOutline() ?? []))
    } catch (err) {
      return { ok: false, error: classifyError(err, 'other') }
    }
  }

  /**
   * Renders a page at `scale` (1 = 72 dpi; pass zoom × devicePixelRatio) with
   * an extra view-only rotation. Annotations and widgets are included.
   */
  renderPage(
    docId: string,
    pageIndex: number,
    scale: number,
    rotation: ViewRotation,
    clip?: PixelRect
  ): EngineResult<RenderedPage> {
    if (!(scale > 0) || !Number.isFinite(scale)) return fail('UNKNOWN', `invalid scale ${scale}`)
    return this.withPage(docId, pageIndex, (page) => {
      const { Matrix, Pixmap, ColorSpace, DrawDevice } = this.mupdf
      // Shared with the renderer so pixel ↔ page conversions match the bitmap exactly.
      const ctm = viewMatrix(scale, rotation) as Mupdf.Matrix
      const full = renderBox(page.getBounds(), scale, rotation)
      let ibox: Mupdf.Rect = [full[0], full[1], full[2], full[3]]
      if (clip) {
        // A tile: clip is in bitmap pixels of the full render; MuPDF only
        // rasterizes inside the pixmap's bbox.
        const [cx0, cy0, cx1, cy1] = clip.map(Math.round) as [number, number, number, number]
        ibox = [
          Math.max(full[0], full[0] + cx0),
          Math.max(full[1], full[1] + cy0),
          Math.min(full[2], full[0] + cx1),
          Math.min(full[3], full[1] + cy1)
        ]
      }
      const width = ibox[2] - ibox[0]
      const height = ibox[3] - ibox[1]
      if (width <= 0 || height <= 0) return fail('UNKNOWN', 'empty page')
      if (width * height > MAX_RENDER_PIXELS) return fail('RENDER_TOO_LARGE', `${width}×${height}`)

      // RGBA cleared to opaque white, so the result is ImageData-ready and
      // pages with no background still look like paper.
      const pixmap = new Pixmap(ColorSpace.DeviceRGB, ibox, true)
      try {
        pixmap.clear(255)
        const device = new DrawDevice(Matrix.identity, pixmap)
        try {
          page.run(device, ctm)
          device.close()
        } finally {
          device.destroy()
        }
        // getPixels() is a view into the WASM heap; copy before freeing the pixmap.
        const pixels = new Uint8ClampedArray(pixmap.getPixels())
        return ok({ width, height, pixels })
      } finally {
        pixmap.destroy()
      }
    })
  }

  /**
   * Searches pages [from, to). Callers search in small chunks (~25 pages,
   * spike S10) so renders can interleave and cancelling is just "stop asking".
   */
  searchPages(
    docId: string,
    needle: string,
    from: number,
    to: number,
    options: SearchOptions = {}
  ): EngineResult<SearchHit[]> {
    const d = this.docs.get(docId)
    if (!d) return fail('NO_SUCH_DOCUMENT')
    if (needle === '') return ok([])
    // MuPDF 1.28 search is case-sensitive unless told otherwise.
    const opts = [
      options.caseSensitive === true ? '' : 'ignore-case',
      options.regexp === true ? 'regexp' : '',
      options.ignoreDiacritics === true ? 'ignore-diacritics' : ''
    ]
      .filter(Boolean)
      .join(',')
    const hits: SearchHit[] = []
    const end = Math.min(to, d.info.pageCount)
    for (let i = Math.max(0, from); i < end; i++) {
      const r = this.withPage(docId, i, (page) => ok(page.search(needle, opts)))
      if (!r.ok) return r
      for (const quads of r.value) hits.push({ page: i, quads })
    }
    return ok(hits)
  }

  /** Page text with per-character quads, for selection, copy and search. Cached. */
  pageText(docId: string, pageIndex: number): EngineResult<PageText> {
    const d = this.docs.get(docId)
    if (!d) return fail('NO_SUCH_DOCUMENT')
    if (!Number.isInteger(pageIndex) || pageIndex < 0 || pageIndex >= d.info.pageCount)
      return fail('NO_SUCH_PAGE')
    try {
      const lines = this.text.get(docId, pageIndex, () => {
        const page = d.doc.loadPage(pageIndex)
        try {
          return extractLines(page)
        } finally {
          page.destroy()
        }
      })
      return ok({ page: pageIndex, lines })
    } catch (err) {
      return { ok: false, error: classifyError(err, 'other') }
    }
  }

  // --- editing (M3) --------------------------------------------------------

  editState(docId: string): EngineResult<EditState> {
    const d = this.docs.get(docId)
    return d ? ok(editState(d.doc, d.track)) : fail('NO_SUCH_DOCUMENT')
  }

  /** Runs one command as one journal operation. On failure nothing is left half-done. */
  apply(docId: string, cmd: EditCommand): EngineResult<EditResult> {
    const d = this.docs.get(docId)
    if (!d) return fail('NO_SUCH_DOCUMENT')
    if (!d.doc.hasPermission(commandPermission(cmd))) return fail('PERMISSION_DENIED')
    if ('page' in cmd && (cmd.page < 0 || cmd.page >= d.info.pageCount)) return fail('NO_SUCH_PAGE')
    const refused = commandCheck(d.doc, cmd)
    if (refused) return fail(refused)
    const pagesBefore = d.doc.countPages()
    d.doc.beginOperation(commandLabel(cmd))
    let created: readonly number[]
    try {
      created = mutate(d.doc, cmd)
    } catch (err) {
      // End + undo rather than abandonOperation, which leaves MuPDF's page cache stale (S9).
      d.doc.endOperation()
      d.doc.undo()
      return { ok: false, error: classifyError(err, 'other') }
    }
    d.doc.endOperation()
    if (commandResyncs(cmd)) {
      // MuPDF re-reads its cached pages on undo and redo (S37).
      d.doc.undo()
      d.doc.redo()
    }
    const change = commandTouches(cmd, pagesBefore, d.doc)
    recordStep(d.track, d.doc.getJournal().position, change)
    const result = this.changed(docId, d, change)
    return ok(created.length > 0 ? { ...result, created } : result)
  }

  undo(docId: string): EngineResult<EditResult> {
    const d = this.docs.get(docId)
    if (!d) return fail('NO_SUCH_DOCUMENT')
    if (!d.doc.canUndo()) return ok({ state: editState(d.doc, d.track), change: { pages: [], text: false } })
    // The step being undone is the one that ended at the current position.
    const step = d.track.steps.get(d.doc.getJournal().position) ?? ALL_CHANGED
    d.doc.undo()
    // Undoing a page operation moves the pages back: the inverse order.
    const change = step.order ? { ...step, order: invertOrder(step.order, d.doc.countPages()) } : step
    return ok(this.changed(docId, d, change))
  }

  redo(docId: string): EngineResult<EditResult> {
    const d = this.docs.get(docId)
    if (!d) return fail('NO_SUCH_DOCUMENT')
    if (!d.doc.canRedo()) return ok({ state: editState(d.doc, d.track), change: { pages: [], text: false } })
    d.doc.redo()
    const change = d.track.steps.get(d.doc.getJournal().position) ?? ALL_CHANGED
    return ok(this.changed(docId, d, change))
  }

  /**
   * The document as it is now, unsaved changes included, for jobs that read
   * it (M5: extract, split). Unlike save(), it changes nothing about how
   * the document is saved next.
   */
  currentBytes(docId: string): EngineResult<Uint8Array> {
    const d = this.docs.get(docId)
    if (!d) return fail('NO_SUCH_DOCUMENT')
    try {
      const buf = d.doc.saveToBuffer('')
      const bytes = buf.asUint8Array().slice()
      buf.destroy()
      return ok(bytes)
    } catch (err) {
      return { ok: false, error: classifyError(err, 'other') }
    }
  }

  /** The page's form fields, in tab order (M6). */
  pageFields(docId: string, page: number): EngineResult<FieldInfo[]> {
    const d = this.docs.get(docId)
    if (!d) return fail('NO_SUCH_DOCUMENT')
    if (!Number.isInteger(page) || page < 0 || page >= d.info.pageCount) return fail('NO_SUCH_PAGE')
    try {
      return ok(pageFields(d.doc, page))
    } catch (err) {
      return { ok: false, error: classifyError(err, 'other') }
    }
  }

  /** The content PaperTidy added to a page (M8). */
  contentObjects(docId: string, pageIndex: number): EngineResult<ContentObjectInfo[]> {
    const d = this.docs.get(docId)
    if (!d) return fail('NO_SUCH_DOCUMENT')
    if (!Number.isInteger(pageIndex) || pageIndex < 0 || pageIndex >= d.info.pageCount)
      return fail('NO_SUCH_PAGE')
    try {
      return ok(listContentObjects(d.doc, pageIndex))
    } catch (err) {
      return { ok: false, error: classifyError(err, 'other') }
    }
  }

  /**
   * The line of the page's own text at a page-space point, for Edit Text
   * (X1): whether it edits in place (and with which characters) or why not.
   * Null when there's no text there.
   */
  textLineAt(docId: string, pageIndex: number, x: number, y: number): EngineResult<TextLineInfo | null> {
    const d = this.docs.get(docId)
    if (!d) return fail('NO_SUCH_DOCUMENT')
    if (!Number.isInteger(pageIndex) || pageIndex < 0 || pageIndex >= d.info.pageCount)
      return fail('NO_SUCH_PAGE')
    if (!Number.isFinite(x) || !Number.isFinite(y)) return fail('UNKNOWN')
    try {
      const page = d.doc.loadPage(pageIndex)
      try {
        const line = lineAt(stextLines(page), x, y)
        return ok(line ? lineInfo(pageIndex, line, verdict(d.doc, pageIndex, page, line)) : null)
      } finally {
        page.destroy()
      }
    } catch (err) {
      return { ok: false, error: classifyError(err, 'other') }
    }
  }

  /** The links of a page as Edit Content edits them (M8). */
  editableLinks(docId: string, pageIndex: number): EngineResult<EditableLink[]> {
    const d = this.docs.get(docId)
    if (!d) return fail('NO_SUCH_DOCUMENT')
    if (!Number.isInteger(pageIndex) || pageIndex < 0 || pageIndex >= d.info.pageCount)
      return fail('NO_SUCH_PAGE')
    try {
      return ok(listLinks(d.doc, pageIndex))
    } catch (err) {
      return { ok: false, error: classifyError(err, 'other') }
    }
  }

  /** The characters a font can't show (M8), before adding text in it. */
  missingGlyphs(text: string, font: FontRef, fontBytes?: Uint8Array): EngineResult<string[]> {
    try {
      return ok(missingGlyphs({ text, font }, fontBytes))
    } catch (err) {
      return { ok: false, error: classifyError(err, 'other') }
    }
  }

  /** How many of PaperTidy's signatures the document holds (M7: flatten on save). */
  signatureCount(docId: string): EngineResult<number> {
    const d = this.docs.get(docId)
    if (!d) return fail('NO_SUCH_DOCUMENT')
    try {
      return ok(countSignatures(d.doc))
    } catch (err) {
      return { ok: false, error: classifyError(err, 'other') }
    }
  }

  /**
   * The signature fields (M9): where each is now, and for signed ones the
   * verification of the file as it was opened. `roots` are the trusted
   * root certificates (DER) from main.
   */
  async signatures(docId: string, roots: readonly Uint8Array[]): Promise<EngineResult<SignatureField[]>> {
    const d = this.docs.get(docId)
    if (!d) return fail('NO_SUCH_DOCUMENT')
    try {
      const source = d.source
      if (source && !d.verified) d.verified = verifySignatures(source, roots)
      const verified = d.verified ? await d.verified : []
      // Positions from the document as it is now (pages may have moved); results by field name.
      return ok(
        signatureFields(d.doc).map(({ field, sig }) => ({
          ...field,
          signed: sig ? (verified.find((v) => v.name === field.name)?.signed ?? null) : null
        }))
      )
    } catch (err) {
      d.verified = undefined
      return { ok: false, error: classifyError(err, 'other') }
    }
  }

  /**
   * The bytes to sign (M9): the document as it is now, saved the way Save
   * would (incrementally when it can), plus an incremental update with the
   * signature field, its appearance and the placeholders main fills in.
   * The document itself is unchanged; it is reloaded from the signed file.
   */
  prepareSignature(
    docId: string,
    target: SignatureTarget,
    details: SignatureDetails
  ): EngineResult<Uint8Array> {
    const d = this.docs.get(docId)
    if (!d) return fail('NO_SUCH_DOCUMENT')
    if (d.info.encrypted) return fail('SIGN_ENCRYPTED')
    try {
      const incremental =
        !d.track.savedIncrementally && !d.track.removedContent && d.doc.canBeSavedIncrementally()
      // An incremental save spends this session's one good incremental save (D-003).
      if (incremental) d.track.savedIncrementally = true
      const buf = d.doc.saveToBuffer(incremental ? 'incremental' : 'garbage=1,compress')
      const base = buf.asUint8Array().slice()
      buf.destroy()
      const scratch = this.mupdf.Document.openDocument(base, 'application/pdf').asPDF()
      if (!scratch) return fail('UNKNOWN')
      try {
        const problem = checkTarget(scratch, target)
        if (problem) return fail(problem)
        return ok(prepareSignature(scratch, target, details))
      } finally {
        scratch.destroy()
      }
    } catch (err) {
      return { ok: false, error: classifyError(err, 'other') }
    }
  }

  /** The redaction marks (M10) with the text under each, for the Redact panel. */
  redactionMarks(docId: string): EngineResult<MarkInfo[]> {
    const d = this.docs.get(docId)
    if (!d) return fail('NO_SUCH_DOCUMENT')
    try {
      return ok(listMarks(d.doc))
    } catch (err) {
      return { ok: false, error: classifyError(err, 'other') }
    }
  }

  /** Every field in tab order (M6: Tab, export). */
  formIndex(docId: string): EngineResult<FieldRef[]> {
    const d = this.docs.get(docId)
    if (!d) return fail('NO_SUCH_DOCUMENT')
    try {
      return ok(formIndex(d.doc))
    } catch (err) {
      return { ok: false, error: classifyError(err, 'other') }
    }
  }

  /** Every field's value by full name, for File > Export Form Data (M6). */
  formValues(docId: string): EngineResult<FormEntry[]> {
    const d = this.docs.get(docId)
    if (!d) return fail('NO_SUCH_DOCUMENT')
    try {
      return ok(formValues(d.doc))
    } catch (err) {
      return { ok: false, error: classifyError(err, 'other') }
    }
  }

  /** Fields, scripts and XFA, for the form bar (M6). */
  formInfo(docId: string): EngineResult<FormInfo> {
    const d = this.docs.get(docId)
    if (!d) return fail('NO_SUCH_DOCUMENT')
    try {
      return ok(formInfo(d.doc))
    } catch (err) {
      return { ok: false, error: classifyError(err, 'other') }
    }
  }

  /** Layers (M16), in the document's own order. */
  layers(docId: string): EngineResult<LayerInfo[]> {
    const d = this.docs.get(docId)
    if (!d) return fail('NO_SUCH_DOCUMENT')
    try {
      return ok(readLayers(d.doc))
    } catch (err) {
      return { ok: false, error: classifyError(err, 'other') }
    }
  }

  /**
   * Shows or hides a layer on screen (M16). View state: not journalled and
   * not saved, so it isn't an undo step and doesn't make the document
   * unsaved, but every page re-renders (a new version), text included.
   */
  setLayerVisible(docId: string, index: number, visible: boolean): EngineResult<EditResult> {
    const d = this.docs.get(docId)
    if (!d) return fail('NO_SUCH_DOCUMENT')
    try {
      const layer = readLayers(d.doc).find((l) => l.index === index)
      if (!layer) return fail('NOT_FOUND')
      if (layer.locked) return fail('READ_ONLY')
      if (layer.byUsage) return fail('UNSUPPORTED')
      showLayer(d.doc, index, visible)
      return ok(this.changed(docId, d, { pages: 'all', text: true }))
    } catch (err) {
      return { ok: false, error: classifyError(err, 'other') }
    }
  }

  /** Attachments (M16): document attachments and file attachment annotations. */
  attachments(docId: string): EngineResult<AttachmentInfo[]> {
    const d = this.docs.get(docId)
    if (!d) return fail('NO_SUCH_DOCUMENT')
    try {
      return ok(listAttachments(d.doc))
    } catch (err) {
      return { ok: false, error: classifyError(err, 'other') }
    }
  }

  /** An attachment's bytes (M16). */
  attachmentBytes(docId: string, ref: AttachmentRef): EngineResult<Uint8Array> {
    const d = this.docs.get(docId)
    if (!d) return fail('NO_SUCH_DOCUMENT')
    try {
      const bytes = attachmentBytes(d.doc, ref)
      return bytes ? ok(bytes) : fail('NOT_FOUND')
    } catch (err) {
      return { ok: false, error: classifyError(err, 'other') }
    }
  }

  /** Page labels (M5): the ranges and every page's label. */
  pageLabels(docId: string): EngineResult<{ ranges: LabelRange[]; labels: string[] }> {
    const d = this.docs.get(docId)
    if (!d) return fail('NO_SUCH_DOCUMENT')
    try {
      const ranges = readLabelRanges(d.doc)
      return ok({ ranges, labels: labelsFor(ranges, d.doc.countPages()) })
    } catch (err) {
      return { ok: false, error: classifyError(err, 'other') }
    }
  }

  /** Another PDF's page count, checking its password (M5: insert pages from a file). */
  probe(bytes: Uint8Array, password?: string): EngineResult<{ pageCount: number }> {
    const src = openSource(bytes, password)
    if (!src.ok) return fail(src.code)
    const pageCount = src.doc.countPages()
    src.doc.destroy()
    return ok({ pageCount })
  }

  /** All annotations as XFDF (File > Export Annotations, M4). */
  /** M21: a copy of annotations of one page (a small PDF), for pasting anywhere; null when none can be copied. */
  copyAnnotations(
    docId: string,
    page: number,
    ids: readonly number[]
  ): EngineResult<CopiedAnnotations | null> {
    const d = this.docs.get(docId)
    if (!d) return fail('NO_SUCH_DOCUMENT')
    if (page < 0 || page >= d.doc.countPages()) return fail('NO_SUCH_PAGE')
    try {
      return ok(copyAnnotations(d.doc, page, ids))
    } catch (err) {
      return { ok: false, error: classifyError(err, 'other') }
    }
  }

  exportXfdf(docId: string, href: string): EngineResult<{ xml: string; count: number }> {
    const d = this.docs.get(docId)
    if (!d) return fail('NO_SUCH_DOCUMENT')
    try {
      return ok(exportXfdf(d.doc, href))
    } catch (err) {
      return { ok: false, error: classifyError(err, 'other') }
    }
  }

  /**
   * The annotations of pages [from, to) (the Comments sidebar, M4). Pages
   * without /Annots are skipped without loading them (S16: ~6 ms for 1500).
   */
  annotationIndex(docId: string, from: number, to: number): EngineResult<AnnotInfo[]> {
    const d = this.docs.get(docId)
    if (!d) return fail('NO_SUCH_DOCUMENT')
    const out: AnnotInfo[] = []
    for (let p = Math.max(0, from); p < Math.min(to, d.info.pageCount); p++) {
      const annots = d.doc.findPage(p).get('Annots')
      if (!annots.isArray() || annots.length === 0) continue
      const r = this.pageAnnotations(docId, p)
      if (!r.ok) return r
      out.push(...r.value)
    }
    return ok(out)
  }

  /** The annotations of one page (M4), PaperTidy's model of them. */
  pageAnnotations(docId: string, pageIndex: number): EngineResult<AnnotInfo[]> {
    const d = this.docs.get(docId)
    if (!d) return fail('NO_SUCH_DOCUMENT')
    if (pageIndex < 0 || pageIndex >= d.info.pageCount) return fail('NO_SUCH_PAGE')
    try {
      const page = d.doc.loadPage(pageIndex)
      try {
        return ok(readAnnotations(page, pageIndex))
      } finally {
        page.destroy()
      }
    } catch (err) {
      return { ok: false, error: classifyError(err, 'other') }
    }
  }

  /**
   * Serializes the current state. Incremental appends an update to the
   * original bytes (keeps signatures valid); it falls back to a full rewrite
   * when MuPDF can't (e.g. repaired files) and after an earlier incremental
   * save (D-003 quirk: a second one writes a stale /Prev). Full saves don't
   * affect later incremental ones.
   * Encryption is kept as it is.
   * The document is only marked clean by markSaved, once the bytes are on disk.
   */
  save(docId: string, mode: 'incremental' | 'full'): EngineResult<SavedBytes> {
    const d = this.docs.get(docId)
    if (!d) return fail('NO_SUCH_DOCUMENT')
    const used =
      mode === 'incremental' &&
      !d.track.savedIncrementally &&
      !d.track.removedContent &&
      d.doc.canBeSavedIncrementally()
        ? 'incremental'
        : 'full'
    try {
      if (used === 'incremental') d.track.savedIncrementally = true
      // Not garbage=compact/deduplicate: they renumber objects in the open
      // document and undo past the save stops working (D-003).
      const buf = d.doc.saveToBuffer(used === 'incremental' ? 'incremental' : 'garbage=1,compress')
      const bytes = buf.asUint8Array().slice()
      buf.destroy()
      // A full save leaves out unreferenced objects: removed pages are gone from the file.
      if (used === 'full') d.track.removedContent = false
      return ok({ bytes, mode: used, position: d.doc.getJournal().position })
    } catch (err) {
      return { ok: false, error: classifyError(err, 'other') }
    }
  }

  /** The bytes from save() at `position` are safely on disk. */
  markSaved(docId: string, position: number): EngineResult<EditState> {
    const d = this.docs.get(docId)
    if (!d) return fail('NO_SUCH_DOCUMENT')
    d.track.savedPosition = position
    d.track.forceDirty = false
    return ok(editState(d.doc, d.track))
  }

  /** Marks a document unsaved regardless of the journal (restored from crash recovery). */
  markDirty(docId: string): EngineResult<EditState> {
    const d = this.docs.get(docId)
    if (!d) return fail('NO_SUCH_DOCUMENT')
    d.track.forceDirty = true
    return ok(editState(d.doc, d.track))
  }

  private changed(docId: string, d: OpenDoc, change: PageChange): EditResult {
    d.track.version++
    const before = d.info.pageCount
    const pageCount = d.doc.countPages()
    if ((change.order && removesPages(change.order, before)) || change.removes) d.track.removedContent = true
    if (pageCount !== before) d.info = { ...d.info, pageCount }
    if (change.text) this.text.forget(docId)
    return { state: editState(d.doc, d.track), change }
  }

  /** Plain text of pages [from, to), joined like copy (for Export Text). Empty string = no text. */
  plainText(docId: string, from: number, to: number): EngineResult<string[]> {
    const d = this.docs.get(docId)
    if (!d) return fail('NO_SUCH_DOCUMENT')
    const out: string[] = []
    for (let page = Math.max(0, from); page < Math.min(to, d.info.pageCount); page++) {
      const r = this.pageText(docId, page)
      if (!r.ok) return r
      out.push(joinLines(r.value.lines).text.replace(/\n+$/, ''))
    }
    return ok(out)
  }

  /**
   * Text search over pages [from, to) using the same joined text as copy
   * (hyphenated words rejoined, ligatures expanded). Callers go in chunks of
   * ~25 pages (D-010) so renders interleave and cancelling is "stop asking".
   */
  searchText(
    docId: string,
    query: string,
    options: TextSearchOptions,
    from: number,
    to: number
  ): EngineResult<TextHit[]> {
    const d = this.docs.get(docId)
    if (!d) return fail('NO_SUCH_DOCUMENT')
    const hits: TextHit[] = []
    const end = Math.min(to, d.info.pageCount)
    for (let page = Math.max(0, from); page < end; page++) {
      const r = this.pageText(docId, page)
      if (!r.ok) return r
      for (const h of searchPage(r.value.lines, query, options)) hits.push({ page, ...h })
    }
    return ok(hits)
  }

  close(docId: string): void {
    this.text.forget(docId)
    const d = this.docs.get(docId)
    if (!d) return
    this.docs.delete(docId)
    d.doc.destroy()
  }

  /**
   * Classifies a link URI. Internal links are resolved through MuPDF, which
   * also handles named destinations; x/y are dropped when MuPDF reports NaN
   * (e.g. "Fit" destinations).
   */
  private resolveTarget(doc: Mupdf.PDFDocument, uri: string, external: boolean): LinkTarget {
    if (external) return { kind: 'uri', uri }
    try {
      const dest = doc.resolveLinkDestination(uri)
      const pageCount = doc.countPages()
      if (dest.page < 0 || dest.page >= pageCount) return { kind: 'invalid', uri }
      const num = (v: number | null): number | null =>
        typeof v === 'number' && Number.isFinite(v) ? v : null
      return { kind: 'page', page: dest.page, x: num(dest.x), y: num(dest.y) }
    } catch {
      return { kind: 'invalid', uri }
    }
  }

  openDocIds(): string[] {
    return [...this.docs.keys()]
  }

  private withPage<T>(
    docId: string,
    pageIndex: number,
    fn: (page: Mupdf.PDFPage) => EngineResult<T>
  ): EngineResult<T> {
    const d = this.docs.get(docId)
    if (!d) return fail('NO_SUCH_DOCUMENT')
    if (!Number.isInteger(pageIndex) || pageIndex < 0 || pageIndex >= d.info.pageCount)
      return fail('NO_SUCH_PAGE')
    let page: Mupdf.PDFPage | undefined
    try {
      page = d.doc.loadPage(pageIndex)
      return fn(page)
    } catch (err) {
      return { ok: false, error: classifyError(err, 'other') }
    } finally {
      page?.destroy()
    }
  }
}

/** PDF allows junk before the header, but "%PDF-" must be in the first 1 KiB. */
