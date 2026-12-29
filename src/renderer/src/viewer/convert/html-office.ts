import { create } from 'zustand'
import { toast } from 'sonner'
import type { ConvertResult, HtmlPdfOptions } from '@shared/convert/convert'
import type { DocumentController } from '../../state/documents'
import { withProgress } from '../../state/progress'

/** Which conversion dialog is open: HTML file, web page, or the "LibreOffice is missing" note. */
export const useConvertDialog = create<{ readonly open: 'file' | 'url' | 'noOffice' | null }>(() => ({
  open: null
}))

export const convertDialog = {
  open(which: 'file' | 'url' | 'noOffice'): void {
    useConvertDialog.setState({ open: which })
  },
  close(): void {
    useConvertDialog.setState({ open: null })
  }
}

let jobs = 0

/** Runs a main-process conversion with a progress notice and Cancel; opens the PDF in a new tab. */
async function run(
  label: string,
  start: (jobId: string) => Promise<ConvertResult | null>,
  docs: DocumentController
): Promise<boolean> {
  const jobId = `convert-${Date.now()}-${jobs++}`
  const r = await withProgress(label, (signal) => {
    signal.addEventListener('abort', () => {
      void window.papertidy.convert.cancel(jobId)
    })
    return start(jobId)
  })
  if (r === null) return false
  if (!r.ok) {
    if (r.cancelled) toast.message('Cancelled. No PDF was created.')
    else toast.error('Couldn’t create the PDF', { description: r.message })
    return false
  }
  await docs.openNew(r.name, r.bytes)
  return true
}

/** File > Create PDF > From HTML File… / From Web Page…. */
export function htmlToPdf(
  docs: DocumentController,
  source: { kind: 'file' } | { kind: 'url'; url: string },
  options: HtmlPdfOptions
): Promise<boolean> {
  return run(
    source.kind === 'url' ? 'Loading the page…' : 'Creating the PDF…',
    (jobId) => window.papertidy.convert.htmlToPdf(jobId, source, options),
    docs
  )
}

/** File > Create PDF > From Office File…: LibreOffice when installed, else the note on how to get it. */
export async function officeToPdf(docs: DocumentController): Promise<boolean> {
  if (!(await window.papertidy.convert.officeAvailable())) {
    convertDialog.open('noOffice')
    return false
  }
  return run('Converting with LibreOffice…', (jobId) => window.papertidy.convert.officeToPdf(jobId), docs)
}
