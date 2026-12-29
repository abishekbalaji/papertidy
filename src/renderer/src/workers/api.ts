import type { RasterFormat, RasterOptions } from '@engine/export/images'
import type { ImageInput, ImagePageOptions, PaperName } from '@shared/convert/convert'
import type { CompareResult } from '@shared/compare/compare'
import type { PrintedPage } from '@shared/pages/print'
import type { PageOptions } from '@engine/pages/print'
import type { ActionStep } from '@shared/automation/actions'
import type { OcrWord } from '@shared/text/ocr'
import type { AttachmentInfo, AttachmentRef, LayerInfo, NewBookmark } from '@shared/document/structure'
import type { HeadingOptions } from '@engine/structure/headings'
import type { ExportComparisonOptions } from '@engine/compare/export'
import type { SecuritySpec } from '@shared/document/security'
import type { DocumentProperties, FontInfo } from '@shared/document/properties'
import type {
  BackgroundSpec,
  DecorationKind,
  PageTextSpec,
  WatermarkSpec
} from '@shared/document/decorations'
import type { ContentObjectInfo, EditableLink, TextLineInfo } from '@shared/engine-types'
import type { FontRef } from '@shared/text/fonts'
import type { FlattenSelection } from '@engine/annotations/flatten'
import type { FormEntry } from '@shared/document/form-data'
import type { PatternHit, PatternSpec } from '@shared/redaction/redact-patterns'
import type { RedactionReport } from '@shared/redaction/redaction'
import type { OcrPage } from '@shared/text/ocr'
import type { OptimizeOptions, OptimizeReport, SizeBreakdown } from '@shared/convert/optimize'
import type { RedactRequest } from '@engine/redaction/verify-redaction'
import type { SignatureDetails, SignatureField, SignatureTarget } from '@shared/signing/digital-signatures'
import type { LabelRange } from '@shared/pages/page-labels'
import type {
  AnnotInfo,
  DocInfo,
  EditCommand,
  EditResult,
  EditState,
  EngineResult,
  FieldInfo,
  FieldRef,
  FormInfo,
  MarkInfo,
  MergeSource,
  NUpOptions,
  OutlineNode,
  PageLink,
  PageSize,
  PageText,
  PixelRect,
  SavedBytes,
  SearchHit,
  SearchOptions,
  SplitOutput,
  SplitPlan,
  TextHit,
  TextSearchOptions,
  ViewRotation
} from '@shared/engine-types'

/** A rendered page as it crosses from the view worker: an ImageBitmap, transferred. */
export interface RenderedBitmap {
  readonly width: number
  readonly height: number
  readonly bitmap: ImageBitmap
  /** Time spent in MuPDF + bitmap creation, for perf tracking (S2). */
  readonly renderMs: number
}

