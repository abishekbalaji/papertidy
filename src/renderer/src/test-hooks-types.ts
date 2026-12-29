import type {
  AnnotInfo,
  DocInfo,
  EditCommand,
  EditState,
  EngineResult,
  FieldInfo,
  OutlineNode,
  PageLink,
  ContentObjectInfo,
  PageSize,
  SearchHit,
  ViewRotation
} from '../../shared/engine-types'
import type { ViewerDebug } from './viewer/viewer-debug'
import type { FontRef } from '../../shared/text/fonts'

/** What E2E tests can call through `window.__papertidyTest`. Installed only with --papertidy-test-hooks. */
export interface PaperTidyTestHooks {
  open(docId: string, bytes: ArrayBuffer, password?: string): Promise<EngineResult<DocInfo>>
  render(
    docId: string,
    page: number,
    scale: number,
    rotation?: ViewRotation
  ): Promise<EngineResult<{ width: number; height: number; renderMs: number; totalMs: number }>>
  search(docId: string, needle: string, from: number, to: number): Promise<EngineResult<SearchHit[]>>
  close(docId: string): void
  pageSizes(docId: string): Promise<EngineResult<PageSize[]>>
  pageAnnotations(docId: string, page: number): Promise<EngineResult<AnnotInfo[]>>
  pageFields(docId: string, page: number): Promise<EngineResult<FieldInfo[]>>
  /** The links of a page as the viewer reads them (M2). */
  pageLinks(docId: string, page: number): Promise<EngineResult<PageLink[]>>
  /** The outline (bookmarks), as the panel reads it (M16). */
  outline(docId: string): Promise<EngineResult<OutlineNode[]>>
  /** Content PaperTidy added to a page (M8). */
  contentObjects(docId: string, page: number): Promise<EngineResult<ContentObjectInfo[]>>
  exhaustMemory(docId: string): Promise<EngineResult<never>>
  stats(): { workers: number; docsPerWorker: number[] }
  crashes(): string[]
  devicePixelRatio(): number
  /** The viewer state of an open document, or null. */
  viewer(docId: string): ViewerDebug | null
  /** Client coordinates of a character in the viewer (page text must be loaded). */
  charPoint(
    docId: string,
    page: number,
    line: number,
    char: number,
    edge: 'start' | 'center' | 'end'
  ): { x: number; y: number } | null
  /** Runs the test-only destructive job (empties a page) through the command bus. */
  clearPage(docId: string, page: number, delayMs?: number): Promise<EngineResult<EditState>>
  /** Runs an edit command through the command bus, as the UI would. */
  run(docId: string, cmd: EditCommand): Promise<EngineResult<EditState>>
  /** Undo / redo through the command bus. */
  undo(docId: string): Promise<EngineResult<EditState>>
  redo(docId: string): Promise<EngineResult<EditState>>
  /** Opens bytes as a new document without a file (M5), as extract and merge do. */
  openNew(name: string, bytes: ArrayBuffer): Promise<string>
  /** Runs one crash-recovery tick now instead of waiting for the interval. */
  recoveryTick(): Promise<void>
  /** The selected annotations: page and ids (empty when none). */
  annotSelection(): { docId: string | null; page: number; ids: readonly number[] }
  /** The id of the active tab (= engine docId), or null. */
  activeDoc(): string | null
  /** M21: the text selection's first and last page (null when none). */
  textSelection(): { docId: string | null; from: number; to: number } | null
  /** The edit state the renderer holds for a document (undo labels, dirty, version). */
  edit(docId: string): EditState
  /** Reads one pixel of the viewer canvas (device pixels), or null. */
  canvasPixel(x: number, y: number): [number, number, number, number] | null
  /** A font's file as the engine would get it (M8): its size and first four bytes. */
  fontBytes(ref: FontRef): Promise<{ length: number; head: number[] } | null>
  /** Draws a typed signature (M7) and reports its size and how many pixels have ink. */
  /**
   * M11 (S53): recognizes PNGs with a pool of `workers` Tesseract workers
   * (PaperTidy's own files); each one's text and confidence, and the pool size.
   */
  /** Pauses Recognize Text before each page (ms; 0 = off), so a test can press Cancel mid-run. */
  setOcrPageDelay(ms: number): void
  /** Pauses Optimize before its job starts (ms; 0 = off), for the same reason. */
  setOptimizeDelay(ms: number): void
  ocrPngs(
    pngs: readonly ArrayBuffer[],
    workers: number
  ): Promise<{ texts: string[]; confidences: number[]; size: number; ms: number }>
  typedSignature(
    text: string,
    font: 'dancing' | 'vibes' | 'caveat'
  ): Promise<{ width: number; height: number; bytes: number; ink: number }>
}

declare global {
  interface Window {
    __papertidyTest?: PaperTidyTestHooks
  }
}
