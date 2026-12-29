import { beforeAll, describe, expect, it } from 'vitest'
import { Engine, type MupdfModule } from '../../src/engine/engine'
import { loadMupdf } from '../../src/engine/core/load-mupdf'
import type { EngineResult, FieldInfo } from '../../src/shared/engine-types'
import { fixture } from '../support/fixtures'
import { countInRect, renderRgb } from '../spikes/helpers'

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

const field = (e: Engine, name: string, page = 0, nth = 0): FieldInfo => {
  const f = expectOk(e.pageFields('d', page)).filter((x) => x.name === name)[nth]
  if (!f) throw new Error(`no field ${name}`)
  return f
}

const fill = (e: Engine, name: string, value: string | string[], page = 0) =>
  e.apply('d', { kind: 'setFieldValue', page, id: field(e, name, page).id, value })

/** Pixels in the field's box matching `pred`, from a fresh render of the saved document. */
function pixels(e: Engine, f: FieldInfo, pred: (r: number, g: number, b: number) => boolean): number {
  const doc = new mupdf.PDFDocument(expectOk(e.save('d', 'full')).bytes)
  return countInRect(renderRgb(mupdf, doc.loadPage(f.page)), f.rect, pred).hits
}
const dark = (r: number, g: number, b: number): boolean => r + g + b < 300

describe('filling fields (M6)', () => {
  it('text: one undo step; the appearance shows the value; it survives saving', () => {
    const e = opened('forms')
    const f = field(e, 'name')
    const before = pixels(e, f, dark)
    const r = expectOk(fill(e, 'name', 'Grace Brewster Murray Hopper'))
    expect(r.state.undoLabel).toBe('Fill Field')
    expect(r.change).toEqual({ pages: [0], text: false })
    expect(field(e, 'name').value).toBe('Grace Brewster Murray Hopper')
    expect(pixels(e, f, dark)).toBeGreaterThan(before)
    const re = new Engine(mupdf)
    expectOk(re.open('x', expectOk(e.save('d', 'full')).bytes))
    expect(expectOk(re.pageFields('x', 0)).find((x) => x.name === 'name')?.value).toBe(
      'Grace Brewster Murray Hopper'
    )
    expectOk(e.undo('d'))
    expect(field(e, 'name').value).toBe('Ada Lovelace')
  })

  it('max length cuts the text; read-only fields refuse', () => {
    const e = opened('forms')
    expectOk(fill(e, 'short', 'toolongvalue'))
    expect(field(e, 'short').value).toBe('toolo')
    expectOk(fill(e, 'zip', '1234567890'))
    expect(field(e, 'zip').value).toBe('12345678')
    const x = opened('formsExtra')
    expect(fill(x, 'id', 'changed')).toMatchObject({ ok: false, error: { code: 'FIELD_READ_ONLY' } })
    expect(x.editState('d')).toMatchObject({ ok: true, value: { canUndo: false } })
  })

  it('choices: only the field’s options, unless it takes typed text', () => {
    const e = opened('forms')
    expectOk(fill(e, 'color', 'Blue'))
    expect(field(e, 'color').value).toBe('Blue')
    expect(fill(e, 'color', 'Purple')).toMatchObject({ ok: false, error: { code: 'BAD_VALUE' } })
    const x = opened('formsExtra')
    expectOk(fill(x, 'country', 'Narnia', 1))
    expect(field(x, 'country', 1).value).toBe('Narnia')
  })

  it('a multi-select list keeps several choices and shows them highlighted', () => {
    const e = opened('formsExtra')
    const f = field(e, 'colors')
    const blueish = (r: number, g: number, b: number): boolean => b > 180 && r < 180 && r > 120
    expect(pixels(e, f, blueish)).toBe(0)
    expectOk(fill(e, 'colors', ['Red', 'Blue']))
    expect(field(e, 'colors').values).toEqual(['Red', 'Blue'])
    // Two highlighted lines.
    const tinted = pixels(e, f, blueish)
    expect(tinted).toBeGreaterThan(500)
    expectOk(fill(e, 'colors', ['Cyan']))
    expect(field(e, 'colors').values).toEqual(['Cyan'])
    expect(pixels(e, f, blueish)).toBeLessThan(tinted)
    // Several values in a single-choice field are refused.
    const s = opened('forms')
    expectOk(fill(s, 'fruits', ['Apple', 'Cherry']))
    expect(fill(s, 'color', ['Red', 'Blue'])).toMatchObject({ ok: false, error: { code: 'BAD_VALUE' } })
  })

  it('check boxes toggle; radio buttons turn on and stay on', () => {
    const e = opened('forms')
    const toggle = (name: string, nth = 0) =>
      expectOk(e.apply('d', { kind: 'toggleField', page: 0, id: field(e, name, 0, nth).id }))
    toggle('agree')
    expect(field(e, 'agree')).toMatchObject({ checked: true, value: 'Yes' })
    toggle('agree')
    expect(field(e, 'agree')).toMatchObject({ checked: false, value: 'Off' })
    toggle('size', 1)
    expect([field(e, 'size', 0, 0).checked, field(e, 'size', 0, 1).checked]).toEqual([false, true])
    toggle('size', 1)
    expect(field(e, 'size', 0, 1).checked).toBe(true)
    toggle('size', 0)
    expect([field(e, 'size', 0, 0).checked, field(e, 'size', 0, 1).checked]).toEqual([true, false])
    expect(field(e, 'size').value).toBe('Small')
    const x = opened('formsExtra')
    expectOk(x.apply('d', { kind: 'toggleField', page: 0, id: field(x, 'subscribe').id }))
    expect(field(x, 'subscribe')).toMatchObject({ checked: true, value: 'Subscribed' })
    expect(x.apply('d', { kind: 'toggleField', page: 0, id: field(x, 'name').id })).toMatchObject({
      ok: false
    })
  })

  it('a field shown on two pages: both pages change', () => {
    const e = opened('forms')
    // Duplicating the page puts a second widget of every field on page 2 (M5).
    expectOk(e.apply('d', { kind: 'duplicatePages', pages: [0] }))
    const r = expectOk(fill(e, 'name', 'Shared'))
    expect(r.change.pages).toEqual([0, 1])
    expect(field(e, 'name', 1).value).toBe('Shared')
  })

  it('scripts never run; a hybrid form loses its XFA part on the first change, and undo brings it back', () => {
    const e = opened('formsExtra')
    expectOk(fill(e, 'total', '42'))
    expect(field(e, 'total').value).toBe('42')
    const h = opened('xfaHybrid')
    expect(expectOk(h.formInfo('d')).xfa).toBe('hybrid')
    expectOk(fill(h, 'hybridName', 'Typed in PaperTidy'))
    expect(expectOk(h.formInfo('d')).xfa).toBe('none')
    expectOk(h.undo('d'))
    expect(expectOk(h.formInfo('d')).xfa).toBe('hybrid')
  })
})

