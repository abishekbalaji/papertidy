import type { DocumentProperties, FontInfo } from '@shared/document/properties'
import type { ContentObjectInfo, EditableLink, TextLineInfo } from '@shared/engine-types'
import type { MarkInfo } from '@shared/engine-types'
import type { SignatureDetails, SignatureField, SignatureTarget } from '@shared/signing/digital-signatures'
import type { FontRef } from '@shared/text/fonts'
import * as Comlink from 'comlink'
import type { FormEntry } from '@shared/document/form-data'
import type { AttachmentInfo, AttachmentRef, LayerInfo } from '@shared/document/structure'
import type { LabelRange } from '@shared/pages/page-labels'
import type {
  AnnotInfo,
  DocInfo,
  EditCommand,
  EditResult,
  EditState,
  EngineError,
  EngineResult,
  FieldInfo,
  FieldRef,
  FormInfo,
  OutlineNode,
  PageLink,
  PageSize,
  PageText,
  PixelRect,
  SavedBytes,
  SearchHit,
  SearchOptions,
  TextHit,
  TextSearchOptions,
  ViewRotation
} from '@shared/engine-types'
import { exposeStackPointer } from '@shared/util/wasm-guard'
import type { JobWorkerApi, RenderedBitmap, ViewWorkerApi } from '../workers/api'
import JobWorker from '../workers/job.worker?worker'
import ViewWorker from '../workers/view.worker?worker'
import wasmUrl from '@mupdf-dist/mupdf-wasm.wasm?url'

/** Messages match src/engine/core/errors.ts; duplicated because the renderer must not import the engine. */
const CRASHED: EngineError = { code: 'WORKER_CRASHED', message: 'The document engine stopped unexpectedly.' }
const CANCELLED: EngineError = { code: 'CANCELLED', message: 'The operation was cancelled.' }

interface Slot {
  readonly id: number
  readonly worker: Worker
  readonly api: Comlink.Remote<ViewWorkerApi>
  readonly ready: Promise<void>
  /** Rejects when the worker dies; every call races against it. */
  readonly died: Promise<never>
  readonly docs: Set<string>
  dead: boolean
  kill(reason: string): void
}

export type CrashListener = (docId: string, error: EngineError) => void

export function defaultMaxWorkers(): number {
  return Math.min(8, Math.max(2, (navigator.hardwareConcurrency || 4) - 1))
}

let compiled: Promise<WebAssembly.Module> | undefined

/**
 * Fetches and compiles mupdf-wasm.wasm once per renderer, its stack pointer
 * exported for the workers' guard (D-047); workers only instantiate it.
 */
function compileWasm(): Promise<WebAssembly.Module> {
  compiled ??= fetch(wasmUrl)
    .then((r) => r.arrayBuffer())
    .then((b) => WebAssembly.compile(exposeStackPointer(new Uint8Array(b))))
  return compiled
}

/**
 * Runs MuPDF in view workers, one per open document up to `maxWorkers`; past
 * that, documents share the least-loaded worker (D-004). A worker that dies or
 * runs out of memory takes down only the documents on it.
 */
export class EngineHost {
  private readonly slots = new Set<Slot>()
  private readonly slotOf = new Map<string, Slot>()
  private readonly crashListeners = new Set<CrashListener>()
  private nextSlotId = 1

  constructor(private readonly maxWorkers = defaultMaxWorkers()) {}

  onCrash(listener: CrashListener): () => void {
    this.crashListeners.add(listener)
    return () => this.crashListeners.delete(listener)
  }

  async open(
    docId: string,
    bytes: ArrayBuffer,
    password?: string,
    startVersion?: number
  ): Promise<EngineResult<DocInfo>> {
    this.close(docId)
    const slot = this.pickSlot()
    slot.docs.add(docId)
    this.slotOf.set(docId, slot)
    // Structured clone copies the bytes, so the caller keeps its copy for reopen/recovery.
    const result = await this.call(slot, () => slot.api.open(docId, bytes, password, startVersion))
    if (!result.ok) this.release(docId)
    return result
  }

  pageSize(docId: string, pageIndex: number): Promise<EngineResult<PageSize>> {
    return this.withSlot(docId, (slot) => slot.api.pageSize(docId, pageIndex))
  }

  properties(docId: string): Promise<EngineResult<DocumentProperties>> {
    return this.withSlot(docId, (slot) => slot.api.properties(docId))
  }

  authenticate(docId: string, password: string): Promise<EngineResult<DocInfo>> {
    return this.withSlot(docId, (slot) => slot.api.authenticate(docId, password))
  }

