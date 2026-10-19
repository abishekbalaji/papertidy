import { toast } from 'sonner'
import type { EditCommand, EditState, EngineError, EngineResult } from '@shared/engine-types'
import type { EngineHost } from '../engine-host/engine-host'
import { forgetLinks } from '../viewer/links'
import type { RenderService } from '../viewer/render-service'
import { search } from '../viewer/search/search'
import { forgetNoText } from '../viewer/selection/NoTextHint'
import { forgetPageText, selection, useSelection } from '../viewer/selection/selection'
import { views } from '../viewer/view-store'
import { viewerLocation } from '../viewer/viewer-debug'
import type { DocumentController } from './documents'
import { edits } from './edits'
import { withProgress } from './progress'

/** A long job that turns the document's bytes into new bytes (OCR, redaction apply, …). */
export type DestructiveJob = (bytes: ArrayBuffer, signal: AbortSignal) => Promise<EngineResult<ArrayBuffer>>

/**
 * The last destructive operation of a document. The engine reloaded its
 * output, so the journal starts over there: undoing past that point
 * restores the snapshot taken before (the project guide: Undo/redo).
 */
interface Boundary {
  readonly label: string
  /** Snapshot ids (main's SnapshotStore). */
  readonly before: string
  readonly after: string
  /** The file on disk holds the "before" content, so restoring it is clean. */
  beforeOnDisk: boolean
  state: 'applied' | 'undone'
}

const snapshotLost = (detail: string) =>
  ({
    ok: false,
    error: { code: 'UNKNOWN', message: 'The saved copy needed to undo this is no longer available.', detail }
  }) as const

/**
 * Every change to a document goes through here (D-005): the engine applies
 * it as a journal operation, then the renderer moves to the new version.
 * Calls are queued per document, so fast repeated Ctrl+Z can't interleave.
 *
 * Destructive operations replace the document: a snapshot of the bytes
 * before, the job, a reload of its output. Undo then restores the snapshot
 * (D-023). Only the latest one is undoable, and the history before it is gone.
 */
export class CommandBus {
  private readonly queues = new Map<string, Promise<unknown>>()
  private readonly boundaries = new Map<string, Boundary>()

  constructor(
    private readonly host: EngineHost,
    private readonly render: RenderService,
    private readonly docs: DocumentController
  ) {}

  run(docId: string, cmd: EditCommand): Promise<EngineResult<EditState>> {
    return this.after(docId, async () => {
      const r = await this.host.apply(docId, cmd)
      // A new change after undoing the operation: it can't be redone any more.
      if (r.ok && this.boundaries.get(docId)?.state === 'undone') this.dropBoundary(docId)
      return this.finish(docId, r)
    })
  }

  undo(docId: string): Promise<EngineResult<EditState>> {
    return this.after(docId, async () => {
      const raw = await this.host.editState(docId)
      if (!raw.ok || raw.value.canUndo) return this.finish(docId, await this.host.undo(docId))
      const b = this.boundaries.get(docId)
      if (b?.state === 'applied') return this.restore(docId, b, 'before')
      return raw
    })
  }

  redo(docId: string): Promise<EngineResult<EditState>> {
    return this.after(docId, async () => {
      const raw = await this.host.editState(docId)
      if (!raw.ok || raw.value.canRedo) return this.finish(docId, await this.host.redo(docId))
      const b = this.boundaries.get(docId)
      if (b?.state === 'undone') return this.restore(docId, b, 'after')
      return raw
    })
  }

  /**
   * Runs a destructive operation: snapshot, job (with progress; Cancel stops
   * it and changes nothing), reload of the result. The document is unsaved after.
   */
  runDestructive(docId: string, label: string, job: DestructiveJob): Promise<EngineResult<EditState>> {
    return this.after(docId, () =>
      withProgress(`${label}…`, async (signal) => {
        const current = await this.host.save(docId, 'full')
        if (!current.ok) return this.report(current)
        const bytes = current.value.bytes.buffer as ArrayBuffer
        const beforeOnDisk = !edits.isDirty(docId)
        const before = await window.folio.snapshots.create(bytes)
        let after: string | null = null
        let kept = false
        try {
          const out = await job(bytes, signal)
          if (!out.ok) {
            if (out.error.code !== 'CANCELLED') return this.report(out)
            toast.message(`${label} cancelled. Nothing was changed.`)
            return out
          }
          after = await window.folio.snapshots.create(out.value)
          const reloaded = await this.reload(docId, out.value)
          if (!reloaded.ok) {
            // The job's output couldn't be opened: put back what was there.
            await this.reload(docId, bytes)
            return this.report(reloaded)
          }
          this.dropBoundary(docId)
          this.boundaries.set(docId, { label, before, after, beforeOnDisk, state: 'applied' })
          kept = true
          return await this.finish(docId, await this.host.markDirty(docId))
        } finally {
          if (!kept) {
            void window.folio.snapshots.delete(before)
            if (after) void window.folio.snapshots.delete(after)
          }
        }
      })
    )
  }

