import { appendFileSync, mkdirSync, renameSync, rmSync, statSync } from 'node:fs'
import { join } from 'node:path'

export type LogLevel = 'info' | 'warn' | 'error'

export interface LoggerOptions {
  /** Rotate when the file passes this size. */
  readonly maxBytes?: number
  /** Older files kept: papertidy.1.log, papertidy.2.log… */
  readonly keep?: number
  /** At most this many lines a minute; the rest are counted and noted. */
  readonly perMinute?: number
  readonly now?: () => Date
}

/** Longest message kept; the rest is cut. */
const MAX_MESSAGE = 4000

/**
 * Hides anything written as a password ("password: x", "openPassword=x",
 * `"password":"x"`), in case one reaches a message. PaperTidy never logs
 * passwords on purpose.
 */
export function scrub(text: string): string {
  return text.replace(
    /(\b[a-z]*password\b["']?\s*[:=]\s*)("[^"]*"|'[^']*'|[^\s,;}]+)/gi,
    (_m, key: string) => `${key}***`
  )
}

/**
 * PaperTidy's log (M19, D-042): `userData/logs/papertidy.log`, plain text, local
 * only (rule 7). Errors and warnings from main, the renderer's console and
 * crashed processes, and a line at startup. Never document text, file
 * contents or passwords. Writes are synchronous so a line lands before a
 * crash; rotation keeps it small.
 */
export class Logger {
  readonly file: string
  private readonly maxBytes: number
  private readonly keep: number
  private readonly perMinute: number
  private readonly now: () => Date
  private minute = -1
  private lines = 0
  private dropped = 0
  private failed = false

  constructor(
    readonly dir: string,
    opts: LoggerOptions = {}
  ) {
    this.file = join(dir, 'papertidy.log')
    this.maxBytes = opts.maxBytes ?? 2_000_000
    this.keep = opts.keep ?? 2
    this.perMinute = opts.perMinute ?? 300
    this.now = opts.now ?? (() => new Date())
  }

  write(level: LogLevel, source: string, message: string): void {
    if (this.failed) return
    const now = this.now()
    const minute = Math.floor(now.getTime() / 60_000)
    if (minute !== this.minute) {
      if (this.dropped > 0) this.append(now, 'warn', 'log', `${this.dropped} lines dropped (too many)`)
      this.minute = minute
      this.lines = 0
      this.dropped = 0
    }
    if (++this.lines > this.perMinute) {
      this.dropped++
      return
    }
    const text = message.length > MAX_MESSAGE ? `${message.slice(0, MAX_MESSAGE)}… (cut)` : message
    this.append(now, level, source, scrub(text))
  }

  info(source: string, message: string): void {
    this.write('info', source, message)
  }
  warn(source: string, message: string): void {
    this.write('warn', source, message)
  }
  error(source: string, message: string): void {
    this.write('error', source, message)
  }

  private append(now: Date, level: LogLevel, source: string, message: string): void {
    try {
      mkdirSync(this.dir, { recursive: true })
      this.rotate()
      const lines = message.replace(/\r\n?/g, '\n').split('\n')
      const head = `${now.toISOString()} ${level.toUpperCase().padEnd(5)} [${source}] `
      appendFileSync(this.file, `${head}${lines.join(`\n${' '.repeat(head.length)}`)}\n`)
    } catch {
      // A log that can't be written must never break PaperTidy.
      this.failed = true
    }
  }

  private rotate(): void {
    let size: number
    try {
      size = statSync(this.file).size
    } catch {
      return
    }
    if (size < this.maxBytes) return
    const old = (k: number): string => join(this.dir, `papertidy.${k}.log`)
    rmSync(old(this.keep), { force: true })
    for (let k = this.keep - 1; k >= 1; k--) {
      try {
        renameSync(old(k), old(k + 1))
      } catch {
        // Not there yet.
      }
    }
    renameSync(this.file, old(1))
  }
}

/** An error's message and stack, for the log. */
export function describeError(err: unknown): string {
  if (err instanceof Error) return err.stack ?? `${err.name}: ${err.message}`
  return typeof err === 'string' ? err : JSON.stringify(err)
}
