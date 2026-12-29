import * as Comlink from 'comlink'
import type { EngineResult } from '@shared/engine-types'
import type { PatternHit, PatternSpec } from '@shared/redaction/redact-patterns'
import type { EngineHost } from '../../engine-host/engine-host'
import type { DocumentController } from '../../state/documents'
import { withProgress } from '../../state/progress'

/**
 * Runs a Search & Redact search in a job worker (M10): the document as it
 * is now, every page. A job, so Cancel stops even a slow pattern.
 */
export function findPatterns(
  host: EngineHost,
  docs: DocumentController,
  docId: string,
  patterns: readonly PatternSpec[]
): Promise<EngineResult<{ readonly hits: PatternHit[]; readonly truncated: boolean }>> {
  return withProgress('Searching…', async (signal, report) => {
    const now = await host.currentBytes(docId)
    if (!now.ok) return now
    const bytes = now.value.buffer as ArrayBuffer
    const progress = Comlink.proxy((done: number, total: number) => {
      report(`Searching… page ${done} of ${total}`)
    })
    return host.runJob(
      (api) => api.findPatterns(Comlink.transfer(bytes, [bytes]), docs.passwordOf(docId), patterns, progress),
      signal
    )
  })
}
