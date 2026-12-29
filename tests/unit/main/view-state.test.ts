import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { beforeEach, describe, expect, it } from 'vitest'
import type { SavedView } from '../../../src/shared/ipc'
import {
  VIEW_STATE_LIMIT,
  ViewStateStore,
  sanitizeSavedView,
  viewKey
} from '../../../src/main/stores/view-state-store'

let dir: string
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'papertidy-viewstate-'))
})

const view = (page: number): SavedView => ({
  page,
  zoom: 1.5,
  zoomMode: 'custom',
  mode: 'continuous',
  coverPage: true,
  savedAt: 0
})

describe('ViewStateStore', () => {
  it('remembers per file across instances (case-insensitive on Windows/macOS)', async () => {
    const a = new ViewStateStore(dir)
    await a.load()
    await a.set(join(dir, 'Doc.pdf'), view(42))
    const b = new ViewStateStore(dir)
    await b.load()
    expect(b.get(join(dir, 'Doc.pdf'))).toMatchObject({ page: 42, zoom: 1.5, mode: 'continuous' })
    if (process.platform !== 'linux') expect(b.get(join(dir, 'doc.PDF'))?.page).toBe(42)
  })

  it(`keeps only the newest ${VIEW_STATE_LIMIT} files`, async () => {
    const s = new ViewStateStore(dir)
    await s.load()
    for (let i = 0; i < VIEW_STATE_LIMIT + 5; i++) void s.set(join(dir, `f${i}.pdf`), view(i), i)
    await s.set(join(dir, 'last.pdf'), view(1), 10_000)
    const stored = JSON.parse(readFileSync(join(dir, 'view-state.json'), 'utf8')) as Record<string, unknown>
    expect(Object.keys(stored)).toHaveLength(VIEW_STATE_LIMIT)
    expect(s.get(join(dir, 'f0.pdf'))).toBeNull()
    expect(s.get(join(dir, 'last.pdf'))?.page).toBe(1)
  })

  it('drops invalid entries and survives a corrupt file', async () => {
    writeFileSync(
      join(dir, 'view-state.json'),
      JSON.stringify({ [viewKey(join(dir, 'ok.pdf'))]: view(3), bad: { page: -1 }, worse: 'x' })
    )
    const s = new ViewStateStore(dir)
    await s.load()
    expect(s.get(join(dir, 'ok.pdf'))?.page).toBe(3)
    writeFileSync(join(dir, 'view-state.json'), '{nope')
    const t = new ViewStateStore(dir)
    await t.load()
    expect(t.get(join(dir, 'ok.pdf'))).toBeNull()
  })
})

describe('sanitizeSavedView', () => {
  it('rejects out-of-range or unknown values', () => {
    expect(sanitizeSavedView({ ...view(1), zoom: 99 })).toBeNull()
    expect(sanitizeSavedView({ ...view(1), mode: 'scroll' })).toBeNull()
    expect(sanitizeSavedView({ ...view(1), zoomMode: 'auto' })).toBeNull()
    expect(sanitizeSavedView({ ...view(1.7) })?.page).toBe(1)
  })
})
