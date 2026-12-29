import { toast } from 'sonner'
import type { ExternalChange } from '@shared/ipc'
import type { CommandBus } from './commands'
import type { DocumentController } from './documents'
import { edits } from './edits'

/**
 * Another program changed or deleted an open file (M3). A document without
 * unsaved changes gets a Reload button; one with unsaved changes asks first,
 * because reloading throws them away. Keeping PaperTidy's version means the next
 * Save replaces the other program's changes (with a .bak, per the setting).
 */
export class ExternalChanges {
  constructor(
    private readonly docs: DocumentController,
    private readonly commands: CommandBus
  ) {}

  async onChange(fileId: string, change: ExternalChange): Promise<void> {
    const tab = this.docs.tabByHandle(fileId)
    if (tab?.status.kind !== 'ready') return
    const { id, handle } = tab
    if (change === 'deleted') {
      toast.warning(`${handle.name} was moved or deleted`, {
        id: `external-${id}`,
        description: 'PaperTidy still has it open. Save to write it back.',
        duration: Infinity
      })
      return
    }
    if (!edits.isDirty(id)) {
      toast.message(`${handle.name} was changed by another program`, {
        id: `external-${id}`,
        description: 'Reload it to see the changes.',
        duration: Infinity,
        action: {
          label: 'Reload',
          onClick: () => void this.reload(id)
        }
      })
      return
    }
    const choice = await window.papertidy.dialog.confirmExternalChange(handle.name)
    if (choice === 'reload') await this.reload(id)
  }

  private async reload(id: string): Promise<void> {
    const r = await this.commands.reloadFromDisk(id)
    if (r.ok)
      toast.success(`Reloaded ${this.docs.tab(id)?.handle.name ?? 'the document'}`, { id: `external-${id}` })
  }
}
