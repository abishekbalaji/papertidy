import * as Comlink from 'comlink'
import { toast } from 'sonner'
import { safeBase } from '@shared/convert/convert'
import type { EngineHost } from '../../engine-host/engine-host'
import type { DocumentController } from '../../state/documents'
import { withProgress } from '../../state/progress'

export type DocumentFormat = 'md' | 'html' | 'docx'

const LABEL: Readonly<Record<DocumentFormat, string>> = { md: 'Markdown', html: 'HTML', docx: 'Word' }

/**
 * File > Export > Markdown / HTML / Word (M14): the document reflowed
 * (headings, paragraphs, lists, bold and italic; images in HTML and Word),
 * written where the user chooses. Word is experimental and low fidelity.
 */
export async function exportDocument(
  host: EngineHost,
  docs: DocumentController,
  docId: string,
  format: DocumentFormat
): Promise<boolean> {
  const tab = docs.tab(docId)
  if (tab?.status.kind !== 'ready') return false
  const base = safeBase(tab.handle.name)
  const target = await window.papertidy.files.chooseTextPath(`${base}.${format}`, format)
  if (!target) return false
  const src = await host.save(docId, 'full')
  if (!src.ok) {
    toast.error(`Couldn’t export as ${LABEL[format]}`, { description: src.error.message })
    return false
  }
  const bytes = src.value.bytes.buffer as ArrayBuffer
  const title = tab.status.info.title ?? base
  const r = await withProgress(`Exporting as ${LABEL[format]}…`, (signal, report) => {
    const progress = Comlink.proxy((done: number, total: number): void => {
      report(`Exporting as ${LABEL[format]}: page ${done} of ${total}…`)
    })
    return host.runJob(
      (api) => api.exportDocument(bytes, docs.passwordOf(docId), format, title, progress),
      signal
    )
  })
  if (!r.ok) {
    if (r.error.code === 'CANCELLED') toast.message('Export cancelled. Nothing was saved.')
    else toast.error(`Couldn’t export as ${LABEL[format]}`, { description: r.error.message })
    return false
  }
  const res = await window.papertidy.files.writeBytesTo(target.id, r.value)
  if (!res.ok) {
    toast.error(`Couldn’t save ${target.name}`, { description: res.message })
    return false
  }
  toast.success(`Exported to ${target.name}`, {
    description:
      format === 'docx'
        ? 'Experimental: text, headings, lists, tables, columns and images; not the exact layout.'
        : undefined
  })
  return true
}
