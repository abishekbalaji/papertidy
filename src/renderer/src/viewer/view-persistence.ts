import type { SavedView } from '@shared/ipc'
import { useDocuments } from '../state/documents'
import { useViews, type TabView } from './view-store'

const SAVE_DELAY_MS = 800

function toSaved(v: TabView): SavedView {
  return {
    page: v.page,
    zoom: v.layout.zoom,
    zoomMode: v.zoomMode,
    mode: v.layout.mode,
    coverPage: v.layout.coverPage,
    savedAt: 0
  }
}

const same = (a: SavedView | undefined, b: SavedView): boolean =>
  a !== undefined &&
  a.page === b.page &&
  Math.abs(a.zoom - b.zoom) < 1e-4 &&
  a.zoomMode === b.zoomMode &&
  a.mode === b.mode &&
  a.coverPage === b.coverPage

/**
 * Remembers each file's page, zoom and layout (M1): saves shortly after the
 * reader stops moving, and immediately when a tab closes.
 */
export function startViewPersistence(): { flush(docId: string): void } {
  const lastSaved = new Map<string, SavedView>()
  const timers = new Map<string, number>()

  const fileIdOf = (docId: string): string | undefined => {
    const tab = useDocuments.getState().tabs.find((t) => t.id === docId)
    return tab && !tab.untitled ? tab.handle.id : undefined
  }

  const save = (docId: string): void => {
    timers.delete(docId)
    const v = useViews.getState().views[docId]
    const fileId = fileIdOf(docId)
    if (!v || !fileId) return
    const saved = toSaved(v)
    if (same(lastSaved.get(docId), saved)) return
    lastSaved.set(docId, saved)
    void window.papertidy.viewState.set(fileId, saved)
  }

  useViews.subscribe((state, prev) => {
    for (const [docId, v] of Object.entries(state.views)) {
      if (prev.views[docId] === v) continue
      const t = timers.get(docId)
      if (t !== undefined) window.clearTimeout(t)
      timers.set(
        docId,
        window.setTimeout(() => {
          save(docId)
        }, SAVE_DELAY_MS)
      )
    }
  })

  return {
    flush(docId: string): void {
      const t = timers.get(docId)
      if (t !== undefined) window.clearTimeout(t)
      save(docId)
      lastSaved.delete(docId)
    }
  }
}