describe('reset and flatten (M6)', () => {
  it('Reset Form clears every field (or sets its default) as one undo step', () => {
    const e = opened('forms')
    expectOk(fill(e, 'name', 'Changed'))
    expectOk(e.apply('d', { kind: 'toggleField', page: 0, id: field(e, 'agree').id }))
    const r = expectOk(e.apply('d', { kind: 'resetForm' }))
    expect(r.state.undoLabel).toBe('Reset Form')
    expect(r.change.pages).toEqual([0])
    // The fixture has no /DV: fields are cleared.
    expect(field(e, 'name').value).toBe('')
    expect(field(e, 'agree').checked).toBe(false)
    expect(field(e, 'color').value).toBe('')
    expectOk(e.undo('d'))
    expect(field(e, 'name').value).toBe('Changed')
    expect(field(e, 'agree').checked).toBe(true)
  })

  it('a push button with a ResetForm action resets; other actions never run', () => {
    const e = opened('forms')
    expect(field(e, 'reset').action).toBe('reset')
    expectOk(fill(e, 'name', 'Changed'))
    expectOk(e.apply('d', { kind: 'pressButton', page: 0, id: field(e, 'reset').id }))
    expect(field(e, 'name').value).toBe('')
    // Not a button with a reset action.
    expect(e.apply('d', { kind: 'pressButton', page: 0, id: field(e, 'name').id })).toMatchObject({
      ok: false,
      error: { code: 'BUTTON_ACTION' }
    })
  })

  it('flattening bakes the fields in: no fields left, and the page looks the same', () => {
    const e = opened('forms')
    expectOk(fill(e, 'name', 'Flattened value'))
    expectOk(e.apply('d', { kind: 'toggleField', page: 0, id: field(e, 'agree').id }))
    const filled = expectOk(e.save('d', 'full')).bytes
    // What the job does (job.worker flattenForm).
    const doc = new mupdf.PDFDocument(filled)
    doc.bake(false, true)
    const flat = new mupdf.PDFDocument(doc.saveToBuffer('garbage=1,compress').asUint8Array().slice())
    expect(flat.loadPage(0).getWidgets()).toHaveLength(0)
    expect(flat.getTrailer().get('Root', 'AcroForm').isNull()).toBe(true)
    expect(flat.loadPage(0).toStructuredText('').asText()).toContain('Flattened value')
    const a = renderRgb(mupdf, new mupdf.PDFDocument(filled).loadPage(0))
    const b = renderRgb(mupdf, flat.loadPage(0))
    let differ = 0
    for (let i = 0; i < a.px.length; i++) if (Math.abs((a.px[i] ?? 0) - (b.px[i] ?? 0)) > 30) differ++
    expect(differ).toBe(0)
  })
})

