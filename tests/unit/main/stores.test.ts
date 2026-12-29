import { mkdtempSync, readdirSync, readFileSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { beforeEach, describe, expect, it } from 'vitest'
import { FileGrants } from '../../../src/main/files/file-grants'
import { pushRecent, RecentFilesStore } from '../../../src/main/stores/recent-files'
import {
  DEFAULT_SETTINGS,
  sanitizeSettings,
  sanitizeToolDefaults,
  SettingsStore
} from '../../../src/main/stores/settings-store'

let dir: string
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'papertidy-stores-'))
})

describe('settings', () => {
  it('uses defaults when there is no file', async () => {
    expect(await new SettingsStore(dir).load()).toEqual(DEFAULT_SETTINGS)
    expect(DEFAULT_SETTINGS.keepBackupOnSave).toBe(true)
  })

  it('persists updates across instances', async () => {
    const a = new SettingsStore(dir)
    await a.load()
    await a.update({ theme: 'dark', keepBackupOnSave: false })
    const b = new SettingsStore(dir)
    expect(await b.load()).toMatchObject({ theme: 'dark', keepBackupOnSave: false })
  })

  it('moves a corrupt file aside and falls back to defaults', async () => {
    writeFileSync(join(dir, 'settings.json'), '{ not json')
    expect(await new SettingsStore(dir).load()).toEqual(DEFAULT_SETTINGS)
    expect(readdirSync(dir).some((f) => f.startsWith('settings.json.corrupt-'))).toBe(true)
  })

  it('drops unknown keys and invalid values', () => {
    const s = sanitizeSettings({ theme: 'neon', renderCacheMB: -5, keepBackupOnSave: 'yes', evil: 1 })
    expect(s).toEqual(DEFAULT_SETTINGS)
    expect(sanitizeSettings({ renderCacheMB: 1024 }).renderCacheMB).toBe(1024)
  })

  it('annotation author: the OS user name by default; trimmed, at most 100 characters', async () => {
    const store = new SettingsStore(dir, 'alice')
    expect((await store.load()).annotationAuthor).toBe('alice')
    expect((await store.update({ annotationAuthor: '  Bob  ' })).annotationAuthor).toBe('Bob')
    expect((await store.update({ annotationAuthor: 'x'.repeat(300) })).annotationAuthor).toHaveLength(100)
    expect(sanitizeSettings({ annotationAuthor: 7 }).annotationAuthor).toBe(DEFAULT_SETTINGS.annotationAuthor)
  })

  it('tool defaults: only well-formed colours, widths and fonts survive', () => {
    const base = DEFAULT_SETTINGS.annotationTools
    const t = sanitizeToolDefaults(
      {
        colors: { pen: [1, 0, 0], bad: [2, 0, 0], '../x': [0, 0, 0], text: [] },
        widths: { pen: 4, rect: 1000 },
        fills: { rect: [], ellipse: [0, 0, 1] },
        textFont: 'Comic',
        textSize: 24
      },
      base
    )
    expect(t).toEqual({
      colors: { pen: [1, 0, 0] },
      widths: { pen: 4 },
      fills: { rect: [], ellipse: [0, 0, 1] },
      textFont: 'Helv',
      textSize: 24
    })
    expect(sanitizeToolDefaults('nope', base)).toEqual(base)
  })

  it('recovery interval: 30 s by default, 5–600 s accepted', () => {
    expect(DEFAULT_SETTINGS.recoveryIntervalSec).toBe(30)
    expect(sanitizeSettings({ recoveryIntervalSec: 5 }).recoveryIntervalSec).toBe(5)
    expect(sanitizeSettings({ recoveryIntervalSec: 600 }).recoveryIntervalSec).toBe(600)
    for (const bad of [4, 601, 30.5, '30', null]) {
      expect(sanitizeSettings({ recoveryIntervalSec: bad }).recoveryIntervalSec).toBe(30)
    }
  })

  it('rejects invalid patches without losing current values', async () => {
    const store = new SettingsStore(dir)
    await store.load()
    await store.update({ theme: 'light' })
    // A patch from the renderer is untrusted.
    const after = await store.update({ theme: 'bogus' } as unknown as { theme: 'light' })
    expect(after.theme).toBe('light')
    expect(JSON.parse(readFileSync(join(dir, 'settings.json'), 'utf8'))).toMatchObject({ theme: 'light' })
  })
})

describe('recent files', () => {
  it('moves re-opened files to the front, dedupes, and trims', () => {
    let list = pushRecent([], '/a.pdf', 3, 1, 'linux')
    list = pushRecent(list, '/b.pdf', 3, 2, 'linux')
    list = pushRecent(list, '/c.pdf', 3, 3, 'linux')
    list = pushRecent(list, '/a.pdf', 3, 4, 'linux')
    list = pushRecent(list, '/d.pdf', 3, 5, 'linux')
    expect(list.map((r) => r.name)).toEqual(['d.pdf', 'a.pdf', 'c.pdf'])
  })

  it('dedupes case-insensitively on Windows but not Linux', () => {
    const win = pushRecent(pushRecent([], 'C:\\Docs\\A.pdf', 5, 1, 'win32'), 'c:\\docs\\a.pdf', 5, 2, 'win32')
    expect(win).toHaveLength(1)
    const linux = pushRecent(pushRecent([], '/docs/A.pdf', 5, 1, 'linux'), '/docs/a.pdf', 5, 2, 'linux')
    expect(linux).toHaveLength(2)
  })

  it('persists and ignores malformed entries', async () => {
    writeFileSync(
      join(dir, 'recent.json'),
      JSON.stringify([{ path: 1 }, { path: '/x.pdf', name: 'x.pdf', openedAt: 1 }])
    )
    const store = new RecentFilesStore(dir)
    expect(await store.load()).toHaveLength(1)
    await store.add(join(dir, 'y.pdf'), 10)
    expect(await new RecentFilesStore(dir).load()).toHaveLength(2)
  })
})

describe('file grants', () => {
  it('returns the same handle for the same path', () => {
    const g = new FileGrants()
    const a = g.grant(join(dir, 'a.pdf'))
    expect(g.grant(join(dir, '.', 'a.pdf')).id).toBe(a.id)
    expect(a.path).toBe(resolve(dir, 'a.pdf'))
    expect(g.get(a.id)).toEqual(a)
    expect(g.get('made-up-id')).toBeUndefined()
  })
})