  fonts(
    docId: string,
    from: number,
    to: number
  ): Promise<EngineResult<(FontInfo & { readonly id: number })[]>> {
    return this.withSlot(docId, (slot) => slot.api.fonts(docId, from, to))
  }

  pageSizes(docId: string): Promise<EngineResult<PageSize[]>> {
    return this.withSlot(docId, (slot) => slot.api.pageSizes(docId))
  }

  pageLinks(docId: string, pageIndex: number): Promise<EngineResult<PageLink[]>> {
    return this.withSlot(docId, (slot) => slot.api.pageLinks(docId, pageIndex))
  }

  outline(docId: string): Promise<EngineResult<OutlineNode[]>> {
    return this.withSlot(docId, (slot) => slot.api.outline(docId))
  }

  pageText(docId: string, pageIndex: number): Promise<EngineResult<PageText>> {
    return this.withSlot(docId, (slot) => slot.api.pageText(docId, pageIndex))
  }

  plainText(docId: string, from: number, to: number): Promise<EngineResult<string[]>> {
    return this.withSlot(docId, (slot) => slot.api.plainText(docId, from, to))
  }

  searchText(
    docId: string,
    query: string,
    options: TextSearchOptions,
    from: number,
    to: number
  ): Promise<EngineResult<TextHit[]>> {
    return this.withSlot(docId, (slot) => slot.api.searchText(docId, query, options, from, to))
  }

  renderPage(
    docId: string,
    pageIndex: number,
    scale: number,
    rotation: ViewRotation,
    clip?: PixelRect
  ): Promise<EngineResult<RenderedBitmap>> {
    return this.withSlot(docId, (slot) => slot.api.renderPage(docId, pageIndex, scale, rotation, clip))
  }

  pagePng(docId: string, pageIndex: number, scale: number): Promise<EngineResult<ArrayBuffer>> {
    return this.withSlot(docId, (slot) => slot.api.pagePng(docId, pageIndex, scale))
  }

  searchPages(
    docId: string,
    needle: string,
    from: number,
    to: number,
    options?: SearchOptions
  ): Promise<EngineResult<SearchHit[]>> {
    return this.withSlot(docId, (slot) => slot.api.searchPages(docId, needle, from, to, options))
  }

  editState(docId: string): Promise<EngineResult<EditState>> {
    return this.withSlot(docId, (slot) => slot.api.editState(docId))
  }

  apply(docId: string, cmd: EditCommand): Promise<EngineResult<EditResult>> {
    return this.withSlot(docId, (slot) => slot.api.apply(docId, cmd))
  }

  undo(docId: string): Promise<EngineResult<EditResult>> {
    return this.withSlot(docId, (slot) => slot.api.undo(docId))
  }

  redo(docId: string): Promise<EngineResult<EditResult>> {
    return this.withSlot(docId, (slot) => slot.api.redo(docId))
  }

  pageAnnotations(docId: string, pageIndex: number): Promise<EngineResult<AnnotInfo[]>> {
    return this.withSlot(docId, (slot) => slot.api.pageAnnotations(docId, pageIndex))
  }

  annotationIndex(docId: string, from: number, to: number): Promise<EngineResult<AnnotInfo[]>> {
    return this.withSlot(docId, (slot) => slot.api.annotationIndex(docId, from, to))
  }

  pageFields(docId: string, page: number): Promise<EngineResult<FieldInfo[]>> {
    return this.withSlot(docId, (slot) => slot.api.pageFields(docId, page))
  }

  contentObjects(docId: string, page: number): Promise<EngineResult<ContentObjectInfo[]>> {
    return this.withSlot(docId, (slot) => slot.api.contentObjects(docId, page))
  }

  textLineAt(docId: string, page: number, x: number, y: number): Promise<EngineResult<TextLineInfo | null>> {
    return this.withSlot(docId, (slot) => slot.api.textLineAt(docId, page, x, y))
  }

  editableLinks(docId: string, page: number): Promise<EngineResult<EditableLink[]>> {
    return this.withSlot(docId, (slot) => slot.api.editableLinks(docId, page))
  }

  missingGlyphs(
    docId: string,
    text: string,
    font: FontRef,
    fontBytes?: Uint8Array
  ): Promise<EngineResult<string[]>> {
    return this.withSlot(docId, (slot) => slot.api.missingGlyphs(text, font, fontBytes))
  }

  signatureCount(docId: string): Promise<EngineResult<number>> {
    return this.withSlot(docId, (slot) => slot.api.signatureCount(docId))
  }

