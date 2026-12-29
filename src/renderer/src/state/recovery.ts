import { toast } from 'sonner'
import type { EngineHost } from '../engine-host/engine-host'
import type { CommandBus } from './commands'
import type { DocumentController } from './documents'
import { recoveryAction } from './core/recovery-policy'
import { edits } from './edits'

/**
 * Crash recovery (M3): every `recoveryIntervalSec`, documents with unsaved
 * changes that changed since the last tick are written aside by main. The
 * entry goes once the document is clean again (saved, or undone back) or
 * closed; a clean quit removes the rest.
 */
export class RecoveryAutosaver {
  /** What was last written per tab, and under which file (Save As changes it). */
  private readonly written = new Map<string, { version: number; fileId: string }>()
  private readonly warnedTooLarge = new Set<string>()
  private timer: number | undefined

  constructor(
    private readonly host: EngineHost,
    private readonly docs: DocumentController,
    private readonly commands: CommandBus
  ) {}

  setIntervalSec(sec: number): void {
    window.clearInterval(this.timer)
    this.timer = window.setInterval(() => void this.tick(), sec * 1000)
  }

  async tick(): Promise<void> {
    for (const id of this.docs.tabIds()) await this.check(id)
  }

  /** A tab restored from an entry: it owns that entry now (removed when the tab is saved or closed). */
  adoptRestored(id: string, fileId: string): void {
    this.written.set(id, { version: -1, fileId })
  }

  /** Drops entries of documents that became clean (call on edit-state changes). */
  sweepClean(): void {
    for (const id of [...this.written.keys()]) if (!edits.isDirty(id)) void this.forget(id)
  }

  async forget(id: string): Promise<void> {
    const w = this.written.get(id)
    this.written.delete(id)
    this.warnedTooLarge.delete(id)
    if (w) await window.papertidy.recovery.remove(w.fileId)
  }

  private async check(id: string): Promise<void> {
    const tab = this.docs.tab(id)
    if (tab?.status.kind !== 'ready') return
    const e = edits.get(id)
    const action = recoveryAction({
      dirty: e.dirty,
      version: e.version,
      size: this.docs.sizeOf(id),
      written: this.written.get(id)
    })
    if (action === 'remove') return this.forget(id)
    if (action === 'skip' && !this.warnedTooLarge.has(id)) {
      this.warnedTooLarge.add(id)
      toast.message(`Crash recovery is off for ${tab.handle.name}`, {
        description: 'Files over 200 MB aren’t copied aside while you work. Save often.'
      })
    }
    if (action !== 'write') return
    // In the document's queue: the bytes match one settled state.
    await this.commands.after(id, async () => {
      const now = edits.get(id)
      const fileId = this.docs.tab(id)?.handle.id
      if (!now.dirty || !fileId) return
      const r = await this.host.save(id, 'full')
      if (!r.ok) return
      const before = this.written.get(id)
      try {
        // A document without a file is kept under its key, with its name (M5).
        await window.papertidy.recovery.write(
          fileId,
          r.value.bytes.buffer as ArrayBuffer,
          this.docs.tab(id)?.handle.name
        )
      } catch (err) {
        console.warn('[recovery] write failed:', err)
        return
      }
      if (before && before.fileId !== fileId) await window.papertidy.recovery.remove(before.fileId)
      this.written.set(id, { version: now.version, fileId })
    })
  }
}
