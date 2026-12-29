import { promises as fsp } from 'node:fs'
import { join } from 'node:path'
import {
  UI_SCALES,
  type AnnotationToolDefaults,
  type Settings,
  type SettingsPatch,
  type ThemeSetting
} from '@shared/ipc'
import { writeFileAtomic } from '../files/atomic-write'
import { DEFAULT_PRESETS, sanitizePresets } from '@shared/redaction/redact-patterns'
import { sanitizeOcrLanguages } from '@shared/text/ocr'
import { DEFAULT_OPTIMIZE_SETTINGS, sanitizeOptimizeSettings } from '@shared/convert/optimize'
import { sanitizeShortcuts } from '@shared/shortcuts'

export const DEFAULT_SETTINGS: Settings = {
  keepBackupOnSave: true,
  renderCacheMB: 512,
  theme: 'system',
  recentFilesLimit: 20,
  recoveryIntervalSec: 30,
  annotationAuthor: '',
  annotationTools: { colors: {}, widths: {}, fills: {}, textFont: 'Helv', textSize: 14 },
  encryptSignatures: true,
  flattenSignaturesOnSave: true,
  redactionPresets: DEFAULT_PRESETS,
  ocrLanguages: ['eng'],
  optimize: DEFAULT_OPTIMIZE_SETTINGS,
  shortcuts: {},
  uiScale: 1
}

const TOOL_KEY = /^[a-z]{2,16}$/

/** Tool defaults from disk or the renderer: only well-formed entries survive. */
export function sanitizeToolDefaults(raw: unknown, base: AnnotationToolDefaults): AnnotationToolDefaults {
  if (raw === null || typeof raw !== 'object') return base
  const r = raw as Record<string, unknown>
  const color = (v: unknown): number[] | null =>
    Array.isArray(v) &&
    [0, 1, 3, 4].includes(v.length) &&
    v.every((n) => typeof n === 'number' && n >= 0 && n <= 1)
      ? (v as number[])
      : null
  const record = <T>(v: unknown, ok: (x: unknown) => T | null): Record<string, T> => {
    const out: Record<string, T> = {}
    if (v === null || typeof v !== 'object') return out
    for (const [k, x] of Object.entries(v as Record<string, unknown>)) {
      const good = TOOL_KEY.test(k) ? ok(x) : null
      if (good !== null) out[k] = good
    }
    return out
  }
  const nonEmpty = (v: unknown): number[] | null => {
    const c = color(v)
    return c && c.length > 0 ? c : null
  }
  return {
    colors: record(r['colors'], nonEmpty),
    widths: record(r['widths'], (x) => (typeof x === 'number' && x >= 0 && x <= 72 ? x : null)),
    fills: record(r['fills'], color),
    textFont: ['Helv', 'TiRo', 'Cour'].includes(r['textFont'] as string)
      ? (r['textFont'] as string)
      : base.textFont,
    textSize:
      typeof r['textSize'] === 'number' && r['textSize'] >= 4 && r['textSize'] <= 144
        ? r['textSize']
        : base.textSize
  }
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
    annotationTools: sanitizeToolDefaults(r['annotationTools'], base.annotationTools),
    encryptSignatures: pick('encryptSignatures', (v): v is boolean => typeof v === 'boolean'),
    flattenSignaturesOnSave: pick('flattenSignaturesOnSave', (v): v is boolean => typeof v === 'boolean'),
    redactionPresets: sanitizePresets(r['redactionPresets']) ?? base.redactionPresets,
    ocrLanguages: sanitizeOcrLanguages(r['ocrLanguages']) ?? base.ocrLanguages,
    optimize: sanitizeOptimizeSettings(r['optimize']) ?? base.optimize,
    shortcuts: sanitizeShortcuts(r['shortcuts']) ?? base.shortcuts,
    uiScale: pick('uiScale', (v): v is number => (UI_SCALES as readonly unknown[]).includes(v)),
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
