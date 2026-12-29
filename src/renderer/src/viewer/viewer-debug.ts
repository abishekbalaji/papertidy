import type { ViewLocation } from './core/history'
import type { PageBox, Viewport } from './core/layout'

/** Snapshot of a viewer's state for E2E tests (via window.__papertidyTest.viewer). */
export interface ViewerDebug {
  readonly page: number
  readonly version: number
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

type CharLocator = (
  page: number,
  line: number,
  char: number,
  edge: 'start' | 'center' | 'end'
) => {
  x: number
  y: number
} | null
const charLocators = new Map<string, CharLocator>()

/** Test support: client coordinates of a character (its left edge, centre or right edge, mid-height). */
export function registerCharLocator(docId: string, f: CharLocator): () => void {
  charLocators.set(docId, f)
  return () => {
    if (charLocators.get(docId) === f) charLocators.delete(docId)
  }
}

export function charPoint(
  docId: string,
  page: number,
  line: number,
  char: number,
  edge: 'start' | 'center' | 'end'
): { x: number; y: number } | null {
  return charLocators.get(docId)?.(page, line, char, edge) ?? null
}

type Revealer = (page: number, quad: readonly number[]) => void
const revealers = new Map<string, Revealer>()

/** The mounted viewer scrolls a page-space quad into view when asked (search results). */
export function registerRevealer(docId: string, f: Revealer): () => void {
  revealers.set(docId, f)
  return () => {
    if (revealers.get(docId) === f) revealers.delete(docId)
  }
}

/** Returns false when no viewer for the document is mounted. */
export function revealHit(docId: string, page: number, quad: readonly number[]): boolean {
  const f = revealers.get(docId)
  if (!f) return false
  f(page, quad)
  return true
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
