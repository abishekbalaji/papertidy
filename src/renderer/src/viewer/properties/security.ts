import { create } from 'zustand'
import { toast } from 'sonner'
import { reopenPassword, type SecuritySpec } from '@shared/document/security'
import type { EngineHost } from '../../engine-host/engine-host'
import type { CommandBus } from '../../state/commands'
import type { DocumentController } from '../../state/documents'

export const SECURITY_LABEL = 'Change Security'

export const useSecurityDialog = create<{ readonly docId: string | null }>(() => ({ docId: null }))

export const securityDialog = {
  open(docId: string): void {
    useSecurityDialog.setState({ docId })
  },
  close(): void {
    useSecurityDialog.setState({ docId: null })
  }
}

/**
 * Applies `spec` as a destructive step (D-023: undo restores the document
 * with its old security). The job rewrites the file with the new encryption;
 * the tab learns the new password first, so the document reopens with it
 * (and undo still reopens the old version with the old one).
 */
export async function runSecurity(
  host: EngineHost,
  docs: DocumentController,
  commands: CommandBus,
  docId: string,
  spec: SecuritySpec
): Promise<boolean> {
  const r = await commands.runDestructive(docId, SECURITY_LABEL, async (bytes, signal) => {
    const out = await host.runJob((api) => api.setSecurity(bytes, docs.passwordOf(docId), spec), signal)
    if (!out.ok) return out
    const pw = reopenPassword(spec)
    if (pw !== undefined) docs.addPassword(docId, pw)
    return out
  })
  if (r.ok)
    toast.success(spec.kind === 'none' ? 'Security removed.' : 'Security changed.', {
      description: 'Save the document to write it to the file.'
    })
  return r.ok
}
