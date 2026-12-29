import * as Comlink from 'comlink'
import { toast } from 'sonner'
import type { EngineResult, NUpOptions, SplitPlan } from '@shared/engine-types'
import { formatRanges } from '@shared/pages/page-ranges'
import type { EngineHost } from '../../engine-host/engine-host'
import type { DocumentController } from '../../state/documents'
import { withProgress } from '../../state/progress'

/**
 * Extract and Split (M5): jobs that read the document as it is now (unsaved
 * changes included) and make new files. The document itself doesn't change.
 */

/** The document's name without ".pdf", for naming what comes out of it. */
function baseName(docs: DocumentController, docId: string): string {
  const name = docs.tab(docId)?.handle.name ?? 'Document.pdf'
  return name.replace(/\.pdf$/i, '') || 'Document'
}

const cancelledOrFailed = (what: string, r: { readonly error: { code: string; message: string } }): void => {
  if (r.error.code === 'CANCELLED') toast.message(`${what} cancelled.`)
  else toast.error(`Couldn’t ${what.toLowerCase()}`, { description: r.error.message })
}

/** A new document (a tab without a file) of `pages`, in that order. */
export async function extractPages(
  host: EngineHost,
  docs: DocumentController,
  docId: string,
  pages: readonly number[]
): Promise<void> {
  const r = await withProgress('Extracting pages…', async (signal): Promise<EngineResult<ArrayBuffer>> => {
    const now = await host.currentBytes(docId)
    if (!now.ok) return now
    const bytes = now.value.buffer as ArrayBuffer
    return host.runJob(
      (api) => api.extractPages(Comlink.transfer(bytes, [bytes]), docs.passwordOf(docId), pages),
      signal
    )
  })
  if (!r.ok) {
    cancelledOrFailed('Extract', r)
    return
  }
  const what = pages.length === 1 ? 'page' : 'pages'
  let label = formatRanges(pages)
  if (label.length > 40) label = `${label.slice(0, 40)}…`
  await docs.openNew(`${baseName(docs, docId)} (${what} ${label}).pdf`, r.value)
}

/**
 * Split: asks for a folder, makes the files in a job (with progress and
 * Cancel), then writes them there as "<name>-01.pdf"… (asking before
 * replacing files).
 */
export async function splitDocument(
  host: EngineHost,
  docs: DocumentController,
  docId: string,
  plan: SplitPlan
): Promise<void> {
  const folder = await window.papertidy.files.chooseFolder('Split into Folder')
  if (!folder) return
  const r = await withProgress('Splitting…', async (signal, report) => {
    const now = await host.currentBytes(docId)
    if (!now.ok) return now
    const bytes = now.value.buffer as ArrayBuffer
    const progress = Comlink.proxy((done: number, total: number) => {
      report(`Splitting… ${Math.round((done / Math.max(1, total)) * 100)}%`)
    })
    return host.runJob(
      (api) => api.splitDocument(Comlink.transfer(bytes, [bytes]), docs.passwordOf(docId), plan, progress),
      signal
    )
  })
  if (!r.ok) {
    cancelledOrFailed('Split', r)
    return
  }
  const { parts, oversized } = r.value
  if (parts.length === 0) {
    toast.error('Couldn’t split', {
      description:
        plan.mode === 'bookmarks'
          ? 'This document has no bookmarks to split at.'
          : 'There were no pages to split.'
    })
    return
  }
  const base = baseName(docs, docId)
  const w = await window.papertidy.files.writeParts(
    folder.id,
    parts.map((p) => ({ name: `${base}-${p.label}.pdf`, bytes: p.bytes }))
  )
  if (!w.ok) {
    if (w.cancelled) toast.message('Split cancelled. Nothing was written.')
    else toast.error('Couldn’t write the files', { description: w.message })
    return
  }
  toast.success(`Split into ${w.written} files in ${folder.name}`, {
    ...(oversized.length > 0
      ? {
          description: `${oversized.length === 1 ? 'Page' : 'Pages'} ${formatRanges(oversized)} ${
            oversized.length === 1 ? 'is' : 'are'
          } over the size limit on ${oversized.length === 1 ? 'its' : 'their'} own.`
        }
      : {})
  })
}

/** N-up: a new document (a tab without a file) with 2 or 4 pages on each sheet. */
export async function nUp(
  host: EngineHost,
  docs: DocumentController,
  docId: string,
  options: NUpOptions
): Promise<void> {
  const r = await withProgress('Making sheets\u2026', async (signal): Promise<EngineResult<ArrayBuffer>> => {
    const now = await host.currentBytes(docId)
    if (!now.ok) return now
    const bytes = now.value.buffer as ArrayBuffer
    return host.runJob(
      (api) => api.nUpDocument(Comlink.transfer(bytes, [bytes]), docs.passwordOf(docId), options),
      signal
    )
  })
  if (!r.ok) {
    cancelledOrFailed('N-up', r)
    return
  }
  await docs.openNew(`${baseName(docs, docId)} (${options.perSheet}-up).pdf`, r.value)
}
