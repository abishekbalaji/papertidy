import { describe, expect, it } from 'vitest'
import { XmlError, childrenNamed, escapeXml, parseXml } from '../../../src/shared/util/xml'

describe('parseXml (XFDF subset)', () => {
  it('reads elements, attributes, text, CDATA and entities; skips the declaration and comments', () => {
    const doc = parseXml(
      `<?xml version="1.0" encoding="UTF-8"?>
<!-- made elsewhere -->
<xfdf xmlns="http://ns.adobe.com/xfdf/" xml:space="preserve">
  <annots>
    <text page="0" rect="1,2,3,4" title='A &amp; B'><contents>Line 1&#10;Line &lt;2&gt; &#x263A;</contents></text>
    <square page="1" rect="0,0,10,10"/>
    <freetext page="0"><contents><![CDATA[a < b & c]]></contents></freetext>
  </annots>
</xfdf>`
    )
    expect(doc.name).toBe('xfdf')
    expect(doc.attrs['xmlns']).toBe('http://ns.adobe.com/xfdf/')
    const [annots] = childrenNamed(doc, 'annots')
    const [text, square, freetext] = annots?.children ?? []
    expect(text?.attrs).toEqual({ page: '0', rect: '1,2,3,4', title: 'A & B' })
    expect(text?.children[0]?.text).toBe('Line 1\nLine <2> ☺')
    expect(square).toMatchObject({ name: 'square', children: [], text: '' })
    expect(freetext?.children[0]?.text).toBe('a < b & c')
  })

  it('refuses DTDs and unknown entities (no entity expansion, no external entities)', () => {
    expect(() => parseXml('<!DOCTYPE x [<!ENTITY a "aaaa">]><x>&a;</x>')).toThrow(XmlError)
    expect(() => parseXml('<!DOCTYPE x SYSTEM "file:///etc/passwd"><x/>')).toThrow(
      'Document type declarations'
    )
    expect(() => parseXml('<x>&nbsp;</x>')).toThrow('Unknown entity')
  })

  it('refuses malformed input with a readable message', () => {
    for (const bad of [
      '',
      'just text',
      '<a>',
      '<a></b>',
      '<a x=1/>',
      '<a x="1" x="2"/>',
      '<a/><b/>',
      '<a>&</a>',
      '<a><!-- open',
      '<a><![CDATA[ open'
    ]) {
      expect(() => parseXml(bad), bad).toThrow(XmlError)
    }
  })

  it('stops deeply nested input', () => {
    const deep = '<a>'.repeat(500) + '</a>'.repeat(500)
    expect(() => parseXml(deep)).toThrow('nested too deeply')
  })

  it('escapeXml round-trips through parseXml, dropping characters XML can’t hold', () => {
    const s = 'Tom & "Jerry" <3 \'quote\'\u0001 ☺'
    expect(parseXml(`<a b="${escapeXml(s)}">${escapeXml(s)}</a>`)).toMatchObject({
      attrs: { b: 'Tom & "Jerry" <3 \'quote\' ☺' },
      text: 'Tom & "Jerry" <3 \'quote\' ☺'
    })
  })
})
