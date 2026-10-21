import { promises as fsp } from 'node:fs'
import { join } from 'node:path'
import type { Settings, SettingsPatch, ThemeSetting } from '@shared/ipc'
import { writeFileAtomic } from './atomic-write'

export const DEFAULT_SETTINGS: Settings = {
  keepBackupOnSave: true,
  renderCacheMB: 512,
  theme: 'system',
  recentFilesLimit: 20,
  recoveryIntervalSec: 30,
  annotationAuthor: ''
}

const THEMES: readonly ThemeSetting[] = ['system', 'light', 'dark']

/**
 * Keeps only known keys with valid values; anything else falls back to the
 * default. Used for both the file on disk and patches from the renderer.
 */
export function sanitizeSettings(raw: unknown, base: Settings = DEFAULT_SETTINGS): Settings {
  const r = raw !== null && typeof raw === 'object' ? (raw as Record<string, unknown>) : {}
  const pick = <K extends keyof Settings>(key: K, valid: (v: unknown) => v is Settings[K]): Settings[K] => {
    const v = r[key]
    return valid(v) ? v : base[key]
  }
  return {
    keepBackupOnSave: pick('keepBackupOnSave', (v): v is boolean => typeof v === 'boolean'),
    renderCacheMB: pick(
      'renderCacheMB',
      (v): v is number => typeof v === 'number' && Number.isInteger(v) && v >= 64 && v <= 8192
    ),
    theme: pick('theme', (v): v is ThemeSetting => THEMES.includes(v as ThemeSetting)),
    recentFilesLimit: pick(
      'recentFilesLimit',
      (v): v is number => typeof v === 'number' && Number.isInteger(v) && v >= 0 && v <= 100
    ),
    recoveryIntervalSec: pick(
      'recoveryIntervalSec',
      (v): v is number => typeof v === 'number' && Number.isInteger(v) && v >= 5 && v <= 600
    ),
    annotationAuthor: (() => {
      const v = r['annotationAuthor']
      return typeof v === 'string' ? v.trim().slice(0, 100) : base.annotationAuthor
    })()
  }
}

/** Settings as JSON in `userData/settings.json`, written atomically. */
export class SettingsStore {
  private current: Settings
  private readonly file: string
  /** Defaults for this machine: the author starts as the OS user name. */
  private readonly defaults: Settings

  constructor(userDataDir: string, defaultAuthor = '') {
    this.file = join(userDataDir, 'settings.json')
    this.defaults = { ...DEFAULT_SETTINGS, annotationAuthor: defaultAuthor.slice(0, 100) }
    this.current = this.defaults
  }

  /** Loads from disk. A corrupt file is moved aside and defaults are used. */
  async load(): Promise<Settings> {
    let text: string
    try {
      text = await fsp.readFile(this.file, 'utf8')
    } catch {
      this.current = this.defaults
      return this.current
    }
    try {
      this.current = sanitizeSettings(JSON.parse(text), this.defaults)
    } catch {
      await fsp.rename(this.file, `${this.file}.corrupt-${Date.now()}`).catch(() => undefined)
      this.current = this.defaults
    }
    return this.current
  }

  get(): Settings {
    return this.current
  }

  async update(patch: SettingsPatch): Promise<Settings> {
    this.current = sanitizeSettings({ ...this.current, ...patch }, this.current)
    await writeFileAtomic(this.file, Buffer.from(JSON.stringify(this.current, null, 2)), {
      keepBackup: false
    })
    return this.current
  }
}
