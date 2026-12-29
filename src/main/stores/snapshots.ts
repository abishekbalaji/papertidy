import { randomUUID } from 'node:crypto'
import { promises as fsp, rmSync } from 'node:fs'
import { join } from 'node:path'

/** True while a process with this id runs (signal 0 only checks). */
function pidAlive(pid: number): boolean {
  try {
    process.kill(pid, 0)
    return true
  } catch (err) {
    // EPERM: it exists but isn't ours to signal.
    return (err as NodeJS.ErrnoException).code === 'EPERM'
  }
}

/**
 * Full copies of a document taken before a destructive operation (redaction
 * apply, OCR, compress, flatten), so undo can restore them (the project guide:
 * Undo/redo). They are copies of the user's files, so they live only in this
 * run's temp folder: deleted when their document closes, at quit, and, for
 * runs that crashed, at the next start.
 */
export class SnapshotStore {
  private readonly dir: string
  private readonly ids = new Set<string>()

  constructor(
    private readonly root: string,
    pid: number = process.pid
  ) {
    this.dir = join(root, String(pid))
  }

  async create(bytes: Uint8Array): Promise<string> {
    await fsp.mkdir(this.dir, { recursive: true })
    const id = randomUUID()
    await fsp.writeFile(this.path(id), bytes, { mode: 0o600, flag: 'wx' })
    this.ids.add(id)
    return id
  }

  /** Only ids this store handed out; anything else is refused (no path from the renderer). */
  async read(id: string): Promise<Buffer<ArrayBuffer>> {
    if (!this.ids.has(id)) throw new Error('Unknown snapshot')
    return fsp.readFile(this.path(id))
  }

  async remove(id: string): Promise<void> {
    if (!this.ids.delete(id)) return
    await fsp.rm(this.path(id), { force: true })
  }

  count(): number {
    return this.ids.size
  }

  /** At quit: synchronous, because the process is about to exit. */
  clearSync(): void {
    this.ids.clear()
    rmSync(this.dir, { recursive: true, force: true })
  }

  /** Removes folders left by runs that are no longer alive (crashes). */
  async sweepStale(isAlive: (pid: number) => boolean = pidAlive): Promise<number> {
    const entries = await fsp.readdir(this.root).catch(() => [] as string[])
    let removed = 0
    for (const name of entries) {
      const pid = Number(name)
      if (!Number.isInteger(pid) || pid <= 0 || join(this.root, name) === this.dir || isAlive(pid)) continue
      await fsp.rm(join(this.root, name), { recursive: true, force: true })
      removed++
    }
    return removed
  }

  private path(id: string): string {
    return join(this.dir, `${id}.pdf`)
  }
}
