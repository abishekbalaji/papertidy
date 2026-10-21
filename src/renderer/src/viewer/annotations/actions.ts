import { toast } from 'sonner'
import type { CommandBus } from '../../state/commands'
import { pageVersion, views } from '../view-store'
import { annotSelection, peekAnnotations } from './annotation-store'

/** Deletes the selected annotations of `docId` (Delete key, Edit > Delete). False if nothing was selected. */
export function deleteSelectedAnnotations(commands: CommandBus, docId: string): boolean {
  const sel = annotSelection.get()
  const v = views.get(docId)
  if (sel.docId !== docId || sel.ids.length === 0 || !v) return false
  const list = peekAnnotations(docId, sel.page, pageVersion(v, sel.page)) ?? []
  const chosen = list.filter((a) => sel.ids.includes(a.id))
  if (chosen.some((a) => !a.deletable)) {
    toast.error('Couldn’t delete', { description: 'A selected annotation is locked and can’t be changed.' })
    return true
  }
  annotSelection.clear()
  void commands.run(docId, { kind: 'deleteAnnotations', page: sel.page, ids: chosen.map((a) => a.id) })
  return true
}