  formIndex(docId: string): Promise<EngineResult<FieldRef[]>> {
    return this.withSlot(docId, (slot) => slot.api.formIndex(docId))
  }

  formValues(docId: string): Promise<EngineResult<FormEntry[]>> {
    return this.withSlot(docId, (slot) => slot.api.formValues(docId))
  }

  formInfo(docId: string): Promise<EngineResult<FormInfo>> {
    return this.withSlot(docId, (slot) => slot.api.formInfo(docId))
  }

  /** The bytes to sign: the document now, plus the signature field and placeholders (M9). */
  prepareSignature(
    docId: string,
    target: SignatureTarget,
    details: SignatureDetails
  ): Promise<EngineResult<Uint8Array>> {
    return this.withSlot(docId, (slot) => slot.api.prepareSignature(docId, target, details))
  }

  /** The redaction marks with the text under each (M10). */
  redactionMarks(docId: string): Promise<EngineResult<MarkInfo[]>> {
    return this.withSlot(docId, (slot) => slot.api.redactionMarks(docId))
  }

  /** Signature fields and their verification (M9); `roots` from main's trust list. */
  signatures(docId: string, roots: readonly Uint8Array[]): Promise<EngineResult<SignatureField[]>> {
    return this.withSlot(docId, (slot) => slot.api.signatures(docId, roots))
  }

  pageLabels(docId: string): Promise<EngineResult<{ ranges: LabelRange[]; labels: string[] }>> {
    return this.withSlot(docId, (slot) => slot.api.pageLabels(docId))
  }

  layers(docId: string): Promise<EngineResult<LayerInfo[]>> {
    return this.withSlot(docId, (slot) => slot.api.layers(docId))
  }

  setLayerVisible(docId: string, index: number, visible: boolean): Promise<EngineResult<EditResult>> {
    return this.withSlot(docId, (slot) => slot.api.setLayerVisible(docId, index, visible))
  }

  attachments(docId: string): Promise<EngineResult<AttachmentInfo[]>> {
    return this.withSlot(docId, (slot) => slot.api.attachments(docId))
  }

  attachmentBytes(docId: string, ref: AttachmentRef): Promise<EngineResult<Uint8Array>> {
    return this.withSlot(docId, (slot) => slot.api.attachmentBytes(docId, ref))
  }

  /** The document as it is now (unsaved changes included), for jobs that read it. Changes nothing. */
  currentBytes(docId: string): Promise<EngineResult<Uint8Array>> {
    return this.withSlot(docId, (slot) => slot.api.currentBytes(docId))
  }

  /** Another PDF's page count (insert from file), on the worker of the document it goes into. */
  probe(docId: string, bytes: Uint8Array, password?: string): Promise<EngineResult<{ pageCount: number }>> {
    return this.withSlot(docId, (slot) => slot.api.probe(bytes, password))
  }

  copyAnnotations(
    docId: string,
    page: number,
    ids: readonly number[]
  ): Promise<
    EngineResult<{
      bytes: Uint8Array
      count: number
      bounds: readonly [number, number, number, number]
    } | null>
  > {
    return this.withSlot(docId, (slot) => slot.api.copyAnnotations(docId, page, ids))
  }

  exportXfdf(docId: string, href: string): Promise<EngineResult<{ xml: string; count: number }>> {
    return this.withSlot(docId, (slot) => slot.api.exportXfdf(docId, href))
  }

  save(docId: string, mode: SavedBytes['mode']): Promise<EngineResult<SavedBytes>> {
    return this.withSlot(docId, (slot) => slot.api.save(docId, mode))
  }

  markSaved(docId: string, position: number): Promise<EngineResult<EditState>> {
    return this.withSlot(docId, (slot) => slot.api.markSaved(docId, position))
  }

  markDirty(docId: string): Promise<EngineResult<EditState>> {
    return this.withSlot(docId, (slot) => slot.api.markDirty(docId))
  }

  /**
   * Runs one long job (bytes in, bytes out) on its own job worker, so
   * cancelling can simply terminate it (rule 5). Nothing is shared with the
   * view workers, so a job that crashes or runs out of memory harms no document.
   */
  async runJob<T>(
    fn: (api: Comlink.Remote<JobWorkerApi>) => Promise<EngineResult<T>>,
    signal?: AbortSignal
  ): Promise<EngineResult<T>> {
    if (signal?.aborted) return { ok: false, error: CANCELLED }
    const worker = new JobWorker({ name: 'papertidy-job' })
    const api = Comlink.wrap<JobWorkerApi>(worker)
    let onAbort = (): void => undefined
    const stopped = new Promise<EngineResult<T>>((resolve) => {
      onAbort = () => {
        resolve({ ok: false, error: CANCELLED })
      }
      signal?.addEventListener('abort', onAbort)
      worker.addEventListener('error', () => {
        resolve({ ok: false, error: CRASHED })
      })
    })
    const run = async (): Promise<EngineResult<T>> => {
      await api.init(await compileWasm())
      return fn(api)
    }
    try {
      return await Promise.race([run(), stopped])
    } catch (err) {
      console.error('[engine] job failed:', err)
      return { ok: false, error: CRASHED }
    } finally {
      signal?.removeEventListener('abort', onAbort)
      api[Comlink.releaseProxy]()
      worker.terminate()
    }
  }

