import { pasteAnnotations } from './annotations/annot-clipboard'
import type * as Mupdf from 'mupdf'
import { addMark } from './redaction/redact'
import type { EditCommand, EditState, EngineErrorCode, PageChange } from '@shared/engine-types'
import { typeName } from '@shared/annotations/annot-names'
import { deleteOrder, duplicateOrder, insertOrder, moveOrder } from '@shared/pages/page-order'
import { importXfdf, readXfdf, xfdfPages } from './annotations/xfdf'
import { duplicatePage, insertBlankPages, insertFrom, rearrange, rotatePages } from './pages/pages'
import { openSource } from './core/source'
import { cropPage, validCrop } from './pages/crop'
import { resizePage } from './pages/resize'
import { writeLabelRanges } from './pages/labels'
import {
  addBookmark,
  deleteBookmarks,
  exists,
  moveBookmark,
  renameBookmark,
  setBookmarks,
  within
} from './structure/outline-edit'
import { cleanTitle, type NewBookmark } from '@shared/document/structure'
import { addAttachment, embeddedFiles, removeAttachment } from './structure/attachments'
import { addImagePage } from './pages/create'
import { MAX_METADATA_LENGTH, writeMetadata } from './document/metadata'
import {
  buttonAction,
  checkValue,
  fieldPages,
  findWidget,
  importValues,
  pagesWithFields,
  resetFields,
  setFieldValue,
  toggleField
} from './forms/fill'
import { FF } from './forms/forms'
import { addSignature, rotateSignature } from './annotations/signatures'
import {
  addImage,
  addTextBox,
  contentObjectIds,
  replaceImage,
  resizeContentObject,
  validImage,
  deleteContentObjects,
  editTextBox,
  missingGlyphs,
  moveContentObjects
} from './content/content-objects'
import { readPageContent } from './content/page-content'
import { addLink, deleteLinks, editLink, linkIds, validLinkTarget } from './content/links-edit'
import type { TextBoxSpec } from '@shared/engine-types'
import { missingInPlace } from '@shared/text/font-match'
import {
  findLine,
  hasRedactMarks,
  MAX_LINE,
  replaceByRedaction,
  stextLines,
  verdict,
  writeInPlace,
  type InPlace,
  type StextLine
} from './content/text-edit'

/** The renderer is untrusted: a text box's settings, checked at run time. */
function validSpec(s: TextBoxSpec): boolean {
  const color: readonly number[] = s.color
  return (
    typeof s.text === 'string' &&
    s.text.length <= 100_000 &&
    Number.isFinite(s.size) &&
    s.size >= 1 &&
    s.size <= 500 &&
    color.length === 3 &&
    color.every((c) => Number.isFinite(c) && c >= 0 && c <= 1) &&
    ['left', 'center', 'right', 'justify'].includes(s.align)
  )
}

/** Refuses pages whose content PaperTidy can't parse (it never writes what it couldn't read). */
function readable(doc: Mupdf.PDFDocument, page: number): 'CONTENT_UNREADABLE' | null {
  try {
    readPageContent(doc, page)
    return null
  } catch {
    return 'CONTENT_UNREADABLE'
  }
}
import { isSignatureKind, validatePayload } from '@shared/signing/signatures'
import { addField, checkProps, deleteFields, setFieldProps } from './forms/design'
import {
  EDITABLE_TYPES,
  addReply,
  setContents,
  propsLabel,
  setProps,
  annotsById,
  canMove,
  canResize,
  createAnnotation,
  deleteWithReplies,
  eraseInk,
  isFolioSignature,
  isLocked,
  moveAnnotations,
  resizeAnnotation,
  setLineEnds,
  setVertices
} from './annotations/annotations'

/**
 * Editing state of one open document (D-005: undo is MuPDF's journal).
 * `savedPosition` is the journal position of the last successful save (or
 * of opening), so undoing back to it makes the document clean again.
 */
export interface EditTrack {
  version: number
  savedPosition: number
  /**
   * Set when the document differs from the file in a way the journal can't
   * see: restored from crash recovery, or replaced by a destructive operation.
   */
  forceDirty: boolean
  /**
   * An incremental save has run. MuPDF then treats its output as the new
   * base file, but the next incremental save still appends to the original
   * bytes, with /Prev pointing into the earlier output (D-003). Later saves
   * are full. (Full saves don't have this problem.)
   */
  savedIncrementally: boolean
  /**
   * Pages (M5) or page text (X1) were removed since the last full save. An
   * incremental save would keep them in the file's earlier revision, so the
   * next save is full.
   */
  removedContent: boolean
  /**
   * What each journal step changed, keyed by the journal position after it,
   * so undo and redo can say which pages to re-render.
   */
  readonly steps: Map<number, PageChange>
}

/** When nothing better is known (a step from before tracking): everything. */
export const ALL_CHANGED: PageChange = { pages: 'all', text: true }

export function newTrack(version = 1): EditTrack {
  return {
    version,
    savedPosition: 0,
    forceDirty: false,
    savedIncrementally: false,
    removedContent: false,
    steps: new Map()
  }
}

type Kind = EditCommand['kind']
type CommandOf<K extends Kind> = Extract<EditCommand, { kind: K }>

interface CommandSpec<K extends Kind> {
  /** Label for the Edit menu ("Undo Rotate Page"). */
  readonly label: string | ((cmd: CommandOf<K>) => string)
  /** Refuses the command before anything changes (e.g. a locked annotation). */
  readonly check?: (doc: Mupdf.PDFDocument, cmd: CommandOf<K>) => EngineErrorCode | null
  /** Permission the document must grant (ISO 32000 flags, as MuPDF names them). */
  readonly permission: 'assemble' | 'edit' | 'annotate' | 'form'
  /** The mutation; runs inside a journal operation. Returns the ids of annotations it created, if any. */
  readonly run: (doc: Mupdf.PDFDocument, cmd: CommandOf<K>) => readonly number[] | undefined
  /**
   * Which pages it changes (given the page count before, and the document
   * after), and whether their text changes too.
   */
  readonly touches: (cmd: CommandOf<K>, pageCount: number, doc: Mupdf.PDFDocument) => PageChange
  /**
   * Changes PDF objects MuPDF caches per page (links written to /Annots
   * directly): the engine undoes and redoes the step at once, which makes
   * MuPDF re-read its open pages (S37).
   */
  readonly resync?: true
}

