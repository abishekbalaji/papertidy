import { toast } from 'sonner'
import { batesNumber, type PageTextSpec } from '@shared/document/decorations'
import type { FileHandle } from '@shared/ipc'
import type { EngineHost } from '../../engine-host/engine-host'
import type { CommandBus } from '../../state/commands'
import type { DocumentController } from '../../state/documents'
import { withProgress } from '../../state/progress'
import { fontBytes } from '../content/font-source'
import { addPageText } from './decoration-actions'

/** The set Bates numbering runs over: the open document, then other files, in order. */
export type BatesFile = { readonly kind: 'current' } | { readonly kind: 'file'; readonly handle: FileHandle }

/**
 * Bates numbering (M8). The open document alone is numbered in place (an
 * undoable step). A set of files is numbered into copies written to a
 * folder the user picks, the count carrying on from file to file; the
 * originals are never written (rule 1), and copies are named "-bates" so
 * they can't replace them even in the same folder.
 */
export async function runBates(
  host: EngineHost,
  docs: DocumentController,
  commands: CommandBus,
  docId: string,
  files: readonly BatesFile[],
  spec: PageTextSpec
): Promise<void> {
  const b = spec.bates
  if (!b) return
  if (files.length === 1 && files[0]?.kind === 'current') {
    await addPageText(host, docs, commands, docId, 'Bates', spec, 'Add Bates Numbers')
    return
  }
  const folder = await window.papertidy.files.chooseFolder('Save Numbered Files')
  if (!folder) return
  let fb: Uint8Array | undefined
  try {
    fb = await fontBytes(spec.look.font)
  } catch {
    toast.error('Couldn’t load that font')
    return
  }
  const currentName = docs.tab(docId)?.handle.name ?? 'Document.pdf'
  const r = await withProgress('Numbering…', async (signal, report) => {
    const out: { name: string; bytes: ArrayBuffer }[] = []
    let next = b.start
    for (const [i, f] of files.entries()) {
      if (signal.aborted) return { ok: false as const, error: { code: 'CANCELLED', message: 'Cancelled' } }
      const name = f.kind === 'current' ? currentName : f.handle.name
      report(`Numbering ${name} (${i + 1} of ${files.length})…`)
      let bytes: ArrayBuffer
      if (f.kind === 'current') {
        const now = await host.currentBytes(docId)
        if (!now.ok) return now
        bytes = now.value.slice().buffer
      } else {
        try {
          bytes = await window.papertidy.files.read(f.handle.id)
        } catch {
          return { ok: false as const, error: { code: 'UNKNOWN', message: `${name} couldn’t be read.` } }
        }
      }
      const one: PageTextSpec = { ...spec, fileName: name, bates: { ...b, start: next } }
      const done = await host.runJob(
        (api) =>
          api.addPageText(bytes, f.kind === 'current' ? docs.passwordOf(docId) : undefined, 'Bates', one, fb),
        signal
      )
      if (!done.ok) {
        const why =
          done.error.code === 'PASSWORD_REQUIRED'
            ? `${name} is password protected.`
            : `${name}: ${done.error.message}`
        return { ok: false as const, error: { code: done.error.code, message: why } }
      }
      out.push({ name: `${name.replace(/\.pdf$/i, '') || 'Document'}-bates.pdf`, bytes: done.value.bytes })
      next += done.value.pages
    }
    return { ok: true as const, value: { out, last: next - 1 } }
  })
  if (!r.ok) {
    if (r.error.code === 'CANCELLED') toast.message('Bates numbering cancelled. Nothing was written.')
    else toast.error('Couldn’t number the files', { description: r.error.message })
    return
  }
  const w = await window.papertidy.files.writeParts(folder.id, r.value.out)
  if (!w.ok) {
    if (w.cancelled) toast.message('Nothing was written.')
    else toast.error('Couldn’t write the files', { description: w.message })
    return
  }
  toast.success(`Numbered ${w.written === 1 ? '1 file' : `${w.written} files`} into ${folder.name}`, {
    description: `${batesNumber(b, b.start)} to ${batesNumber(b, r.value.last)}`
  })
}
