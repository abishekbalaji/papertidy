import { promises as fsp } from 'node:fs'
import { join, resolve } from 'node:path'
import type { SavedView } from '@shared/ipc'
import { writeFileAtomic } from '../files/atomic-write'

export const VIEW_STATE_LIMIT = 500

const MODES = ['single', 'continuous', 'spread']
const ZOOM_MODES = ['custom', 'fit-width', 'fit-page']

/** Validates an entry from disk or from the (untrusted) renderer. */
export function sanitizeSavedView(raw: unknown): SavedView | null {
  if (raw === null || typeof raw !== 'object') return null
  const r = raw as Record<string, unknown>
  const num = (v: unknown, min: number, max: number): number | null =>
    typeof v === 'number' && Number.isFinite(v) && v >= min && v <= max ? v : null
  const page = num(r['page'], 0, 1_000_000)
  const zoom = num(r['zoom'], 0.1, 16)
  if (page === null || zoom === null) return null
  if (typeof r['mode'] !== 'string' || !MODES.includes(r['mode'])) return null
  if (typeof r['zoomMode'] !== 'string' || !ZOOM_MODES.includes(r['zoomMode'])) return null
  return {
    page: Math.floor(page),
    zoom,
    zoomMode: r['zoomMode'] as SavedView['zoomMode'],
    mode: r['mode'] as SavedView['mode'],
    coverPage: r['coverPage'] === true,
    savedAt: num(r['savedAt'], 0, Number.MAX_SAFE_INTEGER) ?? 0
  }
}

/** Normalizes a path to a key: case-insensitive except on Linux. */
export function viewKey(path: string, platform: NodeJS.Platform = process.platform): string {
  const abs = resolve(path)
  return platform === 'linux' ? abs : abs.toLowerCase()
}

/** Last page / zoom / layout per file, as JSON in userData, capped at 500 files. */
export class ViewStateStore {
  private entries: Record<string, SavedView> = {}
  private readonly file: string
  private writing: Promise<void> = Promise.resolve()

  constructor(userDataDir: string) {
    this.file = join(userDataDir, 'view-state.json')
  }

  async load(): Promise<void> {
    try {
      const parsed: unknown = JSON.parse(await fsp.readFile(this.file, 'utf8'))
      const out: Record<string, SavedView> = {}
      if (parsed && typeof parsed === 'object') {
        for (const [k, v] of Object.entries(parsed as Record<string, unknown>)) {
          const s = sanitizeSavedView(v)
          if (s) out[k] = s
        }
      }
      this.entries = out
    } catch {
      this.entries = {}
    }
  }

  get(path: string): SavedView | null {
    return this.entries[viewKey(path)] ?? null
  }

  /** Stores an entry (keeping the newest 500) and writes the file. */
  set(path: string, view: SavedView, now = Date.now()): Promise<void> {
    this.entries[viewKey(path)] = { ...view, savedAt: now }
    const keys = Object.keys(this.entries)
    if (keys.length > VIEW_STATE_LIMIT) {
      const oldest = keys.sort((a, b) => (this.entries[a]?.savedAt ?? 0) - (this.entries[b]?.savedAt ?? 0))
      const drop = new Set(oldest.slice(0, keys.length - VIEW_STATE_LIMIT))
      this.entries = Object.fromEntries(Object.entries(this.entries).filter(([key]) => !drop.has(key)))
    }
    // Serialize writes so a slow disk can't reorder them.
    this.writing = this.writing
      .catch(() => undefined)
      .then(() =>
        writeFileAtomic(this.file, Buffer.from(JSON.stringify(this.entries)), { keepBackup: false })
      )
      .then(() => undefined)
    return this.writing
  }
}
