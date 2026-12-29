import { create } from 'zustand'
import { toast } from 'sonner'
import { LOW_RES_DPI, type PrintOptions } from '@shared/pages/print'
import type { EngineResult } from '@shared/engine-types'
import type { DocumentController } from '../../state/documents'
import { withProgress } from '../../state/progress'
import type { RenderService } from '../render-service'
import { layerPrint } from '../structure/LayersPanel'

/** File > Print… (M17): the dialog, for one document. Options are remembered for the session. */
export const usePrintDialog = create<{ readonly docId: string | null; readonly last: PrintOptions | null }>(
  () => ({
    docId: null,
    last: null
  })
)

export const printDialog = {
  open(docId: string): void {
    usePrintDialog.setState({ docId })
  },
  close(): void {
    usePrintDialog.setState({ docId: null })
  },
  remember(o: PrintOptions): void {
    usePrintDialog.setState({ last: o })
  }
}

const CANCELLED = {
  ok: false as const,
  error: { code: 'CANCELLED' as const, message: 'Printing was cancelled.' }
}

/**
 * Prints pages (0-based) of a document (D-040): a job worker makes each page
 * (vector SVG, or a picture for "print as image" and low-resolution-only
 * documents) and hands it to main, which lays the sheets out and prints.
 * Progress and Cancel until the job reaches the printer.
 */
export async function runPrint(
  render: RenderService,
  docs: DocumentController,
  docId: string,
  options: PrintOptions,
  pages: readonly number[],
  system: boolean
): Promise<void> {
  const host = render.host
  const bytes = await host.currentBytes(docId)
  if (!bytes.ok) {
    toast.error('Couldn’t print', { description: bytes.error.message })
    return
  }
  const layers = await host.layers(docId)
  const states = [...layerPrint.states(docId, layers.ok ? layers.value : [])]
  const password = docs.passwordOf(docId)
  // Set inside the job (a holder: TypeScript doesn't see the closure's write).
  const seen = { lowRes: false }
  const r = await withProgress('Preparing pages…', async (signal, report): Promise<EngineResult<null>> => {
    const job = await window.papertidy.print.begin()
    const stop = (): void => {
      void window.papertidy.print.cancel(job)
    }
    signal.addEventListener('abort', stop)
    try {
      const made = await host.runJob(async (api) => {
        const opened = await api.printOpen(bytes.value.slice().buffer, password, states)
        if (!opened.ok) return opened
        seen.lowRes = opened.value.lowRes
        const dpi = seen.lowRes ? LOW_RES_DPI : options.asImage ? options.dpi : null
        for (const [k, page] of pages.entries()) {
          if (signal.aborted) return CANCELLED
          report(`Preparing page ${k + 1} of ${pages.length}…`)
          const out = await api.printPage(page, {
            annotations: options.annotations,
            forms: options.forms,
            grayscale: options.grayscale,
            dpi
          })
          if (!out.ok) return out
          const p = out.value
          await window.papertidy.print.page(
            job,
            k,
            p.kind,
            p.kind === 'svg' ? p.svg : p.png.slice().buffer,
            p.width,
            p.height
          )
        }
        return { ok: true as const, value: null }
      }, signal)
      if (!made.ok) {
        stop()
        return made
      }
      if (signal.aborted) return CANCELLED
      report(system ? 'Opening the print dialog…' : 'Sending to the printer…')
      const sent = await window.papertidy.print.run(job, options, system)
      if (sent.ok) return { ok: true, value: null }
      return sent.cancelled ? CANCELLED : { ok: false, error: { code: 'UNKNOWN', message: sent.message } }
    } finally {
      signal.removeEventListener('abort', stop)
    }
  })
  if (!r.ok) {
    if (r.error.code !== 'CANCELLED') toast.error('Couldn’t print', { description: r.error.message })
    return
  }
  toast.success(
    pages.length === 1 ? 'Sent 1 page to the printer' : `Sent ${pages.length} pages to the printer`,
    {
      ...(seen.lowRes
        ? {
            description:
              'This document allows only low-resolution printing, so pages printed as 150 dpi pictures.'
          }
        : {})
    }
  )
}
