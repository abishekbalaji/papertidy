import { describe, expect, it } from 'vitest'
import {
  fromFdf,
  fromJson,
  fromXfdf,
  readFormData,
  toFdf,
  toJson,
  toXfdf,
  type FormEntry
} from '../../../src/shared/document/form-data'

const entries: FormEntry[] = [
  { name: 'name', value: 'Grace (Brewster) Hopper \\ back' },
  { name: 'notes', value: 'Line one\nLine two' },
  { name: 'address.city', value: 'Zürich — Straße' },
  { name: 'address.zip', value: '8001' },
  { name: 'agree', value: 'Yes', state: true },
  { name: 'size', value: 'Large Size', state: true },
  { name: 'fruits', value: ['Apple', 'Cherry'] }
]
const plain = (list: readonly FormEntry[]) => list.map((e) => ({ name: e.name, value: e.value }))

describe('form data files (M6)', () => {
  it('JSON round trip', () => {
    const text = toJson(entries, 'form.pdf')
    expect(JSON.parse(text)).toMatchObject({ format: 'papertidy-form-data', version: 1, source: 'form.pdf' })
    expect(plain(fromJson(text))).toEqual(plain(entries))
    expect(() => fromJson('{')).toThrow('This isn’t valid JSON.')
    expect(() => fromJson('{"x": 1}')).toThrow('no "fields"')
    expect(fromJson('{"fields": {"n": 5, "b": true, "bad": {"x": 1}}}')).toEqual([
      { name: 'n', value: '5' },
      { name: 'b', value: 'true' }
    ])
  })

  it('XFDF round trip, nested by name parts', () => {
    const xml = toXfdf(entries, 'form.pdf')
    expect(xml).toContain('<field name="address">')
    expect(xml).toContain('<field name="city">')
    expect(plain(fromXfdf(xml))).toEqual(plain(entries))
    expect(() => fromXfdf('<html/>')).toThrow('This isn’t an XFDF file.')
  })

  it('FDF round trip: escapes, UTF-16 strings, names for button states, arrays', () => {
    const fdf = toFdf(entries, 'form.pdf')
    // ASCII only.
    expect(Array.from(fdf).every((c) => c.charCodeAt(0) < 0x80)).toBe(true)
    expect(fdf).toContain('/V /Yes')
    expect(fdf).toContain('/V /Large#20Size')
    expect(fdf).toContain('/T (name) /V (Grace \\(Brewster\\) Hopper \\\\ back)')
    expect(fromFdf(new TextEncoder().encode(fdf))).toEqual(entries)
  })

  it('reads FDF as Acrobat writes it: nested Kids, references, octal escapes, binary comment', () => {
    const src = [
      '%FDF-1.2',
      '%âãÏÓ',
      '1 0 obj',
      '<</FDF<</Fields[<</T(address)/Kids[<</T(city)/V(Caf\\351)>><</T(zip)/V 2 0 R>>]>>',
      '<</T(agree)/V/Off>><</T(multi)/V[(a)(b)]>><</T(hex)/V<FEFF00480069>>>]/F(form.pdf)/ID[<AB><CD>]>>/Type/Catalog>>',
      'endobj',
      'trailer',
      '<</Root 1 0 R>>',
      '%%EOF'
    ].join('\r\n')
    const bytes = Uint8Array.from(src, (c) => c.charCodeAt(0))
    expect(fromFdf(bytes)).toEqual([
      { name: 'address.city', value: 'Café' },
      { name: 'agree', value: 'Off', state: true },
      { name: 'multi', value: ['a', 'b'] },
      { name: 'hex', value: 'Hi' }
    ])
    expect(() => fromFdf(new TextEncoder().encode('%PDF-1.4 nothing'))).toThrow('This isn’t an FDF file.')
    expect(() => fromFdf(new TextEncoder().encode('%FDF-1.2\n1 0 obj << /FDF << /Fields ['))).toThrow()
  })

  it('picks the reader by name or content', () => {
    const json = new TextEncoder().encode(toJson([{ name: 'a', value: 'b' }], 'x.pdf'))
    expect(readFormData('data.txt', json)).toEqual([{ name: 'a', value: 'b' }])
    const xfdf = new TextEncoder().encode(toXfdf([{ name: 'a', value: 'b' }], 'x.pdf'))
    expect(readFormData('data.xml', xfdf)).toEqual([{ name: 'a', value: 'b' }])
  })
})
