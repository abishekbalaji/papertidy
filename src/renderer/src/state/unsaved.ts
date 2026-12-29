import type { DocumentController } from './documents'
import { edits } from './edits'
import type { SaveController } from './save'

/**
 * Save / Don't Save / Cancel before unsaved work goes away: closing a tab,
 * closing the window or quitting (M3). Every way of closing goes through here.
 */
export class UnsavedGuard {
  constructor(
    private readonly docs: DocumentController,
    private readonly saves: SaveController
  ) {}

  /** True when the tabs may close: nothing unsaved, saved, or the user chose Don't Save. */
  async confirm(tabIds: readonly string[]): Promise<boolean> {
    const dirty = tabIds
      .map((id) => this.docs.tab(id))
      .filter((t) => t?.status.kind === 'ready' && edits.isDirty(t.id))
    if (dirty.length === 0) return true
    const choice = await window.papertidy.dialog.confirmUnsaved(dirty.map((t) => t?.handle.name ?? ''))
    if (choice === 'cancel') return false
    if (choice === 'discard') return true
    for (const t of dirty) {
      if (!t) continue
      this.docs.activate(t.id)
      // A failed save has already said why; keep everything open.
      if (!(await this.saves.save(t.id))) return false
    }
    return true
  }

  async closeTab(id: string): Promise<void> {
    if (await this.confirm([id])) this.docs.close(id)
  }

  /** main asked: the window is closing (or the app quitting). */
  async closeWindow(): Promise<void> {
    let proceed = false
    try {
      proceed = await this.confirm(this.docs.tabIds())
    } finally {
      await window.papertidy.window.closeResponse(proceed)
    }
  }
}