  close(docId: string): void {
    const slot = this.slotOf.get(docId)
    if (!slot) return
    if (!slot.dead) void slot.api.close(docId).catch(() => undefined)
    this.release(docId)
  }

  /** Test hook (S8): exhausts the WASM heap of the worker holding `docId`. */
  exhaustMemory(docId: string): Promise<EngineResult<never>> {
    return this.withSlot(docId, (slot) => slot.api.exhaustMemory())
  }

  stats(): { workers: number; docsPerWorker: number[] } {
    return { workers: this.slots.size, docsPerWorker: [...this.slots].map((s) => s.docs.size) }
  }

  dispose(): void {
    for (const slot of this.slots) slot.kill('disposed')
  }

  private release(docId: string): void {
    const slot = this.slotOf.get(docId)
    this.slotOf.delete(docId)
    if (!slot) return
    slot.docs.delete(docId)
    if (slot.docs.size === 0 && !slot.dead) {
      // Free the worker's whole heap when its last document closes.
      slot.kill('idle')
    }
  }

  private pickSlot(): Slot {
    const live = [...this.slots].filter((s) => !s.dead)
    if (live.length < this.maxWorkers) return this.spawn()
    return live.reduce((a, b) => (b.docs.size < a.docs.size ? b : a))
  }

  private spawn(): Slot {
    const id = this.nextSlotId++
    const worker = new ViewWorker({ name: `papertidy-view-${id}` })
    const api = Comlink.wrap<ViewWorkerApi>(worker)
    let rejectDied: (err: Error) => void = () => undefined
    const died = new Promise<never>((_, reject) => {
      rejectDied = reject
    })
    died.catch(() => undefined)

    const slot: Slot = {
      id,
      worker,
      api,
      docs: new Set(),
      dead: false,
      died,
      ready: compileWasm().then((mod) => api.init(mod)),
      kill: (reason) => {
        if (slot.dead) return
        slot.dead = true
        worker.terminate()
        api[Comlink.releaseProxy]()
        this.slots.delete(slot)
        rejectDied(new Error(reason))
        if (reason !== 'idle' && reason !== 'disposed') {
          for (const docId of [...slot.docs]) {
            this.slotOf.delete(docId)
            for (const l of this.crashListeners) l(docId, CRASHED)
          }
        }
        slot.docs.clear()
      }
    }
    worker.addEventListener('error', (e) => {
      console.error(`[engine] view worker ${id} crashed:`, e.message)
      slot.kill('error')
    })
    worker.addEventListener('messageerror', () => {
      slot.kill('messageerror')
    })
    this.slots.add(slot)
    return slot
  }

  private withSlot<T>(docId: string, fn: (slot: Slot) => Promise<EngineResult<T>>): Promise<EngineResult<T>> {
    const slot = this.slotOf.get(docId)
    if (!slot || slot.dead) {
      return Promise.resolve({
        ok: false,
        error: slot ? CRASHED : { code: 'NO_SUCH_DOCUMENT', message: 'The document is no longer open.' }
      })
    }
    return this.call(slot, () => fn(slot))
  }

  private async call<T>(slot: Slot, fn: () => Promise<EngineResult<T>>): Promise<EngineResult<T>> {
    try {
      await Promise.race([slot.ready, slot.died])
      const result = await Promise.race([fn(), slot.died])
      // After an out-of-memory failure or a memory fault the heap can't be
      // trusted: recycle the worker. Only documents on this worker are affected.
      const code = result.ok ? null : result.error.code
      if (code === 'OUT_OF_MEMORY' || code === 'WORKER_CRASHED') {
        queueMicrotask(() => {
          slot.kill(code === 'OUT_OF_MEMORY' ? 'out-of-memory' : 'memory fault')
        })
      }
      return result
    } catch (err) {
      if (!slot.dead) slot.kill('call failed')
      console.error('[engine] call failed:', err)
      return { ok: false, error: CRASHED }
    }
  }
}
