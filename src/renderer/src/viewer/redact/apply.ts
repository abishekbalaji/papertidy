import { create } from 'zustand'
import * as Comlink from 'comlink'
import type { ApplyOptions, RedactionReport, SanitizeOptions } from '@shared/redaction/redaction'
import type { EngineHost } from '../../engine-host/engine-host'
import type { CommandBus } from '../../state/commands'
import type { DocumentController } from '../../state/documents'

/** The labels of PaperTidy's redaction operations: a document they produced saves as a redacted file. */
export const REDACT_LABEL = 'Apply Redactions'
export const SANITIZE_LABEL = 'Sanitize Document'

/** Whether the open document is the result of a redaction or sanitize (and it hasn't been undone). */
export function isRedacted(commands: CommandBus, docId: string): boolean {
  const d = commands.latestDestructive(docId)
  return d !== null && d.applied && (d.label === REDACT_LABEL || d.label === SANITIZE_LABEL)
}

/** The Apply and Sanitize dialogs, and the report after them. */
interface RedactDialogs {
  readonly dialog: { readonly docId: string; readonly mode: 'apply' | 'sanitize' } | null
  readonly report: { readonly docId: string; readonly label: string; readonly report: RedactionReport } | null
}

export const useRedactDialogs = create<RedactDialogs>(() => ({ dialog: null, report: null }))

export const redactDialogs = {
  open(docId: string, mode: 'apply' | 'sanitize'): void {
    useRedactDialogs.setState({ dialog: { docId, mode } })
  },
  close(): void {
    useRedactDialogs.setState({ dialog: null })
  },
  closeReport(): void {
    useRedactDialogs.setState({ report: null })
  }
}

/**
 * Applies the marks (or not) and sanitizes, as a destructive step (D-023:
 * undo restores the document as it was). On success the report shows.
 */
export async function runRedaction(
  host: EngineHost,
  docs: DocumentController,
  commands: CommandBus,
  docId: string,
  apply: ApplyOptions | null,
  sanitize: SanitizeOptions
): Promise<boolean> {
  // Filled in by the job (a holder: TypeScript can't see the closure assign a plain variable).
  const got: { report: RedactionReport | null } = { report: null }
  const label = apply ? REDACT_LABEL : SANITIZE_LABEL
  const r = await commands.runDestructive(docId, label, async (bytes, signal) => {
    // Progress comes through runDestructive's own notice; the pages count is for the hidden-text pass.
    const progress = Comlink.proxy(() => undefined)
    const out = await host.runJob(
      (api) => api.redactDocument(bytes, docs.passwordOf(docId), { apply, sanitize }, progress),
      signal
    )
    if (!out.ok) return out
    got.report = out.value.report
    return { ok: true, value: out.value.bytes }
  })
  const report = got.report
  if (!r.ok || !report) return false
  useRedactDialogs.setState({ report: { docId, label, report } })
  return true
}