/** The Comlink API a view worker exposes. Holds one or more open documents. */
export interface ViewWorkerApi {
  /** Must be called once before anything else. */
  init(wasmModule: WebAssembly.Module): Promise<void>
  open(docId: string, bytes: ArrayBuffer, password?: string, startVersion?: number): EngineResult<DocInfo>
  pageSize(docId: string, pageIndex: number): EngineResult<PageSize>
  pageSizes(docId: string): EngineResult<PageSize[]>
  properties(docId: string): EngineResult<DocumentProperties>
  authenticate(docId: string, password: string): EngineResult<DocInfo>
  fonts(docId: string, from: number, to: number): EngineResult<(FontInfo & { readonly id: number })[]>
  pageLinks(docId: string, pageIndex: number): EngineResult<PageLink[]>
  outline(docId: string): EngineResult<OutlineNode[]>
  pageText(docId: string, pageIndex: number): EngineResult<PageText>
  plainText(docId: string, from: number, to: number): EngineResult<string[]>
  searchText(
    docId: string,
    query: string,
    options: TextSearchOptions,
    from: number,
    to: number
  ): EngineResult<TextHit[]>
  renderPage(
    docId: string,
    pageIndex: number,
    scale: number,
    rotation: ViewRotation,
    clip?: PixelRect
  ): Promise<EngineResult<RenderedBitmap>>
  /** M19: a page as PNG bytes (on a white background), made in the worker. */
  pagePng(docId: string, pageIndex: number, scale: number): Promise<EngineResult<ArrayBuffer>>
  searchPages(
    docId: string,
    needle: string,
    from: number,
    to: number,
    options?: SearchOptions
  ): EngineResult<SearchHit[]>
  editState(docId: string): EngineResult<EditState>
  apply(docId: string, cmd: EditCommand): EngineResult<EditResult>
  undo(docId: string): EngineResult<EditResult>
  redo(docId: string): EngineResult<EditResult>
  pageAnnotations(docId: string, pageIndex: number): EngineResult<AnnotInfo[]>
  annotationIndex(docId: string, from: number, to: number): EngineResult<AnnotInfo[]>
  exportXfdf(docId: string, href: string): EngineResult<{ xml: string; count: number }>
  /** M21: annotations as a small PDF to paste anywhere (null when none can be copied). */
  copyAnnotations(
    docId: string,
    page: number,
    ids: readonly number[]
  ): EngineResult<{
    bytes: Uint8Array
    count: number
    bounds: readonly [number, number, number, number]
  } | null>
  probe(bytes: Uint8Array, password?: string): EngineResult<{ pageCount: number }>
  currentBytes(docId: string): EngineResult<Uint8Array>
  pageFields(docId: string, page: number): EngineResult<FieldInfo[]>
  contentObjects(docId: string, page: number): EngineResult<ContentObjectInfo[]>
  textLineAt(docId: string, page: number, x: number, y: number): EngineResult<TextLineInfo | null>
  editableLinks(docId: string, page: number): EngineResult<EditableLink[]>
  missingGlyphs(text: string, font: FontRef, fontBytes?: Uint8Array): EngineResult<string[]>
  signatureCount(docId: string): EngineResult<number>
  formIndex(docId: string): EngineResult<FieldRef[]>
  formInfo(docId: string): EngineResult<FormInfo>
  signatures(docId: string, roots: readonly Uint8Array[]): Promise<EngineResult<SignatureField[]>>
  redactionMarks(docId: string): EngineResult<MarkInfo[]>
  prepareSignature(
    docId: string,
    target: SignatureTarget,
    details: SignatureDetails
  ): EngineResult<Uint8Array>
  formValues(docId: string): EngineResult<FormEntry[]>
  pageLabels(docId: string): EngineResult<{ ranges: LabelRange[]; labels: string[] }>
  attachments(docId: string): EngineResult<AttachmentInfo[]>
  layers(docId: string): EngineResult<LayerInfo[]>
  setLayerVisible(docId: string, index: number, visible: boolean): EngineResult<EditResult>
  attachmentBytes(docId: string, ref: AttachmentRef): EngineResult<Uint8Array>
  /** Bytes are transferred. The document is clean only after markSaved. */
  save(docId: string, mode: SavedBytes['mode']): EngineResult<SavedBytes>
  markSaved(docId: string, position: number): EngineResult<EditState>
  markDirty(docId: string): EngineResult<EditState>
  close(docId: string): void
  /** Test hook for S8: allocates (and leaks) WASM memory until MuPDF fails. */
  exhaustMemory(): EngineResult<never>
}

