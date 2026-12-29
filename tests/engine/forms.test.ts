import { beforeAll, describe, expect, it } from 'vitest'
import { Engine, type MupdfModule } from '../../src/engine/engine'
import { loadMupdf } from '../../src/engine/core/load-mupdf'
import type { EngineResult, FieldInfo } from '../../src/shared/engine-types'
import { fixture } from '../support/fixtures'
import { slack } from '../support/timing'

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

const byName = (fields: readonly FieldInfo[], name: string, nth = 0): FieldInfo => {
  const f = fields.filter((x) => x.name === name)[nth]
  if (!f) throw new Error(`no field ${name}`)
  return f
}

describe('form model (M6)', () => {
  it('reads every field type with its value, options and flags', () => {
    const fields = expectOk(opened('forms').pageFields('d', 0))
    expect(fields.map((f) => f.kind).sort()).toEqual(
      [
        'button',
        'checkbox',
        'combo',
        'list',
        'radio',
        'radio',
        'signature',
        'text',
        'text',
        'text',
        'text'
      ].sort()
    )
    expect(byName(fields, 'name')).toMatchObject({
      kind: 'text',
      value: 'Ada Lovelace',
      fontSize: 12,
      readOnly: false
    })
    expect(byName(fields, 'notes')).toMatchObject({ multiline: true, value: 'Line one\nLine two' })
    expect(byName(fields, 'zip')).toMatchObject({ comb: true, maxLen: 8 })
    expect(byName(fields, 'short')).toMatchObject({ maxLen: 5, comb: false })
    expect(byName(fields, 'color')).toMatchObject({
      kind: 'combo',
      value: 'Green',
      options: [
        { label: 'Red', value: 'Red' },
        { label: 'Green', value: 'Green' },
        { label: 'Blue', value: 'Blue' }
      ]
    })
    expect(byName(fields, 'fruits')).toMatchObject({ kind: 'list', multiSelect: true, values: [] })
    expect(byName(fields, 'agree')).toMatchObject({
      kind: 'checkbox',
      value: 'Off',
      onValue: 'Yes',
      checked: false
    })
    expect(byName(fields, 'size', 0)).toMatchObject({ kind: 'radio', onValue: 'Small', checked: false })
    expect(byName(fields, 'size', 1)).toMatchObject({ kind: 'radio', onValue: 'Large' })
    const rect = byName(fields, 'name').rect
    expect(rect.map((v) => Math.round(v))).toEqual([72, 120, 300, 140])
  })

  it('flags, custom on-values and tab order by rows across pages', () => {
    const e = opened('formsExtra')
    const p0 = expectOk(e.pageFields('d', 0))
    expect(byName(p0, 'name')).toMatchObject({ required: true, readOnly: false })
    expect(byName(p0, 'id')).toMatchObject({ readOnly: true, value: 'X-1' })
    expect(byName(p0, 'subscribe')).toMatchObject({ onValue: 'Subscribed', checked: false })
    expect(byName(expectOk(e.pageFields('d', 1)), 'country')).toMatchObject({ kind: 'combo', editable: true })
    const order = expectOk(e.formIndex('d')).map((f) => f.name)
    expect(order).toEqual(fixture('formsExtra').expect?.['tabOrder'])
  })

  it('form info: scripts and XFA', () => {
    expect(expectOk(opened('forms').formInfo('d'))).toEqual({ fields: 10, scripts: false, xfa: 'none' })
    expect(expectOk(opened('formsExtra').formInfo('d'))).toMatchObject({ scripts: true, xfa: 'none' })
    expect(expectOk(opened('xfaHybrid').formInfo('d'))).toMatchObject({ fields: 1, xfa: 'hybrid' })
    expect(expectOk(opened('xfaPure').formInfo('d'))).toMatchObject({ fields: 0, xfa: 'pure' })
    expect(expectOk(opened('simple').formInfo('d'))).toEqual({ fields: 0, scripts: false, xfa: 'none' })
  })

  it('documents without fields cost nothing to index', () => {
    const e = opened('pages1500')
    const t = performance.now()
    expect(expectOk(e.formIndex('d'))).toEqual([])
    expect(performance.now() - t).toBeLessThan(200 * slack)
  })
})