/** Source documents opened by check() for run() (insertPagesFrom), so they're opened once. */
const sources = new WeakMap<object, Mupdf.PDFDocument>()

/** How check() found a line should change (replaceTextLine), for run(). */
const textPlans = new WeakMap<object, { line: StextLine; inPlace: InPlace | null }>()

const plural = (n: number, one: string, many: string): string => (n === 1 ? one : many)

/** Page lists must name existing pages, each once. */
function checkPages(doc: Mupdf.PDFDocument, pages: readonly number[]): EngineErrorCode | null {
  const n = doc.countPages()
  if (pages.length === 0 || new Set(pages).size !== pages.length) return 'NO_SUCH_PAGE'
  return pages.every((p) => Number.isInteger(p) && p >= 0 && p < n) ? null : 'NO_SUCH_PAGE'
}

const COMMANDS: { readonly [K in Kind]: CommandSpec<K> } = {
  rotatePage: {
    label: 'Rotate Page',
    permission: 'assemble',
    run(doc, cmd) {
      const obj = doc.findPage(cmd.page)
      const inherited = obj.getInheritable('Rotate')
      const current = inherited.isNumber() ? inherited.asNumber() : 0
      obj.put('Rotate', (((current + cmd.delta) % 360) + 360) % 360)
    },
    // Rotating moves every glyph: text, links and search hits change too.
    touches: (cmd) => ({ pages: [cmd.page], text: true })
  },
  rotatePages: {
    label: (cmd) => plural(cmd.pages.length, 'Rotate Page', 'Rotate Pages'),
    permission: 'assemble',
    check: (doc, cmd) => checkPages(doc, cmd.pages),
    run(doc, cmd) {
      rotatePages(doc, cmd.pages, cmd.delta)
    },
    touches: (cmd) => ({ pages: [...cmd.pages], text: true })
  },
  movePages: {
    label: (cmd) => plural(cmd.pages.length, 'Move Page', 'Move Pages'),
    permission: 'assemble',
    check(doc, cmd) {
      const bad = checkPages(doc, cmd.pages)
      if (bad) return bad
      return Number.isInteger(cmd.to) && cmd.to >= 0 && cmd.to <= doc.countPages() ? null : 'NO_SUCH_PAGE'
    },
    run(doc, cmd) {
      rearrange(doc, moveOrder(doc.countPages(), cmd.pages, cmd.to))
    },
    touches: (cmd, n) => ({ pages: [], text: true, order: moveOrder(n, cmd.pages, cmd.to) })
  },
  deletePages: {
    label: (cmd) => plural(cmd.pages.length, 'Delete Page', 'Delete Pages'),
    permission: 'assemble',
    check(doc, cmd) {
      const bad = checkPages(doc, cmd.pages)
      if (bad) return bad
      return cmd.pages.length < doc.countPages() ? null : 'ALL_PAGES'
    },
    run(doc, cmd) {
      rearrange(doc, deleteOrder(doc.countPages(), cmd.pages))
    },
    touches: (cmd, n) => ({ pages: [], text: true, order: deleteOrder(n, cmd.pages) })
  },
  duplicatePages: {
    label: (cmd) => plural(cmd.pages.length, 'Duplicate Page', 'Duplicate Pages'),
    permission: 'assemble',
    check: (doc, cmd) => checkPages(doc, cmd.pages),
    run(doc, cmd) {
      // From the last, so earlier indices stay put.
      for (const p of [...cmd.pages].sort((a, b) => b - a)) duplicatePage(doc, p)
    },
    touches: (cmd, n) => ({ pages: [], text: true, order: duplicateOrder(n, cmd.pages) })
  },
  insertBlankPages: {
    label: (cmd) => plural(cmd.count, 'Insert Blank Page', 'Insert Blank Pages'),
    permission: 'assemble',
    check(doc, cmd) {
      if (!Number.isInteger(cmd.at) || cmd.at < 0 || cmd.at > doc.countPages()) return 'NO_SUCH_PAGE'
      if (!Number.isInteger(cmd.count) || cmd.count < 1 || cmd.count > 1000) return 'UNSUPPORTED'
      // PDF's page size limits: 3 pt to 14,400 pt (200 in).
      const fits = (v: number): boolean => Number.isFinite(v) && v >= 3 && v <= 14400
      return fits(cmd.width) && fits(cmd.height) ? null : 'UNSUPPORTED'
    },
    run(doc, cmd) {
      insertBlankPages(doc, cmd.at, cmd.count, cmd.width, cmd.height)
    },
    touches: (cmd, n) => ({ pages: [], text: true, order: insertOrder(n, cmd.at, cmd.count) })
  },
  insertImagePage: {
    label: 'Paste Image as Page',
    permission: 'assemble',
    check(doc, cmd) {
      if (!Number.isInteger(cmd.at) || cmd.at < 0 || cmd.at > doc.countPages()) return 'NO_SUCH_PAGE'
      if (!(cmd.image instanceof Uint8Array) || cmd.image.length === 0 || cmd.image.length > 100_000_000)
        return 'BAD_IMAGE'
      const m = cmd.options.margin
      return Number.isFinite(m) && m >= 0 && m <= 300 ? null : 'BAD_VALUE'
    },
    run(doc, cmd) {
      addImagePage(doc, { kind: 'encoded', bytes: cmd.image }, cmd.options, cmd.at)
    },
    touches: (cmd, n) => ({ pages: [], text: true, order: insertOrder(n, cmd.at, 1) })
  },
  cropPages: {
    label: (cmd) =>
      cmd.boxes.every((b) => b.rect === null)
        ? 'Remove Crop'
        : plural(cmd.boxes.length, 'Crop Page', 'Crop Pages'),
    permission: 'assemble',
    check(doc, cmd) {
      const bad = checkPages(
        doc,
        cmd.boxes.map((b) => b.page)
      )
      if (bad) return bad
      for (const b of cmd.boxes) {
        if (b.rect && !validCrop(doc.loadPage(b.page).getBounds(), b.rect)) return 'BAD_CROP'
      }
      return null
    },
    run(doc, cmd) {
      for (const b of cmd.boxes) cropPage(doc, b.page, b.rect)
    },
    // The page's size and origin change: so do its text positions.
    touches: (cmd) => ({ pages: cmd.boxes.map((b) => b.page), text: true })
  },
  resizePages: {
    label: (cmd) => plural(cmd.items.length, 'Resize Page', 'Resize Pages'),
    permission: 'assemble',
    check(doc, cmd) {
      const bad = checkPages(
        doc,
        cmd.items.map((i) => i.page)
      )
      if (bad) return bad
      const fits = (v: number): boolean => Number.isFinite(v) && v >= 3 && v <= 14400
      return cmd.items.every((i) => fits(i.width) && fits(i.height)) ? null : 'UNSUPPORTED'
    },
    run(doc, cmd) {
      for (const i of cmd.items) resizePage(doc, i.page, i.width, i.height)
    },
    touches: (cmd) => ({ pages: cmd.items.map((i) => i.page), text: true })
  },
  setFieldValue: {
    label: 'Fill Field',
    permission: 'form',
    check(doc, cmd) {
      const w = findWidget(doc, cmd.page, cmd.id)
      return w ? checkValue(w, cmd.value) : 'FIELD_NOT_FOUND'
    },
    run(doc, cmd) {
      const w = findWidget(doc, cmd.page, cmd.id)
      if (w) setFieldValue(doc, cmd.page, w, cmd.value)
    },
    // Every page showing the field: its other widgets show the value too.
    touches: (cmd, _n, doc) => ({ pages: fieldPages(doc, cmd.page, cmd.id), text: false })
  },
  addField: {
    label: 'Add Field',
    permission: 'edit',
    check(doc, cmd) {
      if (!Number.isInteger(cmd.page) || cmd.page < 0 || cmd.page >= doc.countPages()) return 'NO_SUCH_PAGE'
      const [x0, y0, x1, y1] = cmd.rect
      return [x0, y0, x1, y1].every(Number.isFinite) && x1 - x0 >= 4 && y1 - y0 >= 4 ? null : 'UNSUPPORTED'
    },
    run: (doc, cmd) => [addField(doc, cmd.page, cmd.field, cmd.rect, cmd.group)],
    touches: (cmd) => ({ pages: [cmd.page], text: false })
  },
  setFieldProps: {
    label: 'Change Field',
    permission: 'edit',
    check: (doc, cmd) => checkProps(doc, cmd.page, cmd.id, cmd.props),
    run(doc, cmd) {
      setFieldProps(doc, cmd.page, cmd.id, cmd.props)
    },
    touches: (cmd, _n, doc) => ({ pages: fieldPages(doc, cmd.page, cmd.id), text: false })
  },
  deleteFields: {
    label: (cmd) => (cmd.ids.length === 1 ? 'Delete Field' : 'Delete Fields'),
    permission: 'edit',
    check(doc, cmd) {
      if (cmd.ids.length === 0) return 'FIELD_NOT_FOUND'
      const widgets = cmd.ids.map((id) => findWidget(doc, cmd.page, id))
      if (!widgets.every((w) => w !== null)) return 'FIELD_NOT_FOUND'
      // Deleting a signed field would remove its signature (M9).
      return widgets.some(
        (w) => w.getFieldType() === 'signature' && w.getObject().getInheritable('V').isDictionary()
      )
        ? 'ALREADY_SIGNED'
        : null
    },
    run(doc, cmd) {
      deleteFields(doc, cmd.page, cmd.ids)
    },
    touches: (cmd) => ({ pages: [cmd.page], text: false })
  },
  importFormData: {
    label: 'Import Form Data',
    permission: 'form',
    check: (doc, cmd) =>
      pagesWithFields(doc).length === 0
        ? 'FIELD_NOT_FOUND'
        : cmd.entries.length > 100_000
          ? 'UNSUPPORTED'
          : null,
    run(doc, cmd) {
      importValues(doc, cmd.entries)
    },
    touches: (_cmd, _n, doc) => ({ pages: pagesWithFields(doc), text: false })
  },
  resetForm: {
    label: 'Reset Form',
    permission: 'form',
    check: (doc) => (pagesWithFields(doc).length > 0 ? null : 'FIELD_NOT_FOUND'),
    run(doc) {
      resetFields(doc, null, false)
    },
    touches: (_cmd, _n, doc) => ({ pages: pagesWithFields(doc), text: false })
  },
  pressButton: {
    label: 'Reset Form',
    permission: 'form',
    check(doc, cmd) {
      const w = findWidget(doc, cmd.page, cmd.id)
      if (!w) return 'FIELD_NOT_FOUND'
      return buttonAction(w.getObject())?.kind === 'reset' ? null : 'BUTTON_ACTION'
    },
    run(doc, cmd) {
      const w = findWidget(doc, cmd.page, cmd.id)
      const action = w ? buttonAction(w.getObject()) : null
      if (action?.kind === 'reset') resetFields(doc, action.fields, action.exclude)
    },
    touches: (_cmd, _n, doc) => ({ pages: pagesWithFields(doc), text: false })
  },
  toggleField: {
    label: 'Fill Field',
    permission: 'form',
    check(doc, cmd) {
      const w = findWidget(doc, cmd.page, cmd.id)
      if (!w) return 'FIELD_NOT_FOUND'
      if ((w.getFieldFlags() & FF.readOnly) !== 0) return 'FIELD_READ_ONLY'
      return w.isCheckbox() || w.isRadioButton() ? null : 'UNSUPPORTED'
    },
    run(doc, cmd) {
      const w = findWidget(doc, cmd.page, cmd.id)
      if (w) toggleField(doc, cmd.page, w)
    },
    touches: (cmd, _n, doc) => ({ pages: fieldPages(doc, cmd.page, cmd.id), text: false })
  },
  setMetadata: {
    label: 'Edit Document Properties',
    permission: 'edit',
    check(_doc, cmd) {
      const fields = [cmd.title, cmd.author, cmd.subject, cmd.keywords]
      if (fields.some((f) => typeof f !== 'string' || f.length > MAX_METADATA_LENGTH)) return 'BAD_VALUE'
      if (!Number.isFinite(cmd.at) || !Number.isInteger(cmd.offset) || Math.abs(cmd.offset) > 18 * 60)
        return 'BAD_VALUE'
      return null
    },
    run(doc, cmd) {
      writeMetadata(doc, cmd, new Date(cmd.at), cmd.offset)
      return undefined
    },
    touches: () => ({ pages: [], text: false })
  },
  setPageLabels: {
    label: 'Edit Page Labels',
    permission: 'assemble',
    check(doc, cmd) {
      const n = doc.countPages()
      const starts = new Set<number>()
      for (const r of cmd.ranges) {
        if (!Number.isInteger(r.start) || r.start < 0 || r.start >= n || starts.has(r.start))
          return 'NO_SUCH_PAGE'
        if (!Number.isInteger(r.first) || r.first < 1 || r.first > 1_000_000) return 'UNSUPPORTED'
        if (r.prefix.length > 100) return 'UNSUPPORTED'
        starts.add(r.start)
      }
      return null
    },
    run(doc, cmd) {
      writeLabelRanges(doc, cmd.ranges)
    },
    touches: () => ({ pages: [], text: false, labels: true })
  },
  addBookmark: {
    label: 'Add Bookmark',
    permission: 'edit',
    check: (doc, cmd) =>
      (cmd.parent.length > 0 && !exists(doc, cmd.parent)) || !Number.isInteger(cmd.index)
        ? 'NOT_FOUND'
        : validBookmarks(doc, [cmd.bookmark]),
    run(doc, cmd) {
      addBookmark(doc, cmd.parent, cmd.index, cleanBookmark(cmd.bookmark))
    },
    touches: () => ({ pages: [], text: false, structure: true })
  },
  renameBookmark: {
    label: 'Rename Bookmark',
    permission: 'edit',
    check: (doc, cmd) =>
      !exists(doc, cmd.path) ? 'NOT_FOUND' : cleanTitle(cmd.title) === '' ? 'BAD_VALUE' : null,
    run(doc, cmd) {
      renameBookmark(doc, cmd.path, cleanTitle(cmd.title))
    },
    touches: () => ({ pages: [], text: false, structure: true })
  },
  moveBookmark: {
    label: 'Move Bookmark',
    permission: 'edit',
    check: (doc, cmd) =>
      !exists(doc, cmd.from) ||
      (cmd.parent.length > 0 && !exists(doc, cmd.parent)) ||
      !Number.isInteger(cmd.index)
        ? 'NOT_FOUND'
        : within(cmd.parent, cmd.from)
          ? 'BAD_VALUE'
          : null,
    run(doc, cmd) {
      moveBookmark(doc, cmd.from, cmd.parent, cmd.index)
    },
    touches: () => ({ pages: [], text: false, structure: true })
  },
  deleteBookmarks: {
    label: (cmd) => (cmd.paths.length === 1 ? 'Delete Bookmark' : 'Delete Bookmarks'),
    permission: 'edit',
    check: (doc, cmd) =>
      cmd.paths.length > 0 && cmd.paths.every((p) => exists(doc, p)) ? null : 'NOT_FOUND',
    run(doc, cmd) {
      deleteBookmarks(doc, cmd.paths)
    },
    touches: () => ({ pages: [], text: false, structure: true })
  },
  addAttachment: {
    label: 'Add Attachment',
    permission: 'edit',
    check: (_doc, cmd) =>
      cmd.name.trim() === '' ||
      cmd.name.length > 255 ||
      !Number.isFinite(cmd.modified) ||
      !Number.isFinite(cmd.at)
        ? 'BAD_VALUE'
        : null,
    run(doc, cmd) {
      addAttachment(doc, cmd, new Date(cmd.at))
    },
    touches: () => ({ pages: [], text: false, structure: true })
  },
  removeAttachment: {
    label: 'Remove Attachment',
    permission: 'edit',
    check: (doc, cmd) => (embeddedFiles(doc)[cmd.key] ? null : 'NOT_FOUND'),
    run(doc, cmd) {
      removeAttachment(doc, cmd.key)
    },
    touches: () => ({ pages: [], text: false, structure: true })
  },
  setBookmarks: {
    label: 'Bookmarks from Headings',
    permission: 'edit',
    check: (doc, cmd) => validBookmarks(doc, cmd.items),
    run(doc, cmd) {
      setBookmarks(doc, cmd.items.map(cleanBookmark), cmd.mode)
    },
    touches: () => ({ pages: [], text: false, structure: true })
  },
  insertPagesFrom: {
    label: (cmd) => plural(cmd.pages.length, 'Insert Page', 'Insert Pages'),
    permission: 'assemble',
    check(doc, cmd) {
      if (!Number.isInteger(cmd.at) || cmd.at < 0 || cmd.at > doc.countPages()) return 'NO_SUCH_PAGE'
      if (cmd.pages.length === 0 || cmd.pages.length > 100_000) return 'NO_SUCH_PAGE'
      const src = openSource(cmd.source, cmd.password)
      if (!src.ok) return src.code
      const n = src.doc.countPages()
      if (!cmd.pages.every((p) => Number.isInteger(p) && p >= 0 && p < n)) {
        src.doc.destroy()
        return 'NO_SUCH_PAGE'
      }
      sources.set(cmd, src.doc)
      return null
    },
    run(doc, cmd) {
      const src = sources.get(cmd)
      sources.delete(cmd)
      if (!src) throw new Error('insertPagesFrom: the source was not checked')
      try {
        insertFrom(doc, src, cmd.pages, cmd.at)
      } finally {
        src.destroy()
      }
    },
    touches: (cmd, n) => ({ pages: [], text: true, order: insertOrder(n, cmd.at, cmd.pages.length) })
  },
  addTextBox: {
    label: 'Add Text',
    permission: 'edit',
    check(doc, cmd) {
      if (!validSpec(cmd.spec) || !(cmd.at.width > 1 && cmd.at.width < 20_000)) return 'UNKNOWN'
      return missingGlyphs(cmd.spec, cmd.fontBytes).length > 0 ? 'MISSING_GLYPHS' : readable(doc, cmd.page)
    },
    run: (doc, cmd) => [addTextBox(doc, cmd.page, cmd.at, cmd.spec, cmd.fontBytes)],
    touches: (cmd) => ({ pages: [cmd.page], text: true })
  },
  editTextBox: {
    label: 'Edit Text',
    permission: 'edit',
    check(doc, cmd) {
      if (!validSpec(cmd.spec) || (cmd.width !== undefined && !(cmd.width > 1 && cmd.width < 20_000)))
        return 'UNKNOWN'
      if (!contentObjectIds(doc, cmd.page).includes(cmd.id)) return 'NOT_FOUND'
      return missingGlyphs(cmd.spec, cmd.fontBytes).length > 0 ? 'MISSING_GLYPHS' : null
    },
    run: (doc, cmd) => [editTextBox(doc, cmd.page, cmd.id, cmd.spec, cmd.width, cmd.fontBytes)],
    touches: (cmd) => ({ pages: [cmd.page], text: true })
  },
  replaceTextLine: {
    label: 'Edit Text',
    permission: 'edit',
    check(doc, cmd) {
      const box: readonly number[] = cmd.line.bbox
      if (
        typeof cmd.text !== 'string' ||
        cmd.text.length > MAX_LINE ||
        /[\r\n]/.test(cmd.text) ||
        box.length !== 4 ||
        !box.every(Number.isFinite)
      )
        return 'UNKNOWN'
      const page = doc.loadPage(cmd.page)
      try {
        const line = findLine(stextLines(page), cmd.line.bbox, cmd.line.text)
        if (!line) return 'TEXT_NOT_FOUND'
        const v = verdict(doc, cmd.page, page, line)
        const inPlace = v.inPlace && missingInPlace(v.inPlace.chars, cmd.text).length === 0 ? v.inPlace : null
        if (!inPlace) {
          // Replacing removes the old glyphs by redaction, which applies every mark on the page.
          if (hasRedactMarks(page)) return 'REDACTIONS_PENDING'
          if (missingGlyphs({ text: cmd.text, font: cmd.fallback }, cmd.fontBytes).length > 0)
            return 'MISSING_GLYPHS'
        }
        textPlans.set(cmd, { line, inPlace })
        return null
      } finally {
        page.destroy()
      }
    },
    run(doc, cmd) {
      const plan = textPlans.get(cmd)
      textPlans.delete(cmd)
      if (!plan) throw new Error('replaceTextLine: the line was not checked')
      if (plan.inPlace) {
        writeInPlace(doc, cmd.page, plan.inPlace, cmd.text)
        return []
      }
      const id = replaceByRedaction(doc, cmd.page, plan.line, cmd.text, cmd.fallback, cmd.fontBytes)
      return id === null ? [] : [id]
    },
    touches: (cmd) => ({ pages: [cmd.page], text: true, removes: true }),
    // Redaction creates and removes annotations MuPDF caches per page (S37).
    resync: true
  },
  moveContent: {
    label: 'Move',
    permission: 'edit',
    check(doc, cmd) {
      if (![cmd.dx, cmd.dy].every(Number.isFinite)) return 'UNKNOWN'
      const ids = contentObjectIds(doc, cmd.page)
      return cmd.ids.length > 0 && cmd.ids.every((id) => ids.includes(id)) ? null : 'NOT_FOUND'
    },
    run(doc, cmd) {
      moveContentObjects(doc, cmd.page, cmd.ids, cmd.dx, cmd.dy)
    },
    touches: (cmd) => ({ pages: [cmd.page], text: true })
  },
  addLink: {
    label: 'Add Link',
    permission: 'annotate',
    resync: true,
    check(doc, cmd) {
      const [x0, y0, x1, y1] = cmd.rect
      if (![x0, y0, x1, y1].every(Number.isFinite) || x1 - x0 < 1 || y1 - y0 < 1) return 'UNKNOWN'
      return validLinkTarget(cmd.target, doc.countPages()) ? null : 'BAD_LINK'
    },
    run: (doc, cmd) => [addLink(doc, cmd.page, cmd.rect, cmd.target)],
    touches: (cmd) => ({ pages: [cmd.page], text: true })
  },
  editLink: {
    label: (cmd) => (cmd.target ? 'Change Link' : 'Move Link'),
    permission: 'annotate',
    resync: true,
    check(doc, cmd) {
      if (cmd.target && !validLinkTarget(cmd.target, doc.countPages())) return 'BAD_LINK'
      if (cmd.rect) {
        const [x0, y0, x1, y1] = cmd.rect
        if (![x0, y0, x1, y1].every(Number.isFinite) || x1 - x0 < 1 || y1 - y0 < 1) return 'UNKNOWN'
      }
      return linkIds(doc, cmd.page).includes(cmd.id) ? null : 'NOT_FOUND'
    },
    run(doc, cmd) {
      editLink(doc, cmd.page, cmd.id, {
        ...(cmd.rect ? { rect: cmd.rect } : {}),
        ...(cmd.target ? { target: cmd.target } : {})
      })
    },
    touches: (cmd) => ({ pages: [cmd.page], text: true })
  },
  deleteLinks: {
    label: (cmd) => (cmd.ids.length === 1 ? 'Delete Link' : 'Delete Links'),
    permission: 'annotate',
    resync: true,
    check(doc, cmd) {
      const ids = linkIds(doc, cmd.page)
      return cmd.ids.length > 0 && cmd.ids.every((id) => ids.includes(id)) ? null : 'NOT_FOUND'
    },
    run(doc, cmd) {
      deleteLinks(doc, cmd.page, cmd.ids)
    },
    touches: (cmd) => ({ pages: [cmd.page], text: true })
  },
  resizeContent: {
    label: 'Resize',
    permission: 'edit',
    check(doc, cmd) {
      const [x0, y0, x1, y1] = cmd.rect
      if (![x0, y0, x1, y1].every(Number.isFinite) || x1 - x0 < 1 || y1 - y0 < 1) return 'UNKNOWN'
      return contentObjectIds(doc, cmd.page).includes(cmd.id) ? null : 'NOT_FOUND'
    },
    run(doc, cmd) {
      resizeContentObject(doc, cmd.page, cmd.id, cmd.rect)
    },
    touches: (cmd) => ({ pages: [cmd.page], text: true })
  },
  addImage: {
    label: 'Add Image',
    permission: 'edit',
    check(doc, cmd) {
      const [x0, y0, x1, y1] = cmd.rect
      if (![x0, y0, x1, y1].every(Number.isFinite) || x1 - x0 < 1 || y1 - y0 < 1) return 'UNKNOWN'
      if (!validImage(cmd.image)) return 'BAD_IMAGE'
      return readable(doc, cmd.page)
    },
    run: (doc, cmd) => [addImage(doc, cmd.page, cmd.rect, cmd.image)],
    touches: (cmd) => ({ pages: [cmd.page], text: false })
  },
  replaceImage: {
    label: 'Replace Image',
    permission: 'edit',
    check(doc, cmd) {
      if (!validImage(cmd.image)) return 'BAD_IMAGE'
      return contentObjectIds(doc, cmd.page).includes(cmd.id) ? null : 'NOT_FOUND'
    },
    run: (doc, cmd) => [replaceImage(doc, cmd.page, cmd.id, cmd.image)],
    touches: (cmd) => ({ pages: [cmd.page], text: false })
  },
  deleteContent: {
    label: 'Delete',
    permission: 'edit',
    check(doc, cmd) {
      const ids = contentObjectIds(doc, cmd.page)
      return cmd.ids.length > 0 && cmd.ids.every((id) => ids.includes(id)) ? null : 'NOT_FOUND'
    },
    run(doc, cmd) {
      deleteContentObjects(doc, cmd.page, cmd.ids)
    },
    touches: (cmd) => ({ pages: [cmd.page], text: true })
  },
  addSignature: {
    label: (cmd) => (cmd.signature === 'initials' ? 'Add Initials' : 'Add Signature'),
    permission: 'annotate',
    check(doc, cmd) {
      if (cmd.page < 0 || cmd.page >= doc.countPages()) return 'NO_SUCH_PAGE'
      const ok =
        validatePayload(cmd.payload) !== null &&
        // The renderer is untrusted: check the kind at run time too.
        isSignatureKind(cmd.signature) &&
        cmd.center.every((v) => Number.isFinite(v)) &&
        Number.isFinite(cmd.width) &&
        cmd.width > 1 &&
        cmd.width < 5000 &&
        Number.isFinite(cmd.rotation)
      return ok ? null : 'UNKNOWN'
    },
    run(doc, cmd) {
      const payload = validatePayload(cmd.payload)
      if (!payload) return []
      return [
        addSignature(doc, cmd.page, {
          kind: cmd.signature,
          payload,
          center: [cmd.center[0], cmd.center[1]],
          width: cmd.width,
          rotation: cmd.rotation,
          author: cmd.author.slice(0, 100)
        })
      ]
    },
    touches: (cmd) => ({ pages: [cmd.page], text: false })
  },
  rotateSignature: {
    label: 'Rotate Signature',
    permission: 'annotate',
    check(doc, cmd) {
      const [a] = annotsById(doc, cmd.page, [cmd.id])
      if (!a) return 'NOT_FOUND'
      if (isLocked(a)) return 'READ_ONLY'
      if (!Number.isFinite(cmd.rotation)) return 'UNKNOWN'
      return isFolioSignature(a.getObject()) ? null : 'UNSUPPORTED'
    },
    run(doc, cmd) {
      rotateSignature(doc, cmd.page, cmd.id, cmd.rotation)
    },
    touches: (cmd) => ({ pages: [cmd.page], text: false })
  },
  addRedactions: {
    label: (cmd) => (cmd.items.length === 1 ? 'Mark for Redaction' : 'Marks for Redaction'),
    permission: 'annotate',
    check(doc, cmd) {
      if (cmd.items.length === 0 || cmd.items.length > 10_000) return 'UNKNOWN'
      const pages = doc.countPages()
      if (!cmd.items.every((i) => Number.isInteger(i.page) && i.page >= 0 && i.page < pages))
        return 'NO_SUCH_PAGE'
      const finite = (v: readonly number[]): boolean => v.every(Number.isFinite)
      return cmd.items.every((i) =>
        i.quads && i.quads.length > 0
          ? i.quads.every((q) => q.length === 8 && finite(q))
          : i.rect !== undefined && finite(i.rect) && i.rect[2] > i.rect[0] && i.rect[3] > i.rect[1]
      )
        ? null
        : 'UNSUPPORTED'
    },
    run: (doc, cmd) => cmd.items.map((i) => addMark(doc, i.page, i)),
    touches: (cmd) => ({ pages: [...new Set(cmd.items.map((i) => i.page))], text: false })
  },
  removeRedactions: {
    label: (cmd) =>
      cmd.items.reduce((n, i) => n + i.ids.length, 0) === 1
        ? 'Remove Redaction Mark'
        : 'Remove Redaction Marks',
    permission: 'annotate',
    check(doc, cmd) {
      if (cmd.items.length === 0) return 'NOT_FOUND'
      for (const i of cmd.items) {
        if (!Number.isInteger(i.page) || i.page < 0 || i.page >= doc.countPages()) return 'NO_SUCH_PAGE'
        const found = annotsById(doc, i.page, i.ids)
        if (found.length !== i.ids.length || found.some((a) => a.getType() !== 'Redact')) return 'NOT_FOUND'
      }
      return null
    },
    run(doc, cmd) {
      for (const i of cmd.items) deleteWithReplies(doc, i.page, i.ids)
    },
    touches: (cmd) => ({ pages: [...new Set(cmd.items.map((i) => i.page))], text: false })
  },
  addAnnotations: {
    label: (cmd) => {
      const types = new Set(cmd.items.map((i) => i.spec.type))
      const [only] = types
      return types.size === 1 && only ? `Add ${typeName(only)}` : 'Add Annotations'
    },
    permission: 'annotate',
    check(doc, cmd) {
      if (cmd.items.length === 0) return 'UNKNOWN'
      const pages = doc.countPages()
      return cmd.items.every((i) => i.page >= 0 && i.page < pages) ? null : 'NO_SUCH_PAGE'
    },
    run: (doc, cmd) => cmd.items.map((i) => createAnnotation(doc, i.page, i.spec)),
    touches: (cmd) => ({ pages: [...new Set(cmd.items.map((i) => i.page))], text: false })
  },
  moveAnnotations: {
    label: (cmd) => (cmd.ids.length === 1 ? 'Move Annotation' : 'Move Annotations'),
    permission: 'annotate',
    check(doc, cmd) {
      const found = annotsById(doc, cmd.page, cmd.ids)
      if (found.length !== cmd.ids.length) return 'NOT_FOUND'
      if (found.some((a) => isLocked(a))) return 'READ_ONLY'
      return found.every((a) => canMove(a)) ? null : 'UNSUPPORTED'
    },
    run(doc, cmd) {
      moveAnnotations(doc, cmd.page, cmd.ids, cmd.dx, cmd.dy)
    },
    touches: (cmd) => ({ pages: [cmd.page], text: false })
  },
  resizeAnnotation: {
    label: 'Resize Annotation',
    permission: 'annotate',
    check(doc, cmd) {
      const [a] = annotsById(doc, cmd.page, [cmd.id])
      if (!a) return 'NOT_FOUND'
      if (isLocked(a)) return 'READ_ONLY'
      const [x0, y0, x1, y1] = cmd.rect
      if (!(x1 > x0 && y1 > y0)) return 'UNSUPPORTED'
      return canResize(a) ? null : 'UNSUPPORTED'
    },
    run(doc, cmd) {
      resizeAnnotation(doc, cmd.page, cmd.id, cmd.rect)
    },
    touches: (cmd) => ({ pages: [cmd.page], text: false })
  },
  setLineEnds: {
    label: 'Resize Annotation',
    permission: 'annotate',
    check(doc, cmd) {
      const [a] = annotsById(doc, cmd.page, [cmd.id])
      if (!a) return 'NOT_FOUND'
      if (isLocked(a)) return 'READ_ONLY'
      return a.getType() === 'Line' ? null : 'UNSUPPORTED'
    },
    run(doc, cmd) {
      setLineEnds(doc, cmd.page, cmd.id, cmd.line)
    },
    touches: (cmd) => ({ pages: [cmd.page], text: false })
  },
  pasteAnnotations: {
    label: (cmd) => plural(cmd.count, 'Paste Annotation', 'Paste Annotations'),
    permission: 'annotate',
    // The copies are written into /Annots directly (S37).
    resync: true,
    check(doc, cmd) {
      if (cmd.page < 0 || cmd.page >= doc.countPages()) return 'NO_SUCH_PAGE'
      if (cmd.data.byteLength === 0 || cmd.data.byteLength > 64 * 1024 * 1024) return 'UNSUPPORTED'
      if (cmd.at && !(Number.isFinite(cmd.at[0]) && Number.isFinite(cmd.at[1]))) return 'UNSUPPORTED'
      return null
    },
    run: (doc, cmd) => pasteAnnotations(doc, cmd.page, cmd.data, cmd.at),
    touches: (cmd) => ({ pages: [cmd.page], text: false })
  },
  setVertices: {
    label: 'Move Vertex',
    permission: 'annotate',
    check(doc, cmd) {
      const [a] = annotsById(doc, cmd.page, [cmd.id])
      if (!a) return 'NOT_FOUND'
      if (isLocked(a)) return 'READ_ONLY'
      const type = a.getType()
      if (type !== 'PolyLine' && type !== 'Polygon') return 'UNSUPPORTED'
      const min = type === 'Polygon' ? 3 : 2
      const ok =
        cmd.vertices.length >= min &&
        cmd.vertices.length <= 10_000 &&
        cmd.vertices.every((v) => Number.isFinite(v[0]) && Number.isFinite(v[1]))
      return ok ? null : 'UNSUPPORTED'
    },
    run(doc, cmd) {
      setVertices(doc, cmd.page, cmd.id, cmd.vertices)
    },
    touches: (cmd) => ({ pages: [cmd.page], text: false })
  },
  addReply: {
    label: 'Add Reply',
    permission: 'annotate',
    check(doc, cmd) {
      const [a] = annotsById(doc, cmd.page, [cmd.parentId])
      if (!a) return 'NOT_FOUND'
      return isLocked(a) ? 'READ_ONLY' : null
    },
    run: (doc, cmd) => [addReply(doc, cmd.page, cmd.parentId, cmd.contents, cmd.author)],
    touches: (cmd) => ({ pages: [cmd.page], text: false })
  },
  importXfdf: {
    label: 'Import Annotations',
    permission: 'annotate',
    check(doc, cmd) {
      if (cmd.xml.length > 20 * 1024 * 1024) return 'BAD_XFDF'
      try {
        return readXfdf(cmd.xml, doc.countPages()).length > 0 ? null : 'BAD_XFDF'
      } catch {
        return 'BAD_XFDF'
      }
    },
    run(doc, cmd) {
      importXfdf(doc, cmd.xml)
    },
    // touches() has no document: the pages come from the XFDF itself.
    touches: (cmd) => {
      const pages = xfdfPages(cmd.xml, Number.MAX_SAFE_INTEGER)
      return { pages, text: false }
    }
  },
  setAnnotationProps: {
    label: (cmd) => propsLabel(cmd.props),
    permission: 'annotate',
    check(doc, cmd) {
      const found = annotsById(doc, cmd.page, cmd.ids)
      if (found.length !== cmd.ids.length || found.length === 0) return 'NOT_FOUND'
      if (found.some((a) => isLocked(a))) return 'READ_ONLY'
      // Restyling would make MuPDF redraw a signature as a plain stamp; only the author may change.
      const onlyAuthor = Object.entries(cmd.props).every(([k, v]) => k === 'author' || v === undefined)
      if (!onlyAuthor && found.some((a) => isFolioSignature(a.getObject()))) return 'UNSUPPORTED'
      return found.every((a) => EDITABLE_TYPES.has(a.getType())) ? null : 'UNSUPPORTED'
    },
    run(doc, cmd) {
      setProps(doc, cmd.page, cmd.ids, cmd.props)
    },
    touches: (cmd) => ({ pages: [cmd.page], text: false })
  },
  setAnnotationContents: {
    label: 'Edit Text',
    permission: 'annotate',
    check(doc, cmd) {
      const [a] = annotsById(doc, cmd.page, [cmd.id])
      if (!a) return 'NOT_FOUND'
      if (isLocked(a)) return 'READ_ONLY'
      return EDITABLE_TYPES.has(a.getType()) ? null : 'UNSUPPORTED'
    },
    run(doc, cmd) {
      setContents(doc, cmd.page, cmd.id, cmd.contents)
    },
    touches: (cmd) => ({ pages: [cmd.page], text: false })
  },
  eraseInk: {
    label: 'Erase',
    permission: 'annotate',
    check(doc, cmd) {
      const found = annotsById(
        doc,
        cmd.page,
        cmd.edits.map((e) => e.id)
      )
      if (found.length !== cmd.edits.length) return 'NOT_FOUND'
      if (found.some((a) => isLocked(a))) return 'READ_ONLY'
      return found.every((a) => a.getType() === 'Ink') ? null : 'UNSUPPORTED'
    },
    run(doc, cmd) {
      eraseInk(doc, cmd.page, cmd.edits)
    },
    touches: (cmd) => ({ pages: [cmd.page], text: false })
  },
  deleteAnnotations: {
    label: (cmd) => (cmd.ids.length === 1 ? 'Delete Annotation' : 'Delete Annotations'),
    permission: 'annotate',
    check(doc, cmd) {
      const found = annotsById(doc, cmd.page, cmd.ids)
      if (found.length !== cmd.ids.length) return 'NOT_FOUND'
      return found.some((a) => isLocked(a)) ? 'READ_ONLY' : null
    },
    run(doc, cmd) {
      deleteWithReplies(doc, cmd.page, cmd.ids)
    },
    touches: (cmd) => ({ pages: [cmd.page], text: false })
  }
}