/** The Comlink API of the job worker (long-running jobs; skeleton in M0). */
export interface JobWorkerApi {
  init(wasmModule: WebAssembly.Module): Promise<void>
  /** Opens and re-saves a document. Proves the bytes → job → bytes pipeline. */
  roundTrip(bytes: ArrayBuffer): EngineResult<ArrayBuffer>
  /**
   * Flattens annotations into the page contents (M4): all, or `selection`
   * on one page. Returns the new bytes and how many were flattened.
   */
  flattenAnnotations(
    bytes: ArrayBuffer,
    password: string | undefined,
    selection: FlattenSelection
  ): EngineResult<{ readonly bytes: ArrayBuffer; readonly count: number }>
  /**
   * Test-only destructive job (reached only through the E2E test hooks):
   * empties a page's content, after an optional delay to test cancelling.
   */
  /** M5: a new document of `pages` (0-based, in this order), with the bookmarks into them. */
  /** M8: a watermark on the chosen pages (PaperTidy's earlier ones replaced if asked). */
  addWatermark(
    bytes: ArrayBuffer,
    password: string | undefined,
    spec: WatermarkSpec,
    fontBytes: Uint8Array | undefined,
    image: Uint8Array | undefined
  ): EngineResult<{ readonly bytes: ArrayBuffer; readonly pages: number }>
  /** M8: headers and footers, page numbers or Bates numbers on the chosen pages. */
  addPageText(
    bytes: ArrayBuffer,
    password: string | undefined,
    kind: 'HeaderFooter' | 'Bates',
    spec: PageTextSpec,
    fontBytes: Uint8Array | undefined
  ): EngineResult<{ readonly bytes: ArrayBuffer; readonly pages: number }>
  /** M8: a colour or picture under the chosen pages' content. */
  addBackground(
    bytes: ArrayBuffer,
    password: string | undefined,
    spec: BackgroundSpec,
    image: Uint8Array | undefined
  ): EngineResult<{ readonly bytes: ArrayBuffer; readonly pages: number }>
  /** M8: PaperTidy's decorations of one kind taken out of every page. */
  removeDecorations(
    bytes: ArrayBuffer,
    password: string | undefined,
    kind: DecorationKind
  ): EngineResult<{ readonly bytes: ArrayBuffer; readonly pages: number }>
  extractPages(
    bytes: ArrayBuffer,
    password: string | undefined,
    pages: readonly number[]
  ): EngineResult<ArrayBuffer>
  /**
   * M5: the files a split makes. `progress` hears how many pages are done
   * (split by size measures as it goes). `oversized` lists pages over the
   * size limit on their own.
   */
  splitDocument(
    bytes: ArrayBuffer,
    password: string | undefined,
    plan: SplitPlan,
    // A Comlink proxy: a promise on the worker side.
    progress: (pagesDone: number, total: number) => Promise<void> | void
  ): Promise<EngineResult<{ readonly parts: readonly SplitOutput[]; readonly oversized: readonly number[] }>>
  /** M5: page counts of files to merge (or why not: PASSWORD_REQUIRED, NOT_A_PDF…). */
  probeFiles(
    files: readonly { readonly bytes: Uint8Array; readonly password?: string }[]
  ): EngineResult<{ readonly pageCount: number }>[]
  /** M5: one new document of the sources' pages, in order; bookmarks nested under each file's name. */
  mergeDocuments(
    sources: readonly MergeSource[],
    // A Comlink proxy: a promise on the worker side.
    progress: (filesDone: number) => Promise<void> | void
  ): EngineResult<ArrayBuffer>
  /** M5: duplex scans, fronts and backs alternating. */
  interleaveDocuments(
    fronts: MergeSource,
    backs: MergeSource,
    reverseBacks: boolean
  ): EngineResult<ArrayBuffer>
  /**
   * M5 auto-crop: each page's visible content (page space), or null for a
   * blank page. `progress` hears how many pages are done.
   */
  /**
   * M10 Search & Redact: every match of the patterns, page by page, at most
   * MAX_HITS (then `truncated`). `progress` hears pages done and the total.
   */
  /**
   * M10: applies the marks and sanitizes as asked, rewrites the file (never
   * incremental), and checks the result. `progress` hears pages done (hidden text).
   */
  redactDocument(
    bytes: ArrayBuffer,
    password: string | undefined,
    request: RedactRequest,
    // A Comlink proxy: a promise on the worker side.
    progress: (done: number, total: number) => Promise<void> | void
  ): EngineResult<{ readonly bytes: ArrayBuffer; readonly report: RedactionReport }>
  /** M14: the document as Markdown, HTML or Word (from the export model); `progress` hears pages read. */
  exportDocument(
    bytes: ArrayBuffer,
    password: string | undefined,
    format: 'md' | 'html' | 'docx',
    fallbackTitle: string,
    progress: (done: number, total: number) => Promise<void> | void
  ): Promise<EngineResult<ArrayBuffer>>
  /** M14 Pages as Images: open the document once in this job worker; the page count. */
  rasterOpen(bytes: ArrayBuffer, password: string | undefined): EngineResult<number>
  /** M14: one page as PNG, JPEG or WebP (WebP encoded here with OffscreenCanvas). */
  rasterPage(page: number, format: RasterFormat, options: RasterOptions): Promise<EngineResult<ArrayBuffer>>
  /** M14 Embedded Images: every image the pages draw, once, original format where possible. */
  extractImages(
    bytes: ArrayBuffer,
    password: string | undefined,
    progress: (done: number, total: number) => Promise<void> | void
  ): EngineResult<{
    readonly images: { readonly page: number; readonly ext: string; readonly bytes: ArrayBuffer }[]
    readonly inline: number
    readonly failed: number
  }>
  /**
   * M15: compares two documents (D-038). `progress` hears the stage (reading
   * pages, aligning them, the visual diff) and how far it is.
   */
  compareDocuments(
    old: ArrayBuffer,
    oldPassword: string | undefined,
    neu: ArrayBuffer,
    newPassword: string | undefined,
    progress: (stage: 'read' | 'text' | 'visual', done: number, total: number) => Promise<void> | void
  ): EngineResult<CompareResult>
  /**
   * M15 Export Annotated PDF: the new version with the changes as
   * annotations, after summary pages (written with the given Noto Sans
   * regular and bold). Refused when the new version doesn't allow annotating.
   */
  exportComparison(
    neu: ArrayBuffer,
    newPassword: string | undefined,
    result: CompareResult,
    options: ExportComparisonOptions,
    fonts: { readonly regular: Uint8Array; readonly bold: Uint8Array }
  ): EngineResult<{ readonly bytes: ArrayBuffer; readonly summaryPages: number }>
  /** M16 Bookmarks from Headings: bookmarks for the document's headings; `progress` hears pages read. */
  headingBookmarks(
    bytes: ArrayBuffer,
    password: string | undefined,
    options: HeadingOptions,
    progress: (done: number, total: number) => Promise<void> | void
  ): EngineResult<NewBookmark[]>
  /**
   * M17 Print: opens the document for printing in this job worker, with the
   * layers to print (MuPDF index → shown). Refused when the document doesn't
   * allow printing; `lowRes` when it allows only low-resolution printing.
   */
  printOpen(
    bytes: ArrayBuffer,
    password: string | undefined,
    layers: readonly (readonly [number, boolean])[]
  ): EngineResult<{ readonly pages: number; readonly lowRes: boolean }>
  /** M17: one page for printing (SVG, or a PNG when `dpi` is set). */
  printPage(page: number, options: PageOptions): EngineResult<PrintedPage>
  /**
   * M18: runs an Action's steps on one file. Text recognition, fonts and
   * progress come from the renderer through `hooks` (Comlink proxies).
   * `bates` is the next Bates number (counting on across files); the result
   * says where it got to.
   */
  runSteps(
    bytes: ArrayBuffer,
    password: string | undefined,
    steps: readonly ActionStep[],
    info: {
      readonly fileName: string
      readonly date: string
      readonly passwords: { readonly open?: string | undefined; readonly permissions?: string | undefined }
      readonly bates: number | null
    },
    hooks: {
      ocrStart(languages: readonly string[], pages: number): Promise<number>
      recognize(
        png: ArrayBuffer,
        deskew: boolean
      ): Promise<{ words: OcrWord[]; confidence: number; pdf: ArrayBuffer; skew: number }>
      ocrEnd(): Promise<void>
      fontBytes(ref: FontRef): Promise<ArrayBuffer | undefined>
      progress(text: string): Promise<void> | void
    }
  ): Promise<
    EngineResult<{ readonly bytes: ArrayBuffer; readonly notes: string[]; readonly bates: number | null }>
  >
  /** M14: a new PDF of blank pages. */
  blankPdf(size: PaperName, landscape: boolean, count: number): EngineResult<ArrayBuffer>
  /** M14: a new PDF of one page per image; `progress` hears images done. */
  imagesToPdf(
    inputs: readonly ImageInput[],
    options: ImagePageOptions,
    progress: (done: number, total: number) => Promise<void> | void
  ): EngineResult<ArrayBuffer>
  /** M12: what the file is made of (images, fonts, content, metadata, other). */
  analyzeSize(bytes: ArrayBuffer, password: string | undefined): EngineResult<SizeBreakdown>
  /**
   * M12 Optimize: images, grayscale, unused resources and a lossless
   * rewrite. `progress` hears images done, then the writing.
   */
  optimizeDocument(
    bytes: ArrayBuffer,
    password: string | undefined,
    options: OptimizeOptions,
    // A Comlink proxy: a promise on the worker side.
    progress: (stage: 'images' | 'writing', done: number, total: number) => Promise<void> | void
  ): EngineResult<{ readonly bytes: ArrayBuffer; readonly report: OptimizeReport }>
  /** M13: the document rewritten with new security (or none); `password` must give owner rights if anything is restricted. */
  setSecurity(bytes: ArrayBuffer, password: string | undefined, spec: SecuritySpec): EngineResult<ArrayBuffer>
  /** M12: the lossless rewrite alone, for saving an optimized document. */
  rewriteLossless(bytes: ArrayBuffer, password: string | undefined): EngineResult<ArrayBuffer>
  /**
   * M11 OCR, in one job worker: open the document once, render the pages
   * to recognize one by one, then write the text layers (a full rewrite).
   */
  ocrOpen(
    bytes: ArrayBuffer,
    password: string | undefined
  ): EngineResult<{ readonly pageCount: number; readonly withoutText: number[] }>
  ocrRender(
    page: number,
    opts: { readonly contrast: boolean; readonly quarter: 0 | 90 | 180 | 270 }
  ): EngineResult<{
    readonly png: ArrayBuffer
    readonly width: number
    readonly height: number
    readonly dpi: number
  }>
  ocrWrite(
    results: readonly OcrPage[],
    fontPdf: ArrayBuffer,
    force: boolean
  ): EngineResult<{ readonly bytes: ArrayBuffer; readonly layers: number }>
  findPatterns(
    bytes: ArrayBuffer,
    password: string | undefined,
    patterns: readonly PatternSpec[],
    // A Comlink proxy: a promise on the worker side.
    progress: (done: number, total: number) => Promise<void> | void
  ): Promise<EngineResult<{ readonly hits: PatternHit[]; readonly truncated: boolean }>>
  contentBounds(
    bytes: ArrayBuffer,
    password: string | undefined,
    pages: readonly number[],
    // A Comlink proxy: a promise on the worker side.
    progress: (done: number) => Promise<void> | void
  ): Promise<EngineResult<(readonly [number, number, number, number] | null)[]>>
  /** M5: a new document with 2 or 4 pages on each sheet (annotations baked in). */
  nUpDocument(
    bytes: ArrayBuffer,
    password: string | undefined,
    options: NUpOptions
  ): EngineResult<ArrayBuffer>
  /** M6: form fields baked into the page content (their values stay as they look). */
  flattenForm(
    bytes: ArrayBuffer,
    password: string | undefined
  ): EngineResult<{ readonly bytes: ArrayBuffer; readonly count: number }>
  testClearPage(
    bytes: ArrayBuffer,
    password: string | undefined,
    page: number,
    delayMs: number
  ): Promise<EngineResult<ArrayBuffer>>
}
