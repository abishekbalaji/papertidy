import { toast } from 'sonner'
import type {
  EditCommand,
  EditResult,
  EditState,
  EngineError,
  EngineResult,
  PageChange
} from '@shared/engine-types'

const ALL_PAGES: PageChange = { pages: 'all', text: true }
import { SIGNATURE_BREAKING } from '@shared/signing/digital-signatures'
import type { EngineHost } from '../engine-host/engine-host'
import { forgetLinks } from '../viewer/links'
import type { RenderService } from '../viewer/render-service'
import { search } from '../viewer/search/search'
import { forgetNoText } from '../viewer/selection/NoTextHint'
import { forgetPageText, selection, useSelection } from '../viewer/selection/selection'
import { pageVersion, views } from '../viewer/view-store'
import { annotSelection, forgetAnnotations } from '../viewer/annotations/annotation-store'
import { newIndexOf } from '@shared/pages/page-order'
import { organizer } from '../viewer/core/organizer-store'
import { viewerLocation } from '../viewer/viewer-debug'
import type { DocumentController } from './documents'
import { edits } from './edits'
import { withProgress } from './progress'

/** A long job that turns the document's bytes into new bytes (OCR, redaction apply, …). */
/** A destructive job: the document's bytes in, new bytes out. `report` updates the progress notice. */
export type DestructiveJob = (
  bytes: ArrayBuffer,
  signal: AbortSignal,
  report: (text: string) => void
) => Promise<EngineResult<ArrayBuffer>>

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
/** A change the user declined (a signed document, M9): nothing happened, nothing to report. */
const NOT_NOW = {
  ok: false,
  error: { code: 'CANCELLED', message: 'Not changed: the document is signed.' }
} as const

/** How the signed-document warning names an edit. */
const BREAKING_ACTION: Partial<Record<EditCommand['kind'], string>> = {
  rotatePage: 'Rotating pages',
  rotatePages: 'Rotating pages',
  movePages: 'Moving pages',
  deletePages: 'Deleting pages',
  duplicatePages: 'Duplicating pages',
  insertBlankPages: 'Inserting pages',
  insertPagesFrom: 'Inserting pages',
  cropPages: 'Cropping pages',
  resizePages: 'Resizing pages',
  setPageLabels: 'Changing page labels',
  addBookmark: 'Adding bookmarks',
  renameBookmark: 'Renaming bookmarks',
  moveBookmark: 'Moving bookmarks',
  deleteBookmarks: 'Deleting bookmarks',
  setBookmarks: 'Adding bookmarks',
  addAttachment: 'Adding attachments',
  removeAttachment: 'Removing attachments',
  addTextBox: 'Adding text',
  editTextBox: 'Editing text',
  replaceTextLine: 'Editing the page’s text',
  moveContent: 'Moving page content',
  resizeContent: 'Resizing page content',
  addImage: 'Adding a picture',
  replaceImage: 'Replacing a picture',
  deleteContent: 'Deleting page content'
}

export class CommandBus {
  private readonly queues = new Map<string, Promise<unknown>>()
  private readonly boundaries = new Map<string, Boundary>()

  constructor(
    private readonly host: EngineHost,
    private readonly render: RenderService,
    private readonly docs: DocumentController
  ) {}

  /** Documents whose signatures the user agreed to invalidate (this opening). */
  private readonly breakingAllowed = new Set<string>()

  /**
   * A signed document (M9): asks before a change that invalidates its
   * signatures, once per opening. True to go ahead.
   */
  private async allowBreaking(docId: string, action: string, rewrite: boolean): Promise<boolean> {
    const tab = this.docs.tab(docId)
    const count = tab?.status.kind === 'ready' ? tab.status.info.signatures : 0
    if (!tab || count === 0 || this.breakingAllowed.has(docId)) return true
    const yes = await window.papertidy.dialog.confirmBreakSignatures(tab.handle.name, action, count, rewrite)
    if (yes) this.breakingAllowed.add(docId)
    return yes
  }

  run(docId: string, cmd: EditCommand): Promise<EngineResult<EditState>> {
    return this.runEdit(docId, cmd).then((r) => (r.ok ? { ok: true, value: r.value.state } : r))
  }

