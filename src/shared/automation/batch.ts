// Batch runs (M18, D-041): an Action over many files, one at a time. A file
// that fails is logged and the batch goes on. Shared by the app (pages in a
// job worker, files through main) and the CLI; the work itself is injected.

import { outputName } from './actions'

export interface BatchInput {
  /** The file's name (shown and used for {name}); unique within the batch is not required. */
  readonly name: string
  /** Where it is, for the log (a path, or the name). */
  readonly where: string
  readonly read: () => Promise<Uint8Array>
}

export interface BatchOutcome {
  readonly name: string
  readonly where: string
  readonly ok: boolean
  /** The file written (its name), when it worked. */
  readonly output: string | null
  /** Why it failed. */
  readonly error: string | null
  /** Things worth knowing that didn't stop it ("every page already had text"). */
  readonly notes: readonly string[]
  readonly ms: number
}

export interface BatchWork {
  /** Runs the steps; throws (an Error with a readable message) on failure. */
  process(
    bytes: Uint8Array,
    input: BatchInput,
    index: number
  ): Promise<{ bytes: Uint8Array; notes: string[] }>
  /** Writes an output; returns the name written (it may differ when one is taken). */
  write(name: string, bytes: Uint8Array): Promise<string>
  onStart?(index: number): void
  onDone?(index: number, outcome: BatchOutcome): void
  /** Checked before each file: true stops the batch (the files left are not run). */
  cancelled?(): boolean
}

export interface BatchNaming {
  readonly pattern: string
  readonly action: string
  /** YYYY-MM-DD. */
  readonly date: string
}

export function today(d = new Date()): string {
  const p = (n: number): string => String(n).padStart(2, '0')
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`
}

/** "{name} (2).pdf" when "{name}.pdf" is taken in this batch. */
/** "a.pdf" → "a (2).pdf". */
export const numberedName = (name: string, k: number): string => name.replace(/\.pdf$/i, ` (${k}).pdf`)

function unique(name: string, taken: Set<string>): string {
  let out = name
  for (let k = 2; taken.has(out.toLowerCase()); k++) out = numberedName(name, k)
  taken.add(out.toLowerCase())
  return out
}

const message = (err: unknown): string => (err instanceof Error ? err.message : String(err))

/** Every input's output name, in order, as the run will use them (so existing files can be checked first). */
export function plannedNames(inputs: readonly Pick<BatchInput, 'name'>[], naming: BatchNaming): string[] {
  const taken = new Set<string>()
  return inputs.map((input, i) =>
    unique(
      outputName(naming.pattern, { name: input.name, n: i + 1, date: naming.date, action: naming.action }),
      taken
    )
  )
}

/** Runs every input; one failing doesn't stop the rest. */
export async function runBatch(
  inputs: readonly BatchInput[],
  work: BatchWork,
  naming: BatchNaming
): Promise<BatchOutcome[]> {
  const outcomes: BatchOutcome[] = []
  const names = plannedNames(inputs, naming)
  for (const [i, input] of inputs.entries()) {
    if (work.cancelled?.()) break
    work.onStart?.(i)
    const t = Date.now()
    let outcome: BatchOutcome
    try {
      const bytes = await input.read()
      const done = await work.process(bytes, input, i)
      const written = await work.write(names[i] ?? input.name, done.bytes)
      outcome = {
        name: input.name,
        where: input.where,
        ok: true,
        output: written,
        error: null,
        notes: done.notes,
        ms: Date.now() - t
      }
    } catch (err) {
      outcome = {
        name: input.name,
        where: input.where,
        ok: false,
        output: null,
        error: message(err),
        notes: [],
        ms: Date.now() - t
      }
    }
    outcomes.push(outcome)
    work.onDone?.(i, outcome)
  }
  return outcomes
}

/** The log written beside the outputs. */
export function batchLog(
  outcomes: readonly BatchOutcome[],
  meta: {
    readonly action: string
    readonly steps: readonly string[]
    readonly started: Date
    readonly total: number
  }
): string {
  const failed = outcomes.filter((o) => !o.ok)
  const lines = [
    `PaperTidy batch: ${meta.action}`,
    `Started: ${meta.started.toISOString()}`,
    `Steps: ${meta.steps.join(' → ')}`,
    `Files: ${meta.total}; done: ${outcomes.length - failed.length}; failed: ${failed.length}${
      outcomes.length < meta.total ? `; not run (cancelled): ${meta.total - outcomes.length}` : ''
    }`,
    ''
  ]
  for (const o of outcomes) {
    lines.push(o.ok ? `OK      ${o.where} → ${o.output ?? ''}` : `FAILED  ${o.where}: ${o.error ?? ''}`)
    for (const n of o.notes) lines.push(`        ${n}`)
  }
  return `${lines.join('\n')}\n`
}

/** True when `output` would be one of the inputs (rule 1: originals are never written). */
export function overwritesInput(
  outputPath: string,
  inputPaths: readonly string[],
  caseInsensitive: boolean
): boolean {
  const norm = (p: string): string => {
    const s = p.replace(/\\/g, '/').replace(/\/+$/, '')
    return caseInsensitive ? s.toLowerCase() : s
  }
  const out = norm(outputPath)
  return inputPaths.some((p) => norm(p) === out)
}
