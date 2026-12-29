import { toast } from 'sonner'
import { clampMove } from '@shared/annotations/annot-transform'
import type { CommandBus } from '../../state/commands'
import type { DocumentController } from '../../state/documents'
import type { EngineHost } from '../../engine-host/engine-host'
import type { RenderService } from '../render-service'
import { pageVersion, views } from '../view-store'
import { annotSelection, latestAnnotations, loadAnnotations, peekAnnotations } from './annotation-store'

/** Deletes the selected annotations of `docId` (Delete key, Edit > Delete). False if nothing was selected. */
export function deleteSelectedAnnotations(commands: CommandBus, docId: string): boolean {
  const sel = annotSelection.get()
  const v = views.get(docId)
  if (sel.docId !== docId || sel.ids.length === 0 || !v) return false
  const list =
    peekAnnotations(docId, sel.page, pageVersion(v, sel.page)) ?? latestAnnotations(docId, sel.page) ?? []
  const chosen = list.filter((a) => sel.ids.includes(a.id))
  if (chosen.some((a) => !a.deletable)) {
    toast.error('Couldn’t delete', { description: 'A selected annotation is locked and can’t be changed.' })
    return true
  }
  annotSelection.clear()
  void commands.run(docId, { kind: 'deleteAnnotations', page: sel.page, ids: chosen.map((a) => a.id) })
  return true
}

/** Each document's last queued nudge. */
const nudging = new Map<string, Promise<void>>()

/**
 * Arrow keys: moves the selected annotations by (sx, sy) on screen, in
 * points (the view may be rotated, so that's turned into page space).
 * False if nothing movable is selected.
 *
 * Presses come faster than edits land, so each nudge waits for the one
 * before it and is clamped to the page against the positions that edit left.
 */
export function nudgeSelectedAnnotations(
  render: RenderService,
  commands: CommandBus,
  docId: string,
  sx: number,
  sy: number
): boolean {
  const sel = annotSelection.get()
  const v = views.get(docId)
  if (sel.docId !== docId || sel.ids.length === 0 || !v) return false
  const known =
    peekAnnotations(docId, sel.page, pageVersion(v, sel.page)) ?? latestAnnotations(docId, sel.page)
  const list = (known ?? []).filter((a) => sel.ids.includes(a.id))
  if (list.length === 0 || list.some((a) => !a.movable)) return false
  // Undo the view rotation (clockwise): screen right is page +x only when unrotated.
  const r = v.layout.rotation
  const [dx, dy] = r === 90 ? [sy, -sx] : r === 180 ? [-sx, -sy] : r === 270 ? [-sy, sx] : [sx, sy]
  const { page } = sel
  const ids = list.map((a) => a.id)
  const nudge = async (): Promise<void> => {
    const view = views.get(docId)
    if (!view) return
    const now = (await loadAnnotations(render, docId, page, pageVersion(view, page))).filter((a) =>
      ids.includes(a.id)
    )
    if (now.length !== ids.length) return
    const size = view.sizes[page]
    const [cx, cy] = size
      ? clampMove(
          now.map((a) => a.rect),
          dx,
          dy,
          size
        )
      : [dx, dy]
    if (cx === 0 && cy === 0) return
    await commands.run(docId, { kind: 'moveAnnotations', page, ids, dx: cx, dy: cy })
  }
  const next = (nudging.get(docId) ?? Promise.resolve()).then(nudge).catch(() => undefined)
  nudging.set(docId, next)
  void next.then(() => {
    if (nudging.get(docId) === next) nudging.delete(docId)
  })
  return true
}

/**
 * Flattens annotations into the page (destructive: snapshot first, undo
 * restores it, D-023): all of them, or the selection. Runs as a job with
 * progress and Cancel.
 */
export async function flattenAnnotations(
  host: EngineHost,
  docs: DocumentController,
  commands: CommandBus,
  docId: string,
  which: 'all' | 'selected'
): Promise<void> {
  const sel = annotSelection.get()
  const selection =
    which === 'selected' && sel.docId === docId && sel.ids.length > 0
      ? { page: sel.page, ids: [...sel.ids] }
      : null
  if (which === 'selected' && !selection) {
    toast.message('Select the annotations to flatten first.')
    return
  }
  annotSelection.clear()
  let count = 0
  const r = await commands.runDestructive(docId, 'Flatten Annotations', async (bytes, signal) => {
    const out = await host.runJob(
      (api) => api.flattenAnnotations(bytes, docs.passwordOf(docId), selection),
      signal
    )
    if (!out.ok) return out
    count = out.value.count
    return { ok: true, value: out.value.bytes }
  })
  if (r.ok)
    toast.success(
      count === 0
        ? 'There were no annotations to flatten.'
        : `Flattened ${count === 1 ? '1 annotation' : `${count} annotations`}. Undo restores them.`
    )
}

/** File > Export Annotations: all of them as XFDF, to a file the user picks. */
export async function exportXfdf(host: EngineHost, docId: string, fileName: string): Promise<void> {
  const base = fileName.replace(/\.pdf$/i, '')
  const target = await window.papertidy.files.chooseTextPath(`${base}.xfdf`, 'xfdf')
  if (!target) return
  const r = await host.exportXfdf(docId, fileName)
  if (!r.ok) {
    toast.error('Couldn’t export the annotations', { description: r.error.message })
    return
  }
  const w = await window.papertidy.files.writeTextTo(target.id, r.value.xml)
  if (!w.ok) toast.error('Couldn’t export the annotations', { description: w.message })
  else
    toast.success(
      `Exported ${r.value.count === 1 ? '1 annotation' : `${r.value.count} annotations`} to ${target.name}`
    )
}

/** File > Import Annotations: from an XFDF file, as one undo step. */
export async function importXfdf(commands: CommandBus, docId: string): Promise<void> {
  const file = await window.papertidy.files.openXfdf()
  if (!file) return
  if ('error' in file) {
    toast.error('Couldn’t import the annotations', { description: file.error })
    return
  }
  const r = await commands.run(docId, { kind: 'importXfdf', xml: file.text })
  if (r.ok) toast.success(`Imported the annotations from ${file.name}`)
}
