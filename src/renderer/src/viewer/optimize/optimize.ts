import { create } from 'zustand'
import * as Comlink from 'comlink'
import type { OptimizeOptions, OptimizeReport } from '@shared/convert/optimize'
import type { EngineHost } from '../../engine-host/engine-host'
import type { CommandBus } from '../../state/commands'
import type { DocumentController } from '../../state/documents'
import { edits } from '../../state/edits'
import { views } from '../view-store'

/** The label of PaperTidy's Optimize step: a document it produced saves as a new file by default. */
export const OPTIMIZE_LABEL = 'Optimize'

/** Whether the open document is the result of Optimize (and it hasn't been undone). */
export function isOptimized(commands: CommandBus, docId: string): boolean {
  const d = commands.latestDestructive(docId)
  return d !== null && d.applied && d.label === OPTIMIZE_LABEL
}

interface OptimizeDialogs {
  readonly dialog: string | null
  readonly report: { readonly docId: string; readonly report: OptimizeReport } | null
}

export const useOptimizeDialogs = create<OptimizeDialogs>(() => ({ dialog: null, report: null }))

export const optimizeDialogs = {
  open(docId: string): void {
    useOptimizeDialogs.setState({ dialog: docId })
  },
  close(): void {
    useOptimizeDialogs.setState({ dialog: null })
  },
  closeReport(): void {
    useOptimizeDialogs.setState({ report: null })
  }
}

/** The last Optimize output per document, and the document version it became. */
const lastOutput = new Map<string, { readonly bytes: ArrayBuffer; readonly version: number }>()

/**
 * The bytes that stand for the document as it is, best first: the file
 * itself while the document is clean, the last Optimize output while nothing
 * has changed since, else `serialized` (the viewer's own full save). The
 * viewer's save packs objects less tightly, so measuring against it would
 * report a gain every time Optimize runs again (M12).
 */
export function optimizeInput(docs: DocumentController, docId: string, serialized: ArrayBuffer): ArrayBuffer {
  const file = docs.fileBytes(docId)
  if (file && !edits.isDirty(docId)) return file
  const last = lastOutput.get(docId)
  if (last && last.version === views.get(docId)?.version) return last.bytes
  return serialized
}

/** Test hook only: a pause before the job starts, so E2E tests can press Cancel mid-run. */
let startDelayMs = 0
export function setOptimizeDelay(ms: number): void {
  startDelayMs = ms
}

/**
 * Optimizes the document as a destructive step (D-023: undo restores it).
 * When the result isn't smaller nothing changes (never larger), and the
 * report says so. The report shows either way. True if the document changed.
 */
export async function runOptimize(
  host: EngineHost,
  docs: DocumentController,
  commands: CommandBus,
  docId: string,
  options: OptimizeOptions
): Promise<boolean> {
  const got: { report: OptimizeReport | null; bytes: ArrayBuffer | null } = { report: null, bytes: null }
  const r = await commands.runDestructive(docId, OPTIMIZE_LABEL, async (bytes, signal, report) => {
    if (startDelayMs > 0)
      await new Promise<void>((res) => {
        const t = setTimeout(res, startDelayMs)
        signal.addEventListener('abort', () => {
          clearTimeout(t)
          res()
        })
      })
    const progress = Comlink.proxy((stage: 'images' | 'writing', done: number, total: number): void => {
      report(
        stage === 'writing' || total === 0
          ? `${OPTIMIZE_LABEL}: writing the file…`
          : `${OPTIMIZE_LABEL}: image ${Math.min(done + 1, total)} of ${total}…`
      )
    })
    const input = optimizeInput(docs, docId, bytes)
    const out = await host.runJob(
      (api) => api.optimizeDocument(input, docs.passwordOf(docId), options, progress),
      signal
    )
    if (!out.ok) return out
    got.report = out.value.report
    got.bytes = out.value.bytes.slice(0)
    if (!out.value.report.smaller)
      return {
        ok: false,
        error: {
          code: 'NO_CHANGE',
          message: 'PaperTidy couldn’t make this file smaller. Nothing was changed.'
        }
      }
    return { ok: true, value: out.value.bytes }
  })
  if (r.ok && got.bytes) lastOutput.set(docId, { bytes: got.bytes, version: views.get(docId)?.version ?? 0 })
  if (got.report) useOptimizeDialogs.setState({ report: { docId, report: got.report } })
  return r.ok
}
