import * as Comlink from 'comlink'
import { create } from 'zustand'
import { stepLabel, type Action } from '@shared/automation/actions'
import { batchLog, runBatch, today, type BatchInput, type BatchOutcome } from '@shared/automation/batch'
import type { FileHandle } from '@shared/ipc'
import type { EngineHost } from '../../engine-host/engine-host'
import { createOcrPool, poolSize, type OcrPool } from '../../ocr/ocr-pool'
import { fontBytes } from '../content/font-source'

/** One file's line in the run's table. */
export interface RunRow {
  readonly name: string
  readonly where: string
  readonly status: 'waiting' | 'working' | 'done' | 'failed' | 'skipped'
  readonly detail: string
}

interface RunState {
  /** Tools > Run Action… is open. */
  readonly open: boolean
  readonly running: boolean
  readonly rows: readonly RunRow[]
  /** After a run: the counts, and the output folder to show. */
  readonly finished: { readonly done: number; readonly failed: number; readonly skipped: number } | null
  readonly cancelling: boolean
}

export const useRun = create<RunState>(() => ({
  open: false,
  running: false,
  rows: [],
  finished: null,
  cancelling: false
}))

export const runDialog = {
  open(): void {
    if (!useRun.getState().running) useRun.setState({ open: true, rows: [], finished: null })
  },
  close(): void {
    if (!useRun.getState().running) useRun.setState({ open: false })
  },
  /** Stops after the file being worked on. */
  cancel(): void {
    useRun.setState({ cancelling: true })
  }
}

const patch = (i: number, p: Partial<RunRow>): void => {
  useRun.setState((s) => ({ rows: s.rows.map((r, k) => (k === i ? { ...r, ...p } : r)) }))
}

export interface RunPlan {
  readonly action: Action
  readonly inputs: readonly { readonly handle: FileHandle; readonly where: string }[]
  /** Inputs left out because their output exists ("skip existing"). */
  readonly skip: ReadonlySet<number>
  readonly folder: { readonly id: string; readonly name: string }
  readonly pattern: string
  readonly replace: boolean
  /** For protected inputs. */
  readonly inputPassword: string | undefined
  /** The Security step's passwords. */
  readonly passwords: { readonly open?: string | undefined; readonly permissions?: string | undefined }
}

export interface FileInfo {
  readonly fileName: string
  readonly date: string
  readonly passwords: RunPlan['passwords']
  /** The next Bates number (carried from file to file), or null to start from the step's own. */
  readonly bates: number | null
  readonly inputPassword: string | undefined
}

/**
 * One file through an Action's steps, in a fresh job worker; text
 * recognition goes through the renderer's Tesseract pool. Throws with a
 * readable message when the file fails.
 */
export async function processFile(
  host: EngineHost,
  action: Action,
  bytes: Uint8Array,
  info: FileInfo,
  progress: (text: string) => void
): Promise<{ bytes: Uint8Array; notes: readonly string[]; bates: number | null }> {
  let pool: OcrPool | null = null
  const hooks = {
    ocrStart: async (langs: readonly string[], pages: number) => {
      pool = await createOcrPool(langs, Math.max(1, Math.min(poolSize(), pages)))
      return pool.size
    },
    recognize: async (png: ArrayBuffer, deskew: boolean) => {
      if (!pool) throw new Error('Text recognition isn’t ready.')
      const r = await pool.recognize(new Uint8Array(png), { deskew })
      return { words: r.words, confidence: r.confidence, pdf: r.pdf.slice().buffer, skew: r.skew }
    },
    ocrEnd: async () => {
      await pool?.terminate()
      pool = null
    },
    fontBytes: async (ref: Parameters<typeof fontBytes>[0]) => (await fontBytes(ref))?.slice().buffer,
    progress
  }
  try {
    const r = await host.runJob((api) =>
      api.runSteps(
        bytes.slice().buffer,
        info.inputPassword,
        action.steps,
        { fileName: info.fileName, date: info.date, passwords: info.passwords, bates: info.bates },
        Comlink.proxy(hooks)
      )
    )
    if (!r.ok) throw new Error(r.error.message)
    return { bytes: new Uint8Array(r.value.bytes), notes: r.value.notes, bates: r.value.bates }
  } finally {
    await (pool as OcrPool | null)?.terminate()
  }
}

/**
 * Runs an Action over files (M18, D-041): one file at a time, each in a
 * fresh job worker (text recognition through the renderer's Tesseract
 * pool), outputs written by main into the chosen folder, a failure logged
 * and the rest going on; papertidy-batch-log.txt at the end.
 */
export async function runAction(host: EngineHost, plan: RunPlan): Promise<readonly BatchOutcome[]> {
  const { action } = plan
  useRun.setState({
    running: true,
    cancelling: false,
    finished: null,
    rows: plan.inputs.map((f, i) => ({
      name: f.handle.name,
      where: f.where,
      status: plan.skip.has(i) ? 'skipped' : 'waiting',
      detail: plan.skip.has(i) ? 'Its output already exists' : ''
    }))
  })
  const order = plan.inputs.map((f, i) => ({ f, i })).filter(({ i }) => !plan.skip.has(i))
  const batch: BatchInput[] = order.map(({ f }) => ({
    name: f.handle.name,
    where: f.where,
    read: async () => new Uint8Array(await window.papertidy.files.read(f.handle.id))
  }))
  const date = today()
  let bates: number | null = null
  const started = new Date()
  const outcomes = await runBatch(
    batch,
    {
      process: async (bytes, input, k) => {
        const row = order[k]?.i ?? k
        const r = await processFile(
          host,
          action,
          bytes,
          { fileName: input.name, date, passwords: plan.passwords, bates, inputPassword: plan.inputPassword },
          (text) => {
            patch(row, { detail: text })
          }
        )
        bates = r.bates
        return { bytes: r.bytes, notes: [...r.notes] }
      },
      write: async (name, bytes) => {
        const w = await window.papertidy.batch.write(plan.folder.id, name, bytes.slice().buffer, plan.replace)
        if (!w.ok) throw new Error(w.message)
        return w.name
      },
      onStart: (k) => {
        patch(order[k]?.i ?? k, { status: 'working', detail: 'Starting…' })
      },
      onDone: (k, o) => {
        patch(
          order[k]?.i ?? k,
          o.ok ? { status: 'done', detail: o.output ?? '' } : { status: 'failed', detail: o.error ?? '' }
        )
      },
      cancelled: () => useRun.getState().cancelling
    },
    { pattern: plan.pattern, action: action.name, date }
  )
  const skipped = plan.inputs.length - order.length
  const log = batchLog(outcomes, {
    action: action.name,
    steps: action.steps.map(stepLabel),
    started,
    total: order.length
  })
  await window.papertidy.batch.writeLog(
    plan.folder.id,
    skipped > 0 ? `${log}\nSkipped (output already there): ${skipped}\n` : log
  )
  // Files a Cancel left out.
  useRun.setState((s) => ({
    rows: s.rows.map((r) =>
      r.status === 'waiting' ? { ...r, status: 'skipped', detail: 'Not run (cancelled)' } : r
    )
  }))
  useRun.setState({
    running: false,
    cancelling: false,
    finished: {
      done: outcomes.filter((o) => o.ok).length,
      failed: outcomes.filter((o) => !o.ok).length,
      skipped: plan.inputs.length - outcomes.length
    }
  })
  return outcomes
}
