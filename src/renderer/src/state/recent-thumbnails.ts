import type { EngineHost } from '../engine-host/engine-host'
import { useViews, views } from '../viewer/view-store'
import { useDocuments, type Tab } from './documents'

/** The welcome screen's thumbnails: about this big on the longer side, in pixels. */
const THUMB_PX = 240

/** How long after a document opens its thumbnail is made. */
const DELAY_MS = 2000

/**
 * Page 1 of each file opened, kept by main as the file's thumbnail on the
 * welcome screen (M19, D-042). Once per file per run. None for a file PaperTidy
 * has no path for yet (untitled), or one that needed a password to open:
 * its page would sit on disk unprotected. Main forgets a thumbnail when
 * PaperTidy saves over its file.
 */
export function startRecentThumbnails(host: EngineHost, isProtected: (docId: string) => boolean): () => void {
  const done = new Set<string>()
  const make = async (tab: Tab): Promise<void> => {
    const size = views.get(tab.id)?.sizes[0]
    if (!size) return
    const scale = THUMB_PX / Math.max(size.width, size.height, 1)
    // The view worker draws and encodes it (doing it here cost the window ~130 ms).
    const r = await host.pagePng(tab.id, 0, scale)
    if (r.ok) await window.papertidy.recent.setThumbnail(tab.handle.id, r.value)
  }
  const check = (tabs: readonly Tab[]): void => {
    for (const t of tabs) {
      if (t.status.kind !== 'ready' || t.untitled || done.has(t.handle.path)) continue
      if (isProtected(t.id)) continue
      if (!views.get(t.id)) continue
      done.add(t.handle.path)
      // After the first pages: the thumbnail shares the document's worker with them.
      setTimeout(() => {
        requestIdleCallback(
          () => {
            void make(t).catch(() => undefined)
          },
          { timeout: 5000 }
        )
      }, DELAY_MS)
    }
  }
  // A tab is ready a moment before its view: look whenever either changes.
  const offDocs = useDocuments.subscribe((s) => {
    check(s.tabs)
  })
  const offViews = useViews.subscribe(() => {
    check(useDocuments.getState().tabs)
  })
  return () => {
    offDocs()
    offViews()
  }
}
