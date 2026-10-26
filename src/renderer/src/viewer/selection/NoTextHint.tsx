import { useEffect, useState } from 'react'
import { create } from 'zustand'
import type { RenderService } from '../render-service'
import { ocrDialogs } from '../../ocr/run-ocr'
import { loadPageText } from './selection'

/**
 * Pages found to have no text layer, per document; each offers text
 * recognition (OCR, M11).
 */
export const useNoTextPages = create<{ pages: ReadonlyMap<string, ReadonlySet<number>> }>(() => ({
  pages: new Map()
}))

function markNoText(docId: string, page: number): void {
  useNoTextPages.setState((s) => {
    const set = new Set(s.pages.get(docId) ?? [])
    if (set.has(page)) return s
    set.add(page)
    return { pages: new Map(s.pages).set(docId, set) }
  })
}

/** Forgets which pages have no text (all of the document, or only `only`). */
export function forgetNoText(docId: string, only?: readonly number[]): void {
  useNoTextPages.setState((s) => {
    const pages = new Map(s.pages)
    const set = pages.get(docId)
    if (!only || !set) pages.delete(docId)
    else pages.set(docId, new Set([...set].filter((p) => !only.includes(p))))
    return { pages }
  })
}

/** A small note at the top of a page that has no selectable text, with a way to recognize it. */
export function NoTextHint({
  render,
  docId,
  page
}: {
  render: RenderService
  docId: string
  page: number
}): React.JSX.Element | null {
  const [empty, setEmpty] = useState(false)
  useEffect(() => {
    let live = true
    void loadPageText(render, docId, page).then((t) => {
      const none = t.lines.every((l) => l.text.trim() === '')
      if (live) setEmpty(none)
      if (none) markNoText(docId, page)
    })
    return () => {
      live = false
    }
  }, [render, docId, page])
  if (!empty) return null
  return (
    <div className="pointer-events-none absolute inset-x-0 top-2 flex justify-center">
      <p
        data-testid="no-text-hint"
        className="flex items-center gap-2 rounded-full bg-neutral-900/75 py-1 pr-1 pl-3 text-xs text-white shadow"
      >
        No text on this page. It may be a scanned image.
        <button
          type="button"
          data-testid="no-text-ocr"
          className="pointer-events-auto rounded-full bg-white/15 px-2 py-0.5 font-medium hover:bg-white/25"
          onClick={() => {
            ocrDialogs.open(docId, 'withoutText')
          }}
        >
          Recognize Text…
        </button>
      </p>
    </div>
  )
}
