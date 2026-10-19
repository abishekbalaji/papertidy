import { nextZoomStep } from './core/layout'
import { views } from './view-store'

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
