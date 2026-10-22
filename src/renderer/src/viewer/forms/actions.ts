import { toast } from 'sonner'
import type { EngineHost } from '../../engine-host/engine-host'
import type { CommandBus } from '../../state/commands'
import type { DocumentController } from '../../state/documents'
import { formUi } from './form-store'

/** Document > Reset Form: every field back to its default, as one undo step. */
export async function resetForm(commands: CommandBus, docId: string): Promise<void> {
  formUi.stopEditing()
  const r = await commands.run(docId, { kind: 'resetForm' })
  if (r.ok) toast.success('The form was reset. Ctrl+Z brings the values back.')
}

/**
 * Document > Flatten Form Fields: the fields become part of the page (as
 * they look now) and can't be filled any more. A destructive operation
 * (D-023): Ctrl+Z restores the snapshot.
 */
export async function flattenForm(
  host: EngineHost,
  docs: DocumentController,
  commands: CommandBus,
  docId: string
): Promise<void> {
  formUi.stopEditing()
  let count = 0
  const r = await commands.runDestructive(docId, 'Flatten Form', async (bytes, signal) => {
    const out = await host.runJob((api) => api.flattenForm(bytes, docs.passwordOf(docId)), signal)
    if (!out.ok) return out
    count = out.value.count
    return { ok: true, value: out.value.bytes }
  })
  if (r.ok)
    toast.success(
      count === 0
        ? 'There were no form fields to flatten.'
        : `Flattened ${count === 1 ? '1 field' : `${count} fields`} into the page.`
    )
}
