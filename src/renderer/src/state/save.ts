import { toast } from 'sonner'
import type { SavedBytes } from '@shared/engine-types'
import type { FileHandle, SavePurpose } from '@shared/ipc'
import type { EngineHost } from '../engine-host/engine-host'
import type { CommandBus } from './commands'
import type { DocumentController } from './documents'
import { edits } from './edits'
import { flattenSignaturesOnSave } from './settings'
import { flattenCopy, flattenSignatures } from '../viewer/sign/flatten'
import { ipcMessage } from '../lib/ipc-message'
import { isRedacted } from '../viewer/redact/apply'
import { isOptimized } from '../viewer/optimize/optimize'
import type { SignatureDetails, SignatureTarget } from '@shared/signing/digital-signatures'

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
    // A redacted document is saved as a new file by default, rewritten in full (M10).
    if (isRedacted(this.commands, tabId)) return this.saveAs(tabId, 'saveRedacted')
    // So is an optimized one (M12): the original is replaced only if chosen.
    if (isOptimized(this.commands, tabId)) return this.saveAs(tabId, 'saveOptimized')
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
    if (this.signed(tabId)) {
      // Flattening would change the signed pages (M9): placed signatures stay annotations.
      const n = await this.host.signatureCount(tabId)
      if (n.ok && n.value > 0)
        toast.message('Placed signatures were kept as annotations', {
          description: 'Flattening them would change the signed pages and invalidate the digital signatures.'
        })
      return true
    }
    return (await flattenSignatures(this.host, this.docs, this.commands, tabId, true)) !== null
  }

  /** The document as opened has digital signatures (M9): saves must keep its bytes. */
  private signed(tabId: string): boolean {
    const tab = this.docs.tab(tabId)
    return tab?.status.kind === 'ready' && tab.status.info.signatures > 0
  }

  /**
   * Save As switches the tab to the new file; Save a Copy leaves the tab as
   * it is. A redacted document (M10) suggests "name_redacted.pdf", is always
   * rewritten in full (never incremental: old revisions would keep the
   * removed content) and writes no .bak (it would be the unredacted file).
   * An optimized document (M12) suggests "name_optimized.pdf" and is written
   * with Optimize's lossless rewrite, so the file keeps the size it reached.
   */
  async saveAs(tabId: string, purpose: SavePurpose): Promise<boolean> {
    const tab = this.docs.tab(tabId)
    if (tab?.status.kind !== 'ready') return false
    const redacted = purpose === 'saveRedacted' || isRedacted(this.commands, tabId)
    const optimized = !redacted && (purpose === 'saveOptimized' || isOptimized(this.commands, tabId))
    const ask: SavePurpose =
      purpose === 'saveCopy' ? purpose : redacted ? 'saveRedacted' : optimized ? 'saveOptimized' : purpose
    const target = tab.untitled
      ? await window.papertidy.files.chooseSavePath(null, ask, tab.handle.name)
      : await window.papertidy.files.chooseSavePath(tab.handle.id, ask)
    if (!target) return false
    const how = { backup: !redacted, redacted, optimized }
    if (!tab.untitled && target.id === tab.handle.id) {
      // Chose the file itself: that's a plain Save.
      if (!edits.isDirty(tabId)) return true
      if (!(await this.flattenFirst(tabId))) return false
      return this.write(tabId, tab.handle, redacted || optimized ? 'full' : 'incremental', true, how)
    }
    const other = this.docs.tabByHandle(target.id)
    if (other && other.id !== tabId) {
      toast.error(`Couldn’t save ${target.name}`, {
        description: 'That file is open in another tab. Close it there first.'
      })
      return false
    }
    const adopt = purpose !== 'saveCopy'
    if (adopt && !(await this.flattenFirst(tabId))) return false
    // A signed document keeps its bytes: the copy is the signed file plus an update (M9).
    const mode = !redacted && !optimized && this.signed(tabId) ? 'incremental' : 'full'
    return this.write(tabId, target, mode, adopt, how)
  }

  /**
   * Signs with a Digital ID and writes the signed file (M9). Like Save As,
   * the tab then shows that file (the current one is offered, overwriting
   * it keeps a .bak). The signature is added as an incremental update, so
   * everything before it stays byte for byte; the document reopens from
   * the signed file, so undo starts over. True if it was signed and saved.
   */
  async sign(
    tabId: string,
    target: SignatureTarget,
    details: SignatureDetails,
    identity: string
  ): Promise<boolean> {
    const tab = this.docs.tab(tabId)
    if (tab?.status.kind !== 'ready') return false
    // Placed (visual) signatures become page content first, as on any save (M7).
    if (!(await this.flattenFirst(tabId))) return false
    const where = tab.untitled
      ? await window.papertidy.files.chooseSavePath(null, 'saveAs', tab.handle.name)
      : await window.papertidy.files.chooseSavePath(tab.handle.id, 'saveAs')
    if (!where) return false
    const other = this.docs.tabByHandle(where.id)
    if (other && other.id !== tabId) {
      toast.error(`Couldn’t save ${where.name}`, {
        description: 'That file is open in another tab. Close it there first.'
      })
      return false
    }
    return this.commands.after(tabId, async () => {
      const progress = toast.loading(`Signing ${where.name}…`)
      const fail = (message: string): false => {
        toast.dismiss(progress)
        toast.error('Couldn’t sign the document', { description: message })
        return false
      }
      const prepared = await this.host.prepareSignature(tabId, target, details)
      if (!prepared.ok) return fail(prepared.error.message)
      let signed: ArrayBuffer | null
      try {
        signed = await window.papertidy.signing.sign(
          identity,
          prepared.value.buffer as ArrayBuffer,
          details.signingTime
        )
      } catch (e) {
        return fail(ipcMessage(e))
      }
      if (!signed) return fail('Enter the Digital ID’s passphrase first.')
      const res = await window.papertidy.files.save(where.id, signed)
      if (!res.ok) return fail(res.message)
      this.docs.setHandle(tabId, res.handle)
      this.docs.setBytes(tabId, signed)
      const st = await this.commands.reopenSaved(tabId, signed)
      toast.dismiss(progress)
      if (!st.ok) return false
      toast.success(`Signed and saved ${where.name}`)
      return true
    })
  }

  private write(
    tabId: string,
    target: FileHandle,
    mode: SavedBytes['mode'],
    adopt: boolean,
    how: { readonly backup: boolean; readonly redacted: boolean; readonly optimized?: boolean } = {
      backup: true,
      redacted: false
    }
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
      // A redaction or Optimize rewrote the file: its signatures (if any) are gone already.
      const signed = this.signed(tabId) && !how.redacted && !how.optimized
      if (how.optimized) {
        // Optimize's lossless rewrite (object streams, merged duplicates), from a fresh copy.
        const packed = await this.host.runJob((api) =>
          api.rewriteLossless(bytes, this.docs.passwordOf(tabId))
        )
        if (!packed.ok) return fail(packed.error.message)
        bytes = packed.value
      }
      const wasDirty = edits.isDirty(tabId)
      if (!adopt && !signed && flattenSignaturesOnSave()) {
        // A copy gets its signatures flattened; the open document stays as it is.
        const flat = await flattenCopy(this.host, this.docs, tabId, bytes)
        if (!flat.ok) return fail(flat.message)
        bytes = flat.bytes
      }
      const res = await window.papertidy.files.save(
        target.id,
        bytes,
        how.backup ? undefined : { backup: false }
      )
      if (!res.ok) return fail(res.message)
      if (adopt) {
        const state = await this.host.markSaved(tabId, out.value.position)
        this.commands.noteSaved(tabId)
        if (state.ok) await this.commands.adopt(tabId, state.value)
        this.docs.setHandle(tabId, res.handle)
        this.docs.setBytes(tabId, bytes)
      }
      if (signed) {
        // MuPDF gets only the first incremental save after opening right (D-003): reopen from
        // what was written, so the next save appends to it too. Undo starts over (M9).
        const st = await this.commands.reopenSaved(tabId, bytes, !adopt && wasDirty)
        if (!st.ok) return fail(st.error.message)
        if (out.value.mode === 'full')
          toast.warning('The digital signatures no longer verify', {
            description: 'Deleting pages made this save rewrite the whole file.'
          })
      }
      done()
      toast.success(adopt ? `Saved ${target.name}` : `Saved a copy as ${target.name}`)
      return true
    })
  }
}
