import { toast } from 'sonner'
import type { EngineHost } from '../../engine-host/engine-host'
import type { CommandBus } from '../../state/commands'
import type { DocumentController } from '../../state/documents'
import { annotSelection } from '../annotations/annotation-store'

/**
 * Flatten Signatures (M7): PaperTidy's signature stamps become part of the page,
 * everything else stays as it is. A destructive step (snapshot first, undo
 * restores it, D-023) with progress and Cancel. `quiet` leaves out the
 * toast (when saving). Resolves to how many were flattened, or null when it
 * failed or was cancelled.
 */
export async function flattenSignatures(
  host: EngineHost,
  docs: DocumentController,
  commands: CommandBus,
  docId: string,
  quiet = false
): Promise<number | null> {
  const count = await host.signatureCount(docId)
  if (!count.ok) return null
  if (count.value === 0) {
    if (!quiet) toast.message('There are no signatures to flatten.')
    return 0
  }
  annotSelection.clear()
  const r = await commands.runDestructive(docId, 'Flatten Signatures', async (bytes, signal) => {
    const out = await host.runJob(
      (api) => api.flattenAnnotations(bytes, docs.passwordOf(docId), { signatures: true }),
      signal
    )
    return out.ok ? { ok: true, value: out.value.bytes } : out
  })
  if (!r.ok) return null
  if (!quiet)
    toast.success(
      `${count.value === 1 ? 'The signature is' : `${count.value} signatures are`} now part of the page. Undo brings ${count.value === 1 ? 'it' : 'them'} back.`
    )
  return count.value
}

/**
 * Save a Copy (M7): the copy's signatures are flattened, the open document
 * is left as it is. Returns the bytes to write.
 */
export async function flattenCopy(
  host: EngineHost,
  docs: DocumentController,
  docId: string,
  bytes: ArrayBuffer
): Promise<{ ok: true; bytes: ArrayBuffer } | { ok: false; message: string }> {
  const count = await host.signatureCount(docId)
  if (!count.ok || count.value === 0) return { ok: true, bytes }
  const out = await host.runJob((api) =>
    api.flattenAnnotations(bytes, docs.passwordOf(docId), { signatures: true })
  )
  return out.ok ? { ok: true, bytes: out.value.bytes } : { ok: false, message: out.error.message }
}
