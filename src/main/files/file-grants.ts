import { randomUUID } from 'node:crypto'
import { basename, resolve } from 'node:path'
import type { FileHandle } from '@shared/ipc'
import { samePath } from '../stores/recent-files'

/**
 * The set of files the renderer may read or save. Paths only enter through
 * main-side sources (dialogs, argv, drag-drop, recent list), so a compromised
 * renderer can't read arbitrary files by naming them.
 */
export class FileGrants {
  private readonly byId = new Map<string, FileHandle>()

  grant(path: string): FileHandle {
    const abs = resolve(path)
    for (const h of this.byId.values()) {
      if (samePath(h.path, abs)) return h
    }
    const handle: FileHandle = { id: randomUUID(), path: abs, name: basename(abs) }
    this.byId.set(handle.id, handle)
    return handle
  }

  get(id: string): FileHandle | undefined {
    return this.byId.get(id)
  }

  /** True when `path` is a file PaperTidy was given (opened, or chosen as an input): never an output (rule 1). */
  has(path: string): boolean {
    const abs = resolve(path)
    for (const h of this.byId.values()) if (samePath(h.path, abs)) return true
    return false
  }
}