  /** Like run, and also says which annotations the command created (to select them). */
  runEdit(
    docId: string,
    cmd: EditCommand
  ): Promise<EngineResult<{ readonly state: EditState; readonly created: readonly number[] }>> {
    const breaking = SIGNATURE_BREAKING.get(cmd.kind)
    if (breaking !== undefined)
      return this.allowBreaking(
        docId,
        BREAKING_ACTION[cmd.kind] ?? 'This change',
        breaking === 'rewrite'
      ).then((yes) => (yes ? this.applyEdit(docId, cmd) : NOT_NOW))
    return this.applyEdit(docId, cmd)
  }

  private applyEdit(
    docId: string,
    cmd: EditCommand
  ): Promise<EngineResult<{ readonly state: EditState; readonly created: readonly number[] }>> {
    return this.after(docId, async () => {
      const r = await this.host.apply(docId, cmd)
      // A new change after undoing the operation: it can't be redone any more.
      if (r.ok && this.boundaries.get(docId)?.state === 'undone') this.dropBoundary(docId)
      const shown = await this.finishEdit(docId, r)
      if (!shown.ok) return shown
      return { ok: true, value: { state: shown.value, created: r.ok ? (r.value.created ?? []) : [] } }
    })
  }

  /**
   * Shows or hides a layer (M16): pages refresh like after an edit, but it's
   * view state, so there's no undo step and the document stays as saved.
   */
  setLayerVisible(docId: string, index: number, visible: boolean): Promise<EngineResult<EditState>> {
    return this.after(docId, async () =>
      this.finishEdit(docId, await this.host.setLayerVisible(docId, index, visible))
    )
  }

  undo(docId: string): Promise<EngineResult<EditState>> {
    return this.after(docId, async () => {
      const raw = await this.host.editState(docId)
      if (!raw.ok || raw.value.canUndo) return this.finishEdit(docId, await this.host.undo(docId))
      const b = this.boundaries.get(docId)
      if (b?.state === 'applied') return this.restore(docId, b, 'before')
      return raw
    })
  }

  redo(docId: string): Promise<EngineResult<EditState>> {
    return this.after(docId, async () => {
      const raw = await this.host.editState(docId)
      if (!raw.ok || raw.value.canRedo) return this.finishEdit(docId, await this.host.redo(docId))
      const b = this.boundaries.get(docId)
      if (b?.state === 'undone') return this.restore(docId, b, 'after')
      return raw
    })
  }