function spec<K extends Kind>(cmd: CommandOf<K>): CommandSpec<K> {
  return COMMANDS[cmd.kind]
}

export function commandLabel(cmd: EditCommand): string {
  const label = spec(cmd).label
  return typeof label === 'string' ? label : label(cmd)
}

export function commandCheck(doc: Mupdf.PDFDocument, cmd: EditCommand): EngineErrorCode | null {
  return spec(cmd).check?.(doc, cmd) ?? null
}

/** The command writes objects MuPDF caches per page: re-sync after it (S37). */
export function commandResyncs(cmd: EditCommand): boolean {
  return spec(cmd).resync === true
}

export function commandPermission(cmd: EditCommand): CommandSpec<Kind>['permission'] {
  return spec(cmd).permission
}

/** Runs the command; returns the ids of annotations it created. */
export function mutate(doc: Mupdf.PDFDocument, cmd: EditCommand): readonly number[] {
  return spec(cmd).run(doc, cmd) ?? []
}

export function commandTouches(cmd: EditCommand, pageCount: number, doc: Mupdf.PDFDocument): PageChange {
  return spec(cmd).touches(cmd, pageCount, doc)
}

/** After a new step at `position`: record it; redo steps beyond it are gone. */
export function recordStep(t: EditTrack, position: number, change: PageChange): void {
  for (const k of [...t.steps.keys()]) if (k >= position) t.steps.delete(k)
  t.steps.set(position, change)
}

