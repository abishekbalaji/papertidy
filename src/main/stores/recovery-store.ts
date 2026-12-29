import { createHash } from 'node:crypto'
import { promises as fsp, rmSync } from 'node:fs'
import { basename, join } from 'node:path'
import type { RecoveryEntry } from '@shared/ipc'
import { writeFileAtomic } from '../files/atomic-write'

interface Meta {
  /** '' for a document that has no file yet (M5). */
  readonly path: string
  readonly savedAt: number
  /** The name shown for a document without a file. */
  readonly name?: string
}

/** Keys of documents without a file: the renderer's random ids. */
const UNTITLED_KEY = /^[A-Za-z0-9-]{1,64}$/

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

  /** A document that has no file yet (M5: extract, merge): kept by its key, shown by its name. */
  async writeUntitled(key: string, name: string, bytes: Uint8Array, now = Date.now()): Promise<void> {
    if (!UNTITLED_KEY.test(key)) throw new Error('bad recovery key')
    await fsp.mkdir(this.dir, { recursive: true })
    const id = RecoveryStore.idFor(`untitled:${key}`)
    this.own.add(id)
    await writeFileAtomic(this.pdf(id), bytes, { keepBackup: false })
    const meta: Meta = { path: '', name: cleanName(name), savedAt: now }
    await writeFileAtomic(this.json(id), Buffer.from(JSON.stringify(meta)), { keepBackup: false })
  }

  async removeUntitled(key: string): Promise<void> {
    if (UNTITLED_KEY.test(key)) await this.discard(RecoveryStore.idFor(`untitled:${key}`))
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
        const untitled = meta.path === ''
        const name = untitled ? cleanName(meta.name ?? '') : basename(meta.path)
        out.push({ id, path: meta.path, name, untitled, savedAt: meta.savedAt, size: stat.size })
      } catch {
        // Unreadable or incomplete entry: skip it.
      }
    }
    return out.sort((a, b) => b.savedAt - a.savedAt)
  }

  /** The entry's bytes; it now belongs to this run (removed at a clean quit, rewritten by autosave). */
  async take(id: string): Promise<{ path: string; name: string; bytes: Buffer<ArrayBuffer> } | null> {
    if (!ID.test(id)) return null
    try {
      const meta = JSON.parse(await fsp.readFile(this.json(id), 'utf8')) as Partial<Meta>
      if (typeof meta.path !== 'string') return null
      const bytes = await fsp.readFile(this.pdf(id))
      this.own.add(id)
      const name = meta.path === '' ? cleanName(meta.name ?? '') : basename(meta.path)
      return { path: meta.path, name, bytes }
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

/** A plain file name ending in .pdf, at most 120 characters. */
function cleanName(name: string): string {
  let clean = ''
  for (const ch of name) if (ch >= ' ' && !'/\\:*?"<>|'.includes(ch)) clean += ch
  clean = clean.trim().slice(0, 120)
  if (!clean) return 'Untitled.pdf'
  return clean.toLowerCase().endsWith('.pdf') ? clean : `${clean}.pdf`
}
