import { ViewHistory, type ViewLocation } from './core/history'
import { nextZoomStep } from './core/layout'
import { views } from './view-store'
import { viewerLocation } from './viewer-debug'

const histories = new Map<string, ViewHistory>()

function historyOf(docId: string): ViewHistory {
  let h = histories.get(docId)
  if (!h) {
    h = new ViewHistory()
    histories.set(docId, h)
  }
  return h
}

function here(docId: string): ViewLocation {
  return viewerLocation(docId) ?? { page: views.get(docId)?.page ?? 0, fraction: 0 }
}

/** Big moves (page box, first/last, links, outline, thumbnails) that Back can undo. */
export const navigation = {
  goTo(docId: string, page: number, x: number | null = null, y: number | null = null): void {
    historyOf(docId).push(here(docId))
    views.jumpTo(docId, page, x, y)
  },
  /** Records where the reader is, before a move that isn't itself a jump (search results). */
  remember(docId: string): void {
    historyOf(docId).push(here(docId))
  },
  back(docId: string): void {
    const to = historyOf(docId).goBack(here(docId))
    if (to) views.jumpTo(docId, to.page, null, null, to.fraction)
  },
  forward(docId: string): void {
    const to = historyOf(docId).goForward(here(docId))
    if (to) views.jumpTo(docId, to.page, null, null, to.fraction)
  },
  canGoBack: (docId: string): boolean => historyOf(docId).canGoBack(),
  canGoForward: (docId: string): boolean => historyOf(docId).canGoForward(),
  forget(docId: string): void {
    histories.delete(docId)
  }
}

/** Zoom commands shared by the toolbar, keyboard shortcuts and the menu. */
export const zoomActions = {
  zoomIn(docId: string): void {
    const v = views.get(docId)
    if (v) views.setZoom(docId, nextZoomStep(v.layout.zoom, 1))
  },
  zoomOut(docId: string): void {
    const v = views.get(docId)
    if (v) views.setZoom(docId, nextZoomStep(v.layout.zoom, -1))
  },
  actualSize(docId: string): void {
    views.setZoom(docId, 1)
  },
  fitWidth(docId: string): void {
    views.setZoomMode(docId, 'fit-width')
  },
  fitPage(docId: string): void {
    views.setZoomMode(docId, 'fit-page')
  }
}
