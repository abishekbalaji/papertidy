import type { ViewLocation } from './core/history'
import type { PageBox, Viewport } from './core/layout'

/** Snapshot of a viewer's state for E2E tests (via window.__folioTest.viewer). */
export interface ViewerDebug {
  readonly page: number
  readonly zoom: number
  readonly mode: string
  readonly rotation: number
  readonly scrollTop: number
  readonly scrollLeft: number
  readonly viewport: Viewport
  readonly dpr: number
  readonly contentHeight: number
  readonly visible: readonly number[]
  readonly pageBoxes: readonly PageBox[]
  readonly cache: { entries: number; bytes: number; budget: number }
  /** Cached tiles of this document at the current zoom. */
  readonly tilesCached: number
  /** For each visible page: its device-pixel box and the sharp bitmap's size if cached. */
  readonly sharp: readonly {
    page: number
    boxWidth: number
    boxHeight: number
    bitmap: { width: number; height: number } | null
  }[]
}

const registry = new Map<string, () => ViewerDebug>()
const locations = new Map<string, () => ViewLocation>()

/** The mounted viewer reports where it is, for view history. */
export function registerViewerLocation(docId: string, get: () => ViewLocation): () => void {
  locations.set(docId, get)
  return () => {
    if (locations.get(docId) === get) locations.delete(docId)
  }
}

export function viewerLocation(docId: string): ViewLocation | null {
  return locations.get(docId)?.() ?? null
}

export function registerViewerDebug(docId: string, get: () => ViewerDebug): () => void {
  registry.set(docId, get)
  return () => {
    if (registry.get(docId) === get) registry.delete(docId)
  }
}

export function viewerDebug(docId: string): ViewerDebug | null {
  return registry.get(docId)?.() ?? null
}
