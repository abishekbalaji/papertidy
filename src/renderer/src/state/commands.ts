import { toast } from 'sonner'
import type { EditCommand, EditState, EngineResult } from '@shared/engine-types'
import type { EngineHost } from '../engine-host/engine-host'
import { forgetLinks } from '../viewer/links'
import type { RenderService } from '../viewer/render-service'
import { search } from '../viewer/search/search'
import { forgetNoText } from '../viewer/selection/NoTextHint'
import { forgetPageText, selection, useSelection } from '../viewer/selection/selection'
import { views } from '../viewer/view-store'
import { viewerLocation } from '../viewer/viewer-debug'
import { edits } from './edits'

/**
 * Every change to a document goes through here (D-005): the engine applies
 * it as a journal operation, then the renderer moves to the new version.
 * Calls are queued per document, so fast repeated Ctrl+Z can't interleave.
 */
export class CommandBus {
  private readonly queues = new Map<string, Promise<unknown>>()

  constructor(
    private readonly host: EngineHost,
    private readonly render: RenderService
  ) {}

  run(docId: string, cmd: EditCommand): Promise<EngineResult<EditState>> {
    return this.enqueue(docId, () => this.host.apply(docId, cmd))
  }

  undo(docId: string): Promise<EngineResult<EditState>> {
    return this.enqueue(docId, () => this.host.undo(docId))
  }

  redo(docId: string): Promise<EngineResult<EditState>> {
    return this.enqueue(docId, () => this.host.redo(docId))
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

  /** Takes a state the engine reported outside a command (open, save, reload). */
  async adopt(docId: string, state: EditState): Promise<void> {
    const before = edits.get(docId)
    if (state.version !== (views.get(docId)?.version ?? before.version))
      await this.refresh(docId, state.version)
    edits.set(docId, state)
  }

  forget(docId: string): void {
    this.queues.delete(docId)
    edits.remove(docId)
  }

  private enqueue(
    docId: string,
    op: () => Promise<EngineResult<EditState>>
  ): Promise<EngineResult<EditState>> {
    return this.after(docId, async () => {
      const r = await op()
      if (r.ok) await this.adopt(docId, r.value)
      else toast.error('Couldn’t change the document', { description: r.error.message })
      return r
    })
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
