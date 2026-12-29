import { beforeAll, describe, expect, it } from 'vitest'
import { Engine, type MupdfModule } from '../../src/engine/engine'
import { loadMupdf } from '../../src/engine/core/load-mupdf'
import type { EngineResult } from '../../src/shared/engine-types'
import { mayOpen } from '../../src/shared/document/structure'
import { saveForInterop } from '../spikes/helpers'
import { fixture } from '../support/fixtures'

let mupdf: MupdfModule
beforeAll(async () => {
  mupdf = await loadMupdf()
  mupdf.setLog(null)
})

function expectOk<T>(r: EngineResult<T>): T {
  if (!r.ok) throw new Error(`expected ok, got ${r.error.code}: ${r.error.detail ?? ''}`)
  return r.value
}

function opened(name: string): Engine {
  const e = new Engine(mupdf)
  expectOk(e.open('d', fixture(name).bytes()))
  return e
}

const text = (b: Uint8Array): string => new TextDecoder().decode(b)

describe('attachments (M16)', () => {
  it('lists document attachments with size and dates, and reads them byte for byte', () => {
    const e = opened('attachments')
    const list = expectOk(e.attachments('d'))
    expect(list.map((a) => [a.name, a.page, a.mime, a.size, a.embedded])).toEqual([
      ['data.csv', null, 'text/csv', 8, true],
      ['notes.txt', null, 'text/plain', 14, true]
    ])
    expect(list[0]?.modified).toBe('2026-01-01T00:00:00.000Z')
    const notes = list[1]
    if (!notes) throw new Error('notes')
    expect(text(expectOk(e.attachmentBytes('d', notes.ref)))).toBe('Attached notes')
    expect(e.attachmentBytes('d', { kind: 'document', key: 'nope' })).toMatchObject({ ok: false })
  })

  it('lists file attachment annotations with their page', () => {
    const e = opened('foreignAnnots')
    const list = expectOk(e.attachments('d'))
    const annot = list.find((a) => a.ref.kind === 'annotation')
    expect(annot?.page).toBe(0)
    if (!annot) throw new Error('annotation attachment')
    expect(expectOk(e.attachmentBytes('d', annot.ref)).length).toBeGreaterThan(0)
  })

  it('adds (a taken name gets a number) and removes, each one undo step; saved files keep them', () => {
    const e = opened('attachments')
    const bytes = new Uint8Array([0, 1, 2, 3, 255])
    const r = expectOk(
      e.apply('d', {
        kind: 'addAttachment',
        name: 'notes.txt',
        mime: 'text/plain',
        bytes,
        modified: Date.UTC(2026, 9, 1),
        at: Date.UTC(2026, 9, 29, 12)
      })
    )
    expect(r.state.undoLabel).toBe('Add Attachment')
    expect(r.change).toMatchObject({ pages: [], structure: true })
    const list = expectOk(e.attachments('d'))
    const added = list.find((a) => a.name === 'notes (2).txt')
    expect(added).toMatchObject({ size: 5, mime: 'text/plain', modified: '2026-10-01T00:00:00.000Z' })
    if (!added) throw new Error('added')
    expect([...expectOk(e.attachmentBytes('d', added.ref))]).toEqual([...bytes])

    expectOk(e.apply('d', { kind: 'removeAttachment', key: 'data.csv' }))
    expect(expectOk(e.attachments('d')).map((a) => a.name)).toEqual(['notes (2).txt', 'notes.txt'])
    const saved = expectOk(e.save('d', 'full')).bytes
    saveForInterop('m16-attachments.pdf', saved)
    const doc = new mupdf.PDFDocument(saved)
    expect(Object.keys(doc.getEmbeddedFiles()).sort()).toEqual(['notes (2).txt', 'notes.txt'])
    doc.destroy()

    expectOk(e.undo('d'))
    expectOk(e.undo('d'))
    expect(expectOk(e.attachments('d')).map((a) => a.name)).toEqual(['data.csv', 'notes.txt'])
    expect(e.apply('d', { kind: 'removeAttachment', key: 'missing' })).toMatchObject({ ok: false })
  })

  it('attachments survive moving pages (the catalog repair of M5)', () => {
    const e = opened('organizer')
    const before = expectOk(e.attachments('d')).map((a) => a.name)
    expect(before.length).toBeGreaterThan(0)
    expectOk(e.apply('d', { kind: 'movePages', pages: [0], to: 3 }))
    expect(expectOk(e.attachments('d')).map((a) => a.name)).toEqual(before)
  })

  it('which files may be opened with their default app: documents, pictures, audio and video only', () => {
    for (const ok of [
      'report.docx',
      'photo.JPG',
      'data.csv',
      'notes.txt',
      'slides.pptx',
      'clip.mp4',
      'scan.tiff'
    ])
      expect(mayOpen(ok)).toBe(true)
    for (const no of [
      // Programs and scripts
      'setup.exe',
      'run.BAT',
      'x.js',
      'script.ps1',
      'app.msi',
      'tool.sh',
      // What the old list of banned types missed
      'help.chm',
      'console.msc',
      'shell.scf',
      'app.jnlp',
      'package.msix',
      'installer.appinstaller',
      'fix.diagcab',
      'link.settingcontent-ms',
      'addin.xll',
      // Macro-enabled Office, pages a browser runs, archives
      'budget.xlsm',
      'letter.docm',
      'page.html',
      'image.svg',
      'archive.zip',
      'bundle.7z',
      // No usable extension
      'noext',
      'trailing.'
    ])
      expect(mayOpen(no), no).toBe(false)
  })
})
