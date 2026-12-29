import { useEffect } from 'react'
import { create } from 'zustand'
import { plainNumbers, type LabelRange } from '@shared/pages/page-labels'
import type { EngineHost } from '../engine-host/engine-host'

/**
 * Page labels per document (M5), loaded for the document's current
 * structure (page operations and label edits bump it, view-store).
 */
interface Loaded {
  readonly structure: number
  readonly labels: readonly string[]
  readonly ranges: readonly LabelRange[]
  /** False when the labels are just page numbers (nothing extra to show). */
  readonly custom: boolean
}

export const useLabels = create<{ readonly byDoc: Readonly<Record<string, Loaded>> }>(() => ({ byDoc: {} }))

/** Keeps a document's labels loaded; returns them once known. */
export function usePageLabels(docId: string, host: EngineHost, structure: number): Loaded | null {
  const loaded = useLabels((s) => s.byDoc[docId])
  const stale = loaded?.structure !== structure
  useEffect(() => {
    if (!stale) return
    let live = true
    void host.pageLabels(docId).then((r) => {
      if (!live || !r.ok) return
      const entry: Loaded = {
        structure,
        labels: r.value.labels,
        ranges: r.value.ranges,
        custom: !plainNumbers(r.value.labels)
      }
      useLabels.setState((s) => ({ byDoc: { ...s.byDoc, [docId]: entry } }))
    })
    return () => {
      live = false
    }
  }, [docId, host, structure, stale])
  return loaded ?? null
}

/** The labels if they say more than the page numbers, else null. */
export function customLabels(docId: string): readonly string[] | null {
  const l = useLabels.getState().byDoc[docId]
  return l?.custom ? l.labels : null
}

export function forgetLabels(docId: string): void {
  useLabels.setState((s) => ({
    byDoc: Object.fromEntries(Object.entries(s.byDoc).filter(([k]) => k !== docId))
  }))
}