  /**
   * Replaces the document with the file on disk (another program changed
   * it). Unsaved changes and undo history are gone; the document is clean.
   */
  reloadFromDisk(docId: string): Promise<EngineResult<EditState>> {
    return this.after(docId, async () => {
      const tab = this.docs.tab(docId)
      if (!tab)
        return { ok: false, error: { code: 'NO_SUCH_DOCUMENT', message: 'The document is no longer open.' } }
      let bytes: ArrayBuffer
      try {
        bytes = await window.folio.files.read(tab.handle.id)
      } catch (err) {
        return this.report({
          ok: false,
          error: {
            code: 'UNKNOWN',
            message: 'Folio couldn’t read the file.',
            detail: err instanceof Error ? err.message : String(err)
          }
        })
      }
      this.dropBoundary(docId)
      const r = await this.reload(docId, bytes)
      if (!r.ok) return this.report(r)
      this.docs.setBytes(docId, bytes)
      return this.finish(docId, await this.host.editState(docId))
    })
  }

  /** Waits for queued commands, then runs `fn` (save needs a settled document). */
  after<T>(docId: string, fn: () => Promise<T>): Promise<T> {
    const prev = this.queues.get(docId) ?? Promise.resolve()
    const next = prev.then(fn)
    this.queues.set(
      docId,
      next.catch(() => undefined)
    )
    return next
  }

  /** Takes a state the engine reported (command, open, save, reload) and shows it. */
  async adopt(docId: string, raw: EditState): Promise<void> {
    const state = this.effective(docId, raw)
    const before = edits.get(docId)
    if (state.version !== (views.get(docId)?.version ?? before.version))
      await this.refresh(docId, state.version)
    edits.set(docId, state)
  }

  /** The document was just saved: the file no longer holds the content from before the operation. */
  noteSaved(docId: string): void {
    const b = this.boundaries.get(docId)
    if (b) b.beforeOnDisk = b.state === 'undone'
  }

  forget(docId: string): void {
    this.queues.delete(docId)
    this.dropBoundary(docId)
    edits.remove(docId)
  }

  /** The engine's undo/redo, extended past the journal's start by the boundary. */
  private effective(docId: string, raw: EditState): EditState {
    const b = this.boundaries.get(docId)
    if (b?.state === 'applied' && !raw.canUndo) return { ...raw, canUndo: true, undoLabel: b.label }
    if (b?.state === 'undone' && !raw.canRedo) return { ...raw, canRedo: true, redoLabel: b.label }
    return raw
  }

  private async restore(
    docId: string,
    b: Boundary,
    which: 'before' | 'after'
  ): Promise<EngineResult<EditState>> {
    let bytes: ArrayBuffer
    try {
      bytes = await window.folio.snapshots.read(b[which])
    } catch (err) {
      return this.report(snapshotLost(err instanceof Error ? err.message : String(err)))
    }
    const r = await this.reload(docId, bytes)
    if (!r.ok) return this.report(r)
    b.state = which === 'before' ? 'undone' : 'applied'
    const st =
      which === 'before' && b.beforeOnDisk
        ? await this.host.markSaved(docId, 0)
        : await this.host.markDirty(docId)
    return this.finish(docId, st)
  }

  /** Reopens the document from new bytes as a new version (the journal starts over). */
  private async reload(docId: string, bytes: ArrayBuffer): Promise<EngineResult<unknown>> {
    const version = (views.get(docId)?.version ?? edits.get(docId).version) + 1
    return this.docs.reload(docId, bytes, version)
  }

  private dropBoundary(docId: string): void {
    const b = this.boundaries.get(docId)
    if (!b) return
    this.boundaries.delete(docId)
    void window.folio.snapshots.delete(b.before)
    void window.folio.snapshots.delete(b.after)
  }

  /** Shows the engine's new state; returns it as the user sees it (with the boundary). */
  private async finish(docId: string, r: EngineResult<EditState>): Promise<EngineResult<EditState>> {
    if (!r.ok) return this.report(r)
    await this.adopt(docId, r.value)
    return { ok: true, value: this.effective(docId, r.value) }
  }

  private report(r: { readonly ok: false; readonly error: EngineError }): EngineResult<never> {
    toast.error('Couldn’t change the document', { description: r.error.message })
    return r
  }

  /** Moves the viewer to a new document version: new sizes, renders, text, links and search. */
  private async refresh(docId: string, version: number): Promise<void> {
    const sizes = await this.host.pageSizes(docId)
    if (!sizes.ok || !views.get(docId)) return
    const where = viewerLocation(docId)
    forgetLinks(docId)
    forgetPageText(docId)
    forgetNoText(docId)
    if (useSelection.getState().docId === docId) selection.clear()
    // Sizes and version change together, so no render is planned with a mix.
    views.setVersion(docId, version, sizes.value)
    this.render.dropOtherVersions(docId, version)
    // Keep the reader where they were (pages above may have changed size).
    if (where) views.jumpTo(docId, where.page, null, null, where.fraction)
    void search.refresh(this.render, docId)
  }
}