describe('form data (M6)', () => {
  it('values by full name, imported back as one undo step (read-only fields too)', () => {
    const e = opened('formsExtra')
    expectOk(fill(e, 'name', 'Ada'))
    expectOk(e.apply('d', { kind: 'toggleField', page: 0, id: field(e, 'subscribe').id }))
    expectOk(e.apply('d', { kind: 'toggleField', page: 0, id: field(e, 'plan', 0, 1).id }))
    expectOk(fill(e, 'colors', ['Green', 'Cyan']))
    const values = expectOk(e.formValues('d'))
    expect(values).toEqual(
      expect.arrayContaining([
        { name: 'name', value: 'Ada' },
        { name: 'id', value: 'X-1' },
        { name: 'subscribe', value: 'Subscribed', state: true },
        { name: 'plan', value: 'pro', state: true },
        { name: 'colors', value: ['Green', 'Cyan'] }
      ])
    )

    const x = opened('formsExtra')
    const r = expectOk(
      x.apply('d', {
        kind: 'importFormData',
        entries: [
          ...values.filter((v) => v.name !== 'id'),
          { name: 'id', value: 'Y-2' },
          { name: 'notes', value: 'From a file' },
          { name: 'nobody', value: 'ignored' }
        ]
      })
    )
    expect(r.state.undoLabel).toBe('Import Form Data')
    expect(r.change.pages).toEqual([0, 1])
    expect(field(x, 'name').value).toBe('Ada')
    expect(field(x, 'id').value).toBe('Y-2')
    expect(field(x, 'subscribe').checked).toBe(true)
    expect([field(x, 'plan', 0, 0).checked, field(x, 'plan', 0, 1).checked]).toEqual([false, true])
    expect(field(x, 'colors').values).toEqual(['Green', 'Cyan'])
    expect(field(x, 'notes', 1).value).toBe('From a file')
    expectOk(x.undo('d'))
    expect(field(x, 'name').value).toBe('')
    expect(field(x, 'subscribe').checked).toBe(false)
  })

  it('check boxes take Acrobat’s "Yes"/"On" for their one on-state; "Off" turns a radio group off', () => {
    const x = opened('formsExtra')
    expectOk(x.apply('d', { kind: 'toggleField', page: 0, id: field(x, 'plan', 0, 0).id }))
    expectOk(
      x.apply('d', {
        kind: 'importFormData',
        entries: [
          { name: 'subscribe', value: 'Yes', state: true },
          { name: 'plan', value: 'Off', state: true }
        ]
      })
    )
    expect(field(x, 'subscribe').checked).toBe(true)
    expect([field(x, 'plan', 0, 0).checked, field(x, 'plan', 0, 1).checked]).toEqual([false, false])
  })
})