export function editState(doc: Mupdf.PDFDocument, t: EditTrack): EditState {
  const { position, steps } = doc.getJournal()
  return {
    version: t.version,
    canUndo: doc.canUndo(),
    canRedo: doc.canRedo(),
    undoLabel: position > 0 ? (steps[position - 1] ?? null) : null,
    redoLabel: position < steps.length ? (steps[position] ?? null) : null,
    position,
    dirty: t.forceDirty || position !== t.savedPosition
  }
}

/** New bookmarks: titles that aren't empty, pages that exist, finite points; at most 5000 and 32 deep. */
function validBookmarks(doc: Mupdf.PDFDocument, items: readonly NewBookmark[]): EngineErrorCode | null {
  const pages = doc.countPages()
  let count = 0
  const bad = (list: readonly NewBookmark[], depth: number): boolean =>
    depth > 32 ||
    list.some((b) => {
      count++
      const { page, x, y } = b.dest
      return (
        count > 5000 ||
        cleanTitle(b.title) === '' ||
        !Number.isInteger(page) ||
        page < 0 ||
        page >= pages ||
        (x !== null && !Number.isFinite(x)) ||
        (y !== null && !Number.isFinite(y)) ||
        bad(b.children ?? [], depth + 1)
      )
    })
  return bad(items, 0) ? 'BAD_VALUE' : null
}

function cleanBookmark(b: NewBookmark): NewBookmark {
  return {
    ...b,
    title: cleanTitle(b.title),
    ...(b.children ? { children: b.children.map(cleanBookmark) } : {})
  }
}
