import { toast } from 'sonner'
import type { SavedBytes } from '@shared/engine-types'
import type { FileHandle, SavePurpose } from '@shared/ipc'
import type { EngineHost } from '../engine-host/engine-host'
import type { CommandBus } from './commands'
import type { DocumentController } from './documents'
import { edits } from './edits'
import { flattenSignaturesOnSave } from './settings'
import { flattenCopy, flattenSignatures } from '../viewer/sign/flatten'

/** Show "Saving…" only for saves that take longer than this (rule 5). */
const PROGRESS_AFTER_MS = 200

/**
 * Save, Save As and Save a Copy. The engine serializes the document, main
 * writes it atomically (rule 1), and only then is the document marked clean.
 * Saves run in the document's command queue, so no edit lands in between.
 * A save can't be cancelled once started (D-022): the write is atomic and short.
 */
export class SaveController {
  constructor(
    private readonly host: EngineHost,
    private readonly docs: DocumentController,
    private readonly commands: CommandBus
  ) {}

  /** Ctrl+S: back to the same file, incrementally when MuPDF can. True if the file is now up to date. */
  async save(tabId: string): Promise<boolean> {
    const tab = this.docs.tab(tabId)
    if (tab?.status.kind !== 'ready') return false
    // A document without a file: Save means choosing where (M5).
    if (tab.untitled) return this.saveAs(tabId, 'saveAs')
    if (!edits.isDirty(tabId)) return true
    if (!(await this.flattenFirst(tabId))) return false
    return this.write(tabId, tab.handle, 'incremental', true)
  }

  /**
   * "Flatten signatures when saving" (M7, on by default): placed signatures
   * become part of the page before the document is written, as an undoable
   * step, so the open document matches the file. False if that failed or was
   * cancelled (then nothing is saved).
   */
  private async flattenFirst(tabId: string): Promise<boolean> {
    if (!flattenSignaturesOnSave()) return true
    return (await flattenSignatures(this.host, this.docs, this.commands, tabId, true)) !== null
  }

  /** Save As switches the tab to the new file; Save a Copy leaves the tab as it is. */
  async saveAs(tabId: string, purpose: SavePurpose): Promise<boolean> {
    const tab = this.docs.tab(tabId)
    if (tab?.status.kind !== 'ready') return false
    const target = tab.untitled
      ? await window.folio.files.chooseSavePath(null, purpose, tab.handle.name)
      : await window.folio.files.chooseSavePath(tab.handle.id, purpose)
    if (!target) return false
    if (!tab.untitled && target.id === tab.handle.id) {
      // Chose the file itself: that's a plain Save.
      if (!edits.isDirty(tabId)) return true
      if (!(await this.flattenFirst(tabId))) return false
      return this.write(tabId, tab.handle, 'incremental', true)
    }
    const other = this.docs.tabByHandle(target.id)
    if (other && other.id !== tabId) {
      toast.error(`Couldn’t save ${target.name}`, {
        description: 'That file is open in another tab. Close it there first.'
      })
      return false
    }
    if (purpose === 'saveAs' && !(await this.flattenFirst(tabId))) return false
    return this.write(tabId, target, 'full', purpose === 'saveAs')
  }

  private write(
    tabId: string,
    target: FileHandle,
    mode: SavedBytes['mode'],
    adopt: boolean
  ): Promise<boolean> {
    return this.commands.after(tabId, async () => {
      let progress: string | number | undefined
      const timer = window.setTimeout(() => {
        progress = toast.loading(`Saving ${target.name}…`)
      }, PROGRESS_AFTER_MS)
      const done = (): void => {
        window.clearTimeout(timer)
        if (progress !== undefined) toast.dismiss(progress)
      }
      const fail = (message: string): false => {
        done()
        toast.error(`Couldn’t save ${target.name}`, { description: message })
        return false
      }

      const out = await this.host.save(tabId, mode)
      if (!out.ok) return fail(out.error.message)
      // The worker transferred an exact-size buffer.
      let bytes = out.value.bytes.buffer as ArrayBuffer
      if (!adopt && flattenSignaturesOnSave()) {
        // A copy gets its signatures flattened; the open document stays as it is.
        const flat = await flattenCopy(this.host, this.docs, tabId, bytes)
        if (!flat.ok) return fail(flat.message)
        bytes = flat.bytes
      }
      const res = await window.folio.files.save(target.id, bytes)
      if (!res.ok) return fail(res.message)
      if (adopt) {
        const state = await this.host.markSaved(tabId, out.value.position)
        this.commands.noteSaved(tabId)
        if (state.ok) await this.commands.adopt(tabId, state.value)
        this.docs.setHandle(tabId, res.handle)
        this.docs.setBytes(tabId, bytes)
      }
      done()
      toast.success(adopt ? `Saved ${target.name}` : `Saved a copy as ${target.name}`)
      return true
    })
  }
}
