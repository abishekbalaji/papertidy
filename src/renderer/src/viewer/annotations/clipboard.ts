import { toast } from 'sonner'
import type { EngineHost } from '../../engine-host/engine-host'
import type { CommandBus } from '../../state/commands'
import { views } from '../view-store'
import { deleteSelectedAnnotations } from './actions'
import { annotSelection } from './annotation-store'

/**
 * PaperTidy's annotation clipboard (M21, D-044): copied annotations as the
 * engine's small PDF, kept in memory for the session, pasted into any open
 * document. Other apps can't paste them (the system clipboard keeps text).
 */
interface Clip {
  readonly bytes: Uint8Array
  readonly count: number
  /** Where they were (page space): their joint bounds. */
  readonly bounds: readonly [number, number, number, number]
  readonly docId: string
  readonly page: number
  /** Pastes onto the same page so far: each lands 10 pt further down and right. */
  pastes: number
}

let clip: Clip | null = null

/** How far each paste onto the copy's own page moves from the last (pt). */
const STEP = 10

export const annotClipboard = {
  has(): boolean {
    return clip !== null
  },

  /** Copies the selected annotations of `docId`. False when there's nothing to copy. */
  async copy(host: EngineHost, docId: string): Promise<boolean> {
    const sel = annotSelection.get()
    if (sel.docId !== docId || sel.ids.length === 0) return false
    const r = await host.copyAnnotations(docId, sel.page, sel.ids)
    if (!r.ok) {
      toast.error('Couldn’t copy the annotations', { description: r.error.message })
      return true
    }
    if (!r.value) {
      toast.message('Those can’t be copied', { description: 'Form fields and links belong to their page.' })
      return true
    }
    clip = { ...r.value, docId, page: sel.page, pastes: 0 }
    return true
  },

  /** Copies, then deletes, the selected annotations (one undo step for the delete). */
  async cut(host: EngineHost, commands: CommandBus, docId: string): Promise<boolean> {
    const before = clip
    const tried = await annotClipboard.copy(host, docId)
    // Deleted only once they're safely copied.
    if (clip !== before && clip?.docId === docId) deleteSelectedAnnotations(commands, docId)
    return tried
  },

  /**
   * Pastes onto the current page of `docId`, selected: where they were, or
   * offset from the last copy when that's the page they came from.
   */
  async paste(commands: CommandBus, docId: string): Promise<boolean> {
    const c = clip
    const page = views.get(docId)?.page
    if (!c || page === undefined) return false
    let at: [number, number] | null = null
    if (c.docId === docId && c.page === page) {
      c.pastes++
      at = [c.bounds[0] + STEP * c.pastes, c.bounds[1] + STEP * c.pastes]
    }
    const r = await commands.runEdit(docId, {
      kind: 'pasteAnnotations',
      page,
      data: c.bytes,
      at,
      count: c.count
    })
    if (!r.ok) return true
    annotSelection.selectMany(docId, page, r.value.created)
    return true
  }
}
