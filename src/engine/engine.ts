import type * as Mupdf from 'mupdf'
import type {
  DocInfo,
  DocumentPermission,
  EngineResult,
  PageSize,
  RenderedPage,
  SearchHit,
  SearchOptions,
  ViewRotation
} from '@shared/engine-types'
import { renderBox, viewMatrix } from '@shared/geometry'
import { classifyError, fail, ok } from './errors'

export type MupdfModule = typeof Mupdf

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
  readonly info: DocInfo
}

/**
 * The PDF engine. Pure TS over MuPDF.js: no DOM, no Electron, so it runs in a
 * Web Worker and in plain Node (tests, CLI). One instance per MuPDF runtime.
 */
export class Engine {
  private readonly docs = new Map<string, OpenDoc>()

  constructor(private readonly mupdf: MupdfModule) {}

  open(docId: string, bytes: Uint8Array | ArrayBuffer, password?: string): EngineResult<DocInfo> {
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
        repaired: doc.wasRepaired()
      }
      this.close(docId)
      this.docs.set(docId, { doc, info })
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

  /**
   * Renders a page at `scale` (1 = 72 dpi; pass zoom × devicePixelRatio) with
   * an extra view-only rotation. Annotations and widgets are included.
   */
  renderPage(
    docId: string,
    pageIndex: number,
    scale: number,
    rotation: ViewRotation
  ): EngineResult<RenderedPage> {
    if (!(scale > 0) || !Number.isFinite(scale)) return fail('UNKNOWN', `invalid scale ${scale}`)
    return this.withPage(docId, pageIndex, (page) => {
      const { Matrix, Pixmap, ColorSpace, DrawDevice } = this.mupdf
      // Shared with the renderer so pixel ↔ page conversions match the bitmap exactly.
      const ctm = viewMatrix(scale, rotation) as Mupdf.Matrix
      const ibox = renderBox(page.getBounds(), scale, rotation) as Mupdf.Rect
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

  close(docId: string): void {
    const d = this.docs.get(docId)
    if (!d) return
    this.docs.delete(docId)
    d.doc.destroy()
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