  /**
   * Runs a destructive operation: snapshot, job (with progress; Cancel stops
   * it and changes nothing), reload of the result. The document is unsaved after.
   */
  async runDestructive(docId: string, label: string, job: DestructiveJob): Promise<EngineResult<EditState>> {
    if (!(await this.allowBreaking(docId, label, true))) return NOT_NOW
    return this.after(docId, () =>
      withProgress(`${label}…`, async (signal, report) => {
        const current = await this.host.save(docId, 'full')
        if (!current.ok) return this.report(current)
        const bytes = current.value.bytes.buffer as ArrayBuffer
        const beforeOnDisk = !edits.isDirty(docId)
        const before = await window.papertidy.snapshots.create(bytes)
        let after: string | null = null
        let kept = false
        try {
          const out = await job(bytes, signal, report)
          if (!out.ok) {
            if (out.error.code === 'NO_CHANGE') {
              toast.message(out.error.message)
              return out
            }
            if (out.error.code !== 'CANCELLED') return this.report(out)
            toast.message(`${label} cancelled. Nothing was changed.`)
            return out
          }
          after = await window.papertidy.snapshots.create(out.value)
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
            void window.papertidy.snapshots.delete(before)
            if (after) void window.papertidy.snapshots.delete(after)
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
        bytes = await window.papertidy.files.read(tab.handle.id)
      } catch (err) {
        return this.report({
          ok: false,
          error: {
            code: 'UNKNOWN',
            message: 'PaperTidy couldn’t read the file.',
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

  /**
   * Call inside `after`: the document was just written as `bytes` (a signed
   * file, M9). Reopens it from them as a new version, clean; the journal and
   * any undo boundary start over, since an edit can't reach back past a
   * signature.
   */
  async reopenSaved(docId: string, bytes: ArrayBuffer, dirty = false): Promise<EngineResult<EditState>> {
    this.dropBoundary(docId)
    this.breakingAllowed.delete(docId)
    const r = await this.reload(docId, bytes)
    if (!r.ok) return this.report(r)
    return this.finish(docId, dirty ? await this.host.markDirty(docId) : await this.host.editState(docId))
  }

  /** The latest destructive operation on the document and whether it is in effect (M10: redacted documents). */
  latestDestructive(docId: string): { readonly label: string; readonly applied: boolean } | null {
    const b = this.boundaries.get(docId)
    return b ? { label: b.label, applied: b.state === 'applied' } : null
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

  /**
   * Takes a state the engine reported (command, open, save, reload) and
   * shows it. `change` says which pages to refresh; by default all of them.
   */
  async adopt(docId: string, raw: EditState, change: PageChange = ALL_PAGES): Promise<void> {
    const state = this.effective(docId, raw)
    const before = edits.get(docId)
    if (state.version !== (views.get(docId)?.version ?? before.version))
      await this.refresh(docId, state.version, change)
    edits.set(docId, state)
  }

  /** The document was just saved: the file no longer holds the content from before the operation. */
  noteSaved(docId: string): void {
    const b = this.boundaries.get(docId)
    if (b) b.beforeOnDisk = b.state === 'undone'
  }

  forget(docId: string): void {
    this.breakingAllowed.delete(docId)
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
      bytes = await window.papertidy.snapshots.read(b[which])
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
    void window.papertidy.snapshots.delete(b.before)
    void window.papertidy.snapshots.delete(b.after)
  }

  /** Shows the engine's new state; returns it as the user sees it (with the boundary). */
  private async finish(
    docId: string,
    r: EngineResult<EditState>,
    change: PageChange = ALL_PAGES
  ): Promise<EngineResult<EditState>> {
    if (!r.ok) return this.report(r)
    await this.adopt(docId, r.value, change)
    return { ok: true, value: this.effective(docId, r.value) }
  }

  /** An edit, undo or redo: only the pages it changed are refreshed. */
  private finishEdit(docId: string, r: EngineResult<EditResult>): Promise<EngineResult<EditState>> {
    return r.ok
      ? this.finish(docId, { ok: true, value: r.value.state }, r.value.change)
      : this.finish(docId, r)
  }

  private report(r: { readonly ok: false; readonly error: EngineError }): EngineResult<never> {
    toast.error('Couldn’t change the document', { description: r.error.message })
    return r
  }

  /**
   * Moves the viewer to a new document version. Only the changed pages
   * re-render (their previous bitmap stays up meanwhile); text, links and
   * search reload only when the change could move text.
   */
  private async refresh(docId: string, version: number, change: PageChange): Promise<void> {
    const view = views.get(docId)
    if (!view) return
    let sizes = view.sizes
    if (change.pages === 'all' || change.order) {
      const all = await this.host.pageSizes(docId)
      if (!all.ok) return
      sizes = all.value
    } else if (change.pages.length > 0) {
      const next = [...sizes]
      for (const p of change.pages) {
        const s = await this.host.pageSize(docId, p)
        if (s.ok) next[p] = s.value
      }
      sizes = next
    }
    if (!views.get(docId)) return
    const resized = sizes.length !== view.sizes.length || sizes.some((s, i) => s !== view.sizes[i])
    const located = resized || change.order ? viewerLocation(docId) : null
    const where =
      located && change.order ? { ...located, page: pageAfter(change.order, located.page) } : located
    if (change.order) {
      // Pages moved: what's known per page number is wrong now (renders move instead).
      this.render.pagesMoved(docId, change.order, version, (p) => pageVersion(view, p))
      forgetAnnotations(docId)
      annotSelection.forgetDoc(docId)
      organizer.pagesMoved(docId, change.order)
    }
    if (change.text) {
      const pages = change.pages === 'all' || change.order ? undefined : change.pages
      forgetLinks(docId, pages)
      forgetPageText(docId, pages)
      forgetNoText(docId, pages)
      if (useSelection.getState().docId === docId) selection.clear()
    }
    // Sizes and versions change together, so no render is planned with a mix.
    views.setVersion(docId, version, sizes, change)
    // Keep the reader where they were (pages above may have changed size).
    if (where) views.jumpTo(docId, where.page, null, null, where.fraction)
    if (change.text) void search.refresh(this.render, docId)
  }
}

/** Where the reader's page is after a page operation: the same page, or the one after it if it went. */
function pageAfter(order: readonly number[], page: number): number {
  const moved = newIndexOf(order, page)
  if (moved >= 0) return moved
  const next = order.findIndex((old) => old > page)
  return next >= 0 ? next : Math.max(0, order.length - 1)
}
