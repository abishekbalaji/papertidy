import { beforeAll, describe, expect, it } from 'vitest'
import { Engine, type MupdfModule } from '../../src/engine/engine'
import { loadMupdf } from '../../src/engine/core/load-mupdf'
import type { EngineResult, FieldInfo, NewFieldKind } from '../../src/shared/engine-types'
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

function opened(name: string): Engine {
  const e = new Engine(mupdf)
  expectOk(e.open('d', fixture(name).bytes()))
  return e
}

const fields = (e: Engine, page = 0): FieldInfo[] => expectOk(e.pageFields('d', page))
const add = (
  e: Engine,
  field: NewFieldKind,
  rect: readonly [number, number, number, number],
  group: number | null = null
): number => {
  const r = expectOk(e.apply('d', { kind: 'addField', page: 0, field, rect, group }))
  const id = r.created?.[0]
  if (id === undefined) throw new Error('no field created')
  return id
}

/** A document with one field of each kind, made with the designer. */
function designed(): { e: Engine; ids: Record<string, number> } {
  const e = opened('simple')
  const ids = {
    text: add(e, 'text', [72, 300, 300, 322]),
    check: add(e, 'checkbox', [72, 340, 86, 354]),
    radio1: add(e, 'radio', [72, 370, 86, 384]),
    combo: add(e, 'combo', [72, 420, 232, 442]),
    sign: add(e, 'signature', [72, 470, 272, 520])
  }
  const radio2 = add(e, 'radio', [120, 370, 134, 384], ids.radio1)
  return { e, ids: { ...ids, radio2 } }
}

describe('form designer (M6)', () => {
  it('adds every kind of field with a free name; a radio button joins a group; one undo step each', () => {
    const { e } = designed()
    expect(fields(e).map((f) => `${f.kind}:${f.name}`)).toEqual([
      'text:Text 1',
      'checkbox:Check Box 1',
      'radio:Radio Group 1',
      'combo:Dropdown 1',
      'signature:Signature 1',
      'radio:Radio Group 1'
    ])
    expect(
      fields(e)
        .filter((f) => f.kind === 'radio')
        .map((f) => f.onValue)
    ).toEqual(['Choice 1', 'Choice 2'])
    expect(expectOk(e.editState('d')).undoLabel).toBe('Add Field')
    // A second text field gets the next name.
    add(e, 'text', [320, 300, 500, 322])
    expect(fields(e).at(-1)?.name).toBe('Text 2')
    expectOk(e.undo('d'))
    expect(fields(e)).toHaveLength(6)
  })

  it('the new fields fill, and survive saving with appearances', () => {
    const { e, ids } = designed()
    expectOk(e.apply('d', { kind: 'setFieldValue', page: 0, id: ids['text'] ?? 0, value: 'Typed' }))
    expectOk(e.apply('d', { kind: 'toggleField', page: 0, id: ids['check'] ?? 0 }))
    expectOk(e.apply('d', { kind: 'toggleField', page: 0, id: ids['radio2'] ?? 0 }))
    expectOk(e.apply('d', { kind: 'setFieldValue', page: 0, id: ids['combo'] ?? 0, value: 'Choice 2' }))
    const bytes = expectOk(e.save('d', 'full')).bytes
    saveForInterop('m6-designed.pdf', bytes)
    const doc = new mupdf.PDFDocument(bytes)
    const ws = doc.loadPage(0).getWidgets()
    expect(ws.map((w) => `${w.getName()}=${w.getValue()}`)).toEqual([
      'Text 1=Typed',
      'Check Box 1=Yes',
      'Radio Group 1=Choice 2',
      'Dropdown 1=Choice 2',
      'Signature 1=',
      'Radio Group 1=Choice 2'
    ])
    for (const w of ws) expect(w.getObject().get('AP', 'N').isNull(), w.getName()).toBe(false)
    expect(doc.getTrailer().get('Root', 'AcroForm', 'Fields').length).toBe(5)
  })

  it('properties: name, required, font size, options, default value, export value', () => {
    const { e, ids } = designed()
    const set = (id: number, props: Record<string, unknown>) =>
      e.apply('d', { kind: 'setFieldProps', page: 0, id, props })
    expectOk(set(ids['text'] ?? 0, { name: 'Full name', required: true, fontSize: 14, defaultValue: 'Anon' }))
    const text = fields(e).find((f) => f.id === ids['text'])
    expect(text).toMatchObject({ name: 'Full name', required: true, fontSize: 14, value: 'Anon' })
    expect(expectOk(e.editState('d')).undoLabel).toBe('Change Field')
    expect(set(ids['check'] ?? 0, { name: 'Full name' })).toMatchObject({
      ok: false,
      error: { code: 'NAME_TAKEN' }
    })
    expect(set(ids['check'] ?? 0, { name: 'a.b' })).toMatchObject({ ok: false, error: { code: 'BAD_NAME' } })
    expectOk(set(ids['combo'] ?? 0, { options: ['Small', 'Medium', 'Large'] }))
    expect(
      fields(e)
        .find((f) => f.id === ids['combo'])
        ?.options.map((o) => o.label)
    ).toEqual(['Small', 'Medium', 'Large'])
    expectOk(set(ids['radio1'] ?? 0, { exportValue: 'Basic' }))
    expect(fields(e).find((f) => f.id === ids['radio1'])?.onValue).toBe('Basic')
    expectOk(e.apply('d', { kind: 'toggleField', page: 0, id: ids['radio1'] ?? 0 }))
    expect(fields(e).find((f) => f.id === ids['radio1'])?.value).toBe('Basic')
    // A rename reaches every widget of the group.
    expectOk(set(ids['radio2'] ?? 0, { name: 'Plan' }))
    expect(
      fields(e)
        .filter((f) => f.kind === 'radio')
        .map((f) => f.name)
    ).toEqual(['Plan', 'Plan'])
  })

  it('deleting fields: a group keeps its other buttons; the last one takes the group along', () => {
    const { e, ids } = designed()
    expectOk(e.apply('d', { kind: 'deleteFields', page: 0, ids: [ids['radio1'] ?? 0, ids['text'] ?? 0] }))
    expect(fields(e).map((f) => f.name)).toEqual([
      'Check Box 1',
      'Dropdown 1',
      'Signature 1',
      'Radio Group 1'
    ])
    expectOk(e.apply('d', { kind: 'deleteFields', page: 0, ids: [ids['radio2'] ?? 0] }))
    const doc = new mupdf.PDFDocument(expectOk(e.save('d', 'full')).bytes)
    const names: string[] = []
    doc
      .getTrailer()
      .get('Root', 'AcroForm', 'Fields')
      .forEach((f) => names.push(f.get('T').asString()))
    expect(names).toEqual(['Check Box 1', 'Dropdown 1', 'Signature 1'])
    expectOk(e.undo('d'))
    expectOk(e.undo('d'))
    expect(fields(e)).toHaveLength(6)
  })
})
