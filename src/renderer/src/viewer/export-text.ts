import { toast } from 'sonner'
import { formatText } from './core/export-format'
import type { RenderService } from './render-service'

const CHUNK = 25

/**
 * File > Export Text: asks where to save, extracts every page in chunks with
 * a cancellable progress toast, then writes the file atomically.
 */
export async function exportText(
  render: RenderService,
  docId: string,
  fileName: string,
  title: string | null,
  pageCount: number,
  kind: 'txt' | 'md'
): Promise<void> {
  const base = fileName.replace(/\.pdf$/i, '')
  const target = await window.papertidy.files.chooseTextPath(`${base}.${kind}`, kind)
  if (!target) return

  // An object, so TS doesn't narrow the flag the toast's Cancel button sets.
  const state = { cancelled: false }
  const id = toast.loading(`Exporting text… 0%`, {
    action: {
      label: 'Cancel',
      onClick: () => {
        state.cancelled = true
      }
    },
    duration: Infinity
  })
  const pages: string[] = []
  try {
    for (let from = 0; from < pageCount; from += CHUNK) {
      if (state.cancelled) {
        toast.dismiss(id)
        toast('Export cancelled.')
        return
      }
      const r = await render.host.plainText(docId, from, Math.min(pageCount, from + CHUNK))
      if (!r.ok) {
        toast.error('Couldn’t extract the text.', { id, description: r.error.message, duration: 6000 })
        return
      }
      pages.push(...r.value)
      toast.loading(`Exporting text… ${Math.round((pages.length / pageCount) * 100)}%`, { id })
    }
    if (state.cancelled) {
      toast.dismiss(id)
      toast('Export cancelled.')
      return
    }
    const res = await window.papertidy.files.writeTextTo(target.id, formatText(pages, kind, title ?? base))
    if (res.ok) toast.success(`Exported text to ${target.name}`, { id, duration: 4000, action: undefined })
    else toast.error('Couldn’t save the text.', { id, description: res.message, duration: 6000 })
  } catch (err) {
    toast.error('Couldn’t export the text.', { id, description: String(err), duration: 6000 })
  }
}
