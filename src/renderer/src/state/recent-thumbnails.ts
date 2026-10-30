import type { EngineHost } from '../engine-host/engine-host'
import { useViews, views } from '../viewer/view-store'
import { useDocuments, type Tab } from './documents'

/** The welcome screen's thumbnails: about this big on the longer side, in pixels. */
const THUMB_PX = 240

/**
 * Page 1 of each file opened, kept by main as the file's thumbnail on the
 * welcome screen (M19, D-042). Once per file per run; a file Folio has no
 * path for yet (untitled) has none.
 */
export function startRecentThumbnails(host: EngineHost): () => void {
  const done = new Set<string>()
  const make = async (tab: Tab): Promise<void> => {
    const size = views.get(tab.id)?.sizes[0]
    if (!size) return
    const scale = THUMB_PX / Math.max(size.width, size.height, 1)
    const r = await host.renderPage(tab.id, 0, scale, 0)
    if (!r.ok) return
    const bitmap = r.value.bitmap
    try {
      const canvas = new OffscreenCanvas(bitmap.width, bitmap.height)
      const ctx = canvas.getContext('2d')
      if (!ctx) return
      ctx.fillStyle = '#fff'
      ctx.fillRect(0, 0, bitmap.width, bitmap.height)
      ctx.drawImage(bitmap, 0, 0)
      const png = await (await canvas.convertToBlob({ type: 'image/png' })).arrayBuffer()
      await window.folio.recent.setThumbnail(tab.handle.id, png)
    } finally {
      bitmap.close()
    }
  }
  const check = (tabs: readonly Tab[]): void => {
    for (const t of tabs) {
      if (t.status.kind !== 'ready' || t.untitled || done.has(t.handle.path)) continue
      if (!views.get(t.id)) continue
      done.add(t.handle.path)
      void make(t).catch(() => undefined)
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
