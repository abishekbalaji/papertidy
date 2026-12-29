import { beforeAll, describe, expect, it } from 'vitest'
import type { MupdfModule } from '../../src/engine/engine'
import { loadMupdf } from '../../src/engine/core/load-mupdf'
import { XfdfError, exportXfdf, importXfdf, readXfdf } from '../../src/engine/annotations/xfdf'
import { parseXml } from '../../src/shared/util/xml'
import { fixture } from '../support/fixtures'

let mupdf: MupdfModule
beforeAll(async () => {
  mupdf = await loadMupdf()
  mupdf.setLog(null)
})

const open = (name: string) => {
  const d = mupdf.Document.openDocument(fixture(name).bytes(), 'application/pdf').asPDF()
  if (!d) throw new Error('not a PDF')
  return d
}
const types = (d: ReturnType<typeof open>, p = 0): string[] => {
  const out: string[] = []
  const a = d.findPage(p).get('Annots')
  if (a.isArray()) a.forEach((v) => out.push(v.get('Subtype').asName()))
  return out.filter((t) => t !== 'Popup')
}

describe('XFDF', () => {
  it('exports every supported annotation as well-formed XFDF with user-space geometry', () => {
    const { xml, count } = exportXfdf(open('annotated'), 'annotated.pdf')
    expect(count).toBe(7)
    const root = parseXml(xml)
    expect(root.name).toBe('xfdf')
    const els = root.children[0]?.children.map((c) => c.name)
    expect(els).toEqual(['highlight', 'ink', 'square', 'freetext', 'text', 'text', 'stamp'])
    const hl = root.children[0]?.children[0]
    expect(hl?.attrs['coords']?.split(',')).toHaveLength(8)
    expect(hl?.attrs['color']).toBe('#FFFF00')
    expect(root.children[0]?.children[5]?.attrs['inreplyto']).toBe(
      root.children[0]?.children[4]?.attrs['name']
    )
    expect(root.children[1]?.attrs['href']).toBe('annotated.pdf')
  })

  it('round trip: what is exported imports into another file with the same types, geometry and replies', () => {
    const src = open('foreignAnnots')
    const { xml } = exportXfdf(src, 'f.pdf')
    const dst = open('simple')
    // 9 exported: no attachment (not supported), with the caret.
    expect(importXfdf(dst, xml)).toBe(8)
    expect(types(dst)).toEqual(['Square', 'Highlight', 'Caret', 'Text', 'Text', 'Text', 'FreeText', 'Ink'])
    const a = dst.findPage(0).get('Annots')
    let note = ''
    let irt = 0
    a.forEach((v) => {
      if (v.get('Subtype').asName() === 'Text' && !v.get('IRT').isIndirect()) note = v.get('NM').asString()
      if (v.get('IRT').isIndirect()) irt++
    })
    expect(note).toBe('acro-note-1')
    expect(irt).toBe(2)
    // The square's rect is the same user-space rect.
    const sq = (() => {
      let r: number[] = []
      a.forEach((v) => {
        if (v.get('Subtype').asName() === 'Square')
          r = [0, 1, 2, 3].map((i) => v.get('Rect').get(i).asNumber())
      })
      return r
    })()
    expect(sq).toEqual([72, 600, 172, 680])
  })

  it('an annotation with the same name is replaced, not duplicated', () => {
    const d = open('foreignAnnots')
    const xml = `<?xml version="1.0"?><xfdf xmlns="http://ns.adobe.com/xfdf/"><annots>
      <square page="0" rect="10,10,50,50" name="acro-square-1" color="#00FF00" title="Re-import"/>
    </annots></xfdf>`
    importXfdf(d, xml)
    const squares: string[] = []
    d.findPage(0)
      .get('Annots')
      .forEach((v) => {
        if (v.get('Subtype').asName() === 'Square') squares.push(v.get('T').asString())
      })
    expect(squares).toEqual(['Re-import'])
  })

  it('refuses what isn’t XFDF; skips entries for missing pages or unknown types', () => {
    expect(() => readXfdf('<html/>', 1)).toThrow(XfdfError)
    expect(() => readXfdf('<!DOCTYPE x><xfdf/>', 1)).toThrow(XfdfError)
    const items = readXfdf(
      '<xfdf><annots><square page="9" rect="0,0,1,1"/><sound page="0" rect="0,0,1,1"/><circle page="0" rect="0,0,1,1"/></annots></xfdf>',
      2
    )
    expect(items.map((i) => i.subtype)).toEqual(['Circle'])
  })
})
