import { toast } from 'sonner'
import { create } from 'zustand'
import { outputName, stepLabel, type Action } from '@shared/automation/actions'
import { numberedName, today } from '@shared/automation/batch'
import type { FileHandle } from '@shared/ipc'
import type { EngineHost } from '../../engine-host/engine-host'
import { processFile, type RunPlan } from './run-batch'

/** One line of the watch log. */
export interface WatchLine {
  readonly time: string
  readonly name: string
  readonly ok: boolean
  readonly detail: string
}

export interface WatchConfig {
  readonly action: Action
  readonly folder: { readonly id: string; readonly name: string }
  readonly output: { readonly id: string; readonly name: string }
  readonly pattern: string
  readonly includeExisting: boolean
  readonly inputPassword: string | undefined
  /** The Security step's passwords: in memory while the watch runs, never saved. */
  readonly passwords: RunPlan['passwords']
}

interface WatchState {
  readonly open: boolean
  readonly active: WatchConfig | null
  /** The file being worked on, and how many wait. */
  readonly working: string | null
  readonly waiting: number
  readonly log: readonly WatchLine[]
}

export const useWatch = create<WatchState>(() => ({
  open: false,
  active: null,
  working: null,
  waiting: 0,
  log: []
}))

/** At most this many lines kept on screen (the log file keeps all of them). */
const MAX_LINES = 500

let unsubscribe: (() => void) | null = null
let queue: { readonly handle: FileHandle; readonly where: string }[] = []
let draining = false
let count = 0
let bates: number | null = null
let logText = ''

const clock = (): string => new Date().toLocaleTimeString()

function note(cfg: WatchConfig, line: Omit<WatchLine, 'time'>, where: string): void {
  const full = { ...line, time: clock() }
  useWatch.setState((s) => ({ log: [full, ...s.log].slice(0, MAX_LINES) }))
  logText += `${new Date().toISOString()}  ${line.ok ? 'OK    ' : 'FAILED'}  ${where}${
    line.ok ? ` → ${line.detail}` : `: ${line.detail}`
  }\n`
  void window.papertidy.batch.writeLog(cfg.output.id, logText, 'watch')
}

/** The first of name, name (2), … that isn't in the output folder yet. */
async function freeName(outputId: string, name: string): Promise<string | null> {
  const candidates = [name, ...Array.from({ length: 49 }, (_, i) => numberedName(name, i + 2))]
  const taken = new Set(
    (await window.papertidy.batch.existing(outputId, candidates)).map((n) => n.toLowerCase())
  )
  return candidates.find((c) => !taken.has(c.toLowerCase())) ?? null
}

async function drain(host: EngineHost): Promise<void> {
  if (draining) return
  draining = true
  try {
    for (let next = queue.shift(); next; next = queue.shift()) {
      const cfg = useWatch.getState().active
      if (!cfg) break
      const file = next
      useWatch.setState({ working: file.handle.name, waiting: queue.length })
      count++
      try {
        const bytes = new Uint8Array(await window.papertidy.files.read(file.handle.id))
        const date = today()
        const r = await processFile(
          host,
          cfg.action,
          bytes,
          {
            fileName: file.handle.name,
            date,
            passwords: cfg.passwords,
            bates,
            inputPassword: cfg.inputPassword
          },
          () => undefined
        )
        bates = r.bates
        const wanted = outputName(cfg.pattern, {
          name: file.handle.name,
          n: count,
          date,
          action: cfg.action.name
        })
        const name = await freeName(cfg.output.id, wanted)
        if (!name) throw new Error(`${wanted} and its numbered copies already exist.`)
        const w = await window.papertidy.batch.write(cfg.output.id, name, r.bytes.slice().buffer, false)
        if (!w.ok) throw new Error(w.message)
        note(cfg, { name: file.handle.name, ok: true, detail: w.name }, file.where)
      } catch (err) {
        const detail = err instanceof Error ? err.message : String(err)
        note(cfg, { name: file.handle.name, ok: false, detail }, file.where)
        toast.error(`Watch folder: ${file.handle.name} failed`, { description: detail })
      }
    }
  } finally {
    draining = false
    useWatch.setState({ working: null, waiting: queue.length })
  }
}

/**
 * The watch folder (M18, D-041): while PaperTidy is open, each PDF that lands in
 * the watched folder and stops changing runs through the Action, one at a
 * time, into the output folder; papertidy-watch-log.txt there records each file.
 */
export const watchFolder = {
  open(): void {
    useWatch.setState({ open: true })
  },
  close(): void {
    useWatch.setState({ open: false })
  },
  async start(host: EngineHost, cfg: WatchConfig): Promise<boolean> {
    await watchFolder.stop()
    queue = []
    count = 0
    bates = null
    logText = `PaperTidy watch folder: ${cfg.action.name}\nSteps: ${cfg.action.steps.map(stepLabel).join(' → ')}\nWatching: ${cfg.folder.name}\n\n`
    unsubscribe = window.papertidy.watch.onFile((f) => {
      queue.push(f)
      useWatch.setState({ waiting: queue.length })
      void drain(host)
    })
    useWatch.setState({ active: cfg, log: [] })
    const r = await window.papertidy.watch.start(cfg.folder.id, cfg.output.id, cfg.includeExisting)
    if (!r.ok) {
      unsubscribe()
      unsubscribe = null
      useWatch.setState({ active: null })
      toast.error(r.message)
      return false
    }
    return true
  },
  async stop(): Promise<void> {
    unsubscribe?.()
    unsubscribe = null
    queue = []
    useWatch.setState({ active: null, waiting: 0 })
    await window.papertidy.watch.stop()
  }
}
