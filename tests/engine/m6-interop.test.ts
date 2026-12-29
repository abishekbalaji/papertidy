import { beforeAll, describe, expect, it } from 'vitest'
import { Engine, type MupdfModule } from '../../src/engine/engine'
import { loadMupdf } from '../../src/engine/core/load-mupdf'
import type { EditCommand, EngineResult, FieldInfo } from '../../src/shared/engine-types'
import { fixture } from '../support/fixtures'
import { saveForInterop } from '../spikes/helpers'

let mupdf: MupdfModule
beforeAll(async () => {
  mupdf = await loadMupdf()
  mupdf.setLog(null)
})

function expectOk<T>(r: EngineResult<T>): T {
  if (!r.ok) throw new Error(`expected ok, got ${r.error.code}: ${r.error.detail ?? ''}`)
  return r.value
}

/**
 * The files for the owner's interop check (Acrobat, Preview, Chrome):
 * m6-filled.pdf (every field type filled), m6-flattened.pdf (the same,
 * flattened), and m6-designed.pdf from tests/engine/design.test.ts.
 */
describe('M6 interop: the all-fields form, filled', () => {
  it('fills every field type, saves, and reopens with the values and appearances', () => {
    const e = new Engine(mupdf)
    expectOk(e.open('d', fixture('forms').bytes()))
    const fields = expectOk(e.pageFields('d', 0))
    const id = (name: string, nth = 0): number => {
      const f: FieldInfo | undefined = fields.filter((x) => x.name === name)[nth]
      if (!f) throw new Error(name)
      return f.id
    }
    const commands: EditCommand[] = [
      { kind: 'setFieldValue', page: 0, id: id('name'), value: 'Grace Hopper' },
      { kind: 'setFieldValue', page: 0, id: id('notes'), value: 'First line\nSecond line' },
      { kind: 'setFieldValue', page: 0, id: id('zip'), value: '12345678' },
      { kind: 'setFieldValue', page: 0, id: id('short'), value: 'abcde' },
      { kind: 'toggleField', page: 0, id: id('agree') },
      { kind: 'toggleField', page: 0, id: id('size', 1) },
      { kind: 'setFieldValue', page: 0, id: id('color'), value: 'Blue' },
      { kind: 'setFieldValue', page: 0, id: id('fruits'), value: ['Apple', 'Cherry'] }
    ]
    for (const c of commands) expectOk(e.apply('d', c))
    // The first save after opening is incremental (D-022), as Ctrl+S would do.
    const saved = expectOk(e.save('d', 'incremental'))
    expect(saved.mode).toBe('incremental')
    saveForInterop('m6-filled.pdf', saved.bytes)

    const doc = new mupdf.PDFDocument(saved.bytes)
    const widgets = doc.loadPage(0).getWidgets()
    const value = (name: string): string => widgets.find((w) => w.getName() === name)?.getValue() ?? ''
    expect(value('name')).toBe('Grace Hopper')
    expect(value('notes')).toBe('First line\nSecond line')
    expect(value('zip')).toBe('12345678')
    expect(value('agree')).toBe('Yes')
    expect(value('size')).toBe('Large')
    expect(value('color')).toBe('Blue')
    const fruits = widgets
      .find((w) => w.getName() === 'fruits')
      ?.getObject()
      .get('V')
    expect(fruits?.toString()).toBe('[(Apple)(Cherry)]')
    // Rule 2: every widget carries its appearance; viewers don't need to rebuild them.
    for (const w of widgets) expect(w.getObject().get('AP', 'N').isNull(), w.getName()).toBe(false)
    expect(doc.getTrailer().get('Root', 'AcroForm', 'NeedAppearances').toString()).not.toBe('true')

    // The same, flattened (what Document > Flatten Form Fields writes).
    const flat = new mupdf.PDFDocument(saved.bytes)
    flat.bake(false, true)
    const flatBytes = flat.saveToBuffer('garbage=1,compress').asUint8Array().slice()
    saveForInterop('m6-flattened.pdf', flatBytes)
    const reopened = new mupdf.PDFDocument(flatBytes)
    expect(reopened.loadPage(0).getWidgets()).toHaveLength(0)
    expect(reopened.loadPage(0).toStructuredText('').asText()).toContain('Grace Hopper')
  })
})
