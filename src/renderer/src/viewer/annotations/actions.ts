import { toast } from 'sonner'
import { clampMove } from '@shared/annot-transform'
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

/**
 * Arrow keys: moves the selected annotations by (sx, sy) on screen, in
 * points (the view may be rotated, so that's turned into page space).
 * False if nothing movable is selected.
 */
export function nudgeSelectedAnnotations(
  commands: CommandBus,
  docId: string,
  sx: number,
  sy: number
): boolean {
  const sel = annotSelection.get()
  const v = views.get(docId)
  if (sel.docId !== docId || sel.ids.length === 0 || !v) return false
  const list = (peekAnnotations(docId, sel.page, pageVersion(v, sel.page)) ?? []).filter((a) =>
    sel.ids.includes(a.id)
  )
  if (list.length === 0 || list.some((a) => !a.movable)) return false
  // Undo the view rotation (clockwise): screen right is page +x only when unrotated.
  const r = v.layout.rotation
  const [dx, dy] = r === 90 ? [sy, -sx] : r === 180 ? [-sx, -sy] : r === 270 ? [-sy, sx] : [sx, sy]
  const size = v.sizes[sel.page]
  const [cx, cy] = size
    ? clampMove(
        list.map((a) => a.rect),
        dx,
        dy,
        size
      )
    : [dx, dy]
  if (cx === 0 && cy === 0) return true
  void commands.run(docId, {
    kind: 'moveAnnotations',
    page: sel.page,
    ids: list.map((a) => a.id),
    dx: cx,
    dy: cy
  })
  return true
}
