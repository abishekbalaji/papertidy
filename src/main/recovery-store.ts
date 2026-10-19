import { createHash } from 'node:crypto'
import { promises as fsp, rmSync } from 'node:fs'
import { basename, join } from 'node:path'
import type { RecoveryEntry } from '@shared/ipc'
import { writeFileAtomic } from './atomic-write'

interface Meta {
  readonly path: string
  readonly savedAt: number
}

const ID = /^[0-9a-f]{40}$/

/**
 * Crash recovery (M3): unsaved documents are written here periodically, one
 * entry per file (`<id>.pdf` + `<id>.json`, the JSON written last as the
 * commit marker). A clean quit removes this run's entries; after a crash
 * they are offered at the next start. Encrypted documents stay encrypted.
 */
export class RecoveryStore {
  /** Entries this run wrote or took over (restored): removed at a clean quit. */
  private readonly own = new Set<string>()

  constructor(private readonly dir: string) {}

  static idFor(path: string): string {
    return createHash('sha1').update(path.toLowerCase()).digest('hex')
  }

  async write(path: string, bytes: Uint8Array, now = Date.now()): Promise<void> {
    await fsp.mkdir(this.dir, { recursive: true })
    const id = RecoveryStore.idFor(path)
    this.own.add(id)
    await writeFileAtomic(this.pdf(id), bytes, { keepBackup: false })
    const meta: Meta = { path, savedAt: now }
    await writeFileAtomic(this.json(id), Buffer.from(JSON.stringify(meta)), { keepBackup: false })
  }

  async remove(path: string): Promise<void> {
    await this.discard(RecoveryStore.idFor(path))
  }

  async discard(id: string): Promise<void> {
    if (!ID.test(id)) return
    this.own.delete(id)
    // Marker first: a half-removed entry is never offered.
    await fsp.rm(this.json(id), { force: true })
    await fsp.rm(this.pdf(id), { force: true })
  }

  /** Entries on disk with a valid marker and their PDF present. */
  async list(): Promise<RecoveryEntry[]> {
    const names = await fsp.readdir(this.dir).catch(() => [] as string[])
    const out: RecoveryEntry[] = []
    for (const name of names) {
      const id = name.endsWith('.json') ? name.slice(0, -5) : ''
      if (!ID.test(id)) continue
      try {
        const meta = JSON.parse(await fsp.readFile(this.json(id), 'utf8')) as Partial<Meta>
        if (typeof meta.path !== 'string' || typeof meta.savedAt !== 'number') continue
        const stat = await fsp.stat(this.pdf(id))
        out.push({ id, path: meta.path, name: basename(meta.path), savedAt: meta.savedAt, size: stat.size })
      } catch {
        // Unreadable or incomplete entry: skip it.
      }
    }
    return out.sort((a, b) => b.savedAt - a.savedAt)
  }

  /** The entry's bytes; it now belongs to this run (removed at a clean quit, rewritten by autosave). */
  async take(id: string): Promise<{ path: string; bytes: Buffer<ArrayBuffer> } | null> {
    if (!ID.test(id)) return null
    try {
      const meta = JSON.parse(await fsp.readFile(this.json(id), 'utf8')) as Partial<Meta>
      if (typeof meta.path !== 'string') return null
      const bytes = await fsp.readFile(this.pdf(id))
      this.own.add(id)
      return { path: meta.path, bytes }
    } catch {
      return null
    }
  }

  /** Clean quit: this run's entries go; ones never acted on stay for next time. */
  clearOwnSync(): void {
    for (const id of this.own) {
      rmSync(this.json(id), { force: true })
      rmSync(this.pdf(id), { force: true })
    }
    this.own.clear()
  }

  private pdf(id: string): string {
    return join(this.dir, `${id}.pdf`)
  }

  private json(id: string): string {
    return join(this.dir, `${id}.json`)
  }
}
