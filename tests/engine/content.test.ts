import { beforeAll, describe, expect, it } from 'vitest'
import { type MupdfModule } from '../../src/engine/engine'
import { loadMupdf } from '../../src/engine/core/load-mupdf'
import { concatMatrix, retarget, walkOperations, type Matrix } from '../../src/engine/content/gstate'
import {
  addResource,
  imagePlacements,
  readPageContent,
  writePageContent
} from '../../src/engine/content/page-content'
import { ContentSyntaxError, parseContent, type Operand } from '../../src/engine/content/parse'
import { operandText, spliceOperations, text, writeOperations } from '../../src/engine/content/write'
import { fixture } from '../support/fixtures'

let mupdf: MupdfModule
beforeAll(async () => {
  mupdf = await loadMupdf()
  mupdf.setLog(null)
})

const bytes = (s: string): Uint8Array => Uint8Array.from(s, (c) => c.charCodeAt(0))
const decode = (b: Uint8Array): string => String.fromCharCode(...b)

describe('content tokenizer (D-008)', () => {
  it('reads every kind of operand, skipping comments', () => {
    const ops = parseContent(
      bytes(
        '% comment q Q\n1 -2.5 .5 +3 true false null /Na#20me (lit \\(x\\) \\101\\n) <48 65 7> [1 /A [2]] <</K 1 /L (v)>> op\n'
      )
    )
    expect(ops).toHaveLength(1)
    const [op] = ops
    expect(op?.op).toBe('op')
    const o = op?.operands ?? []
    expect(o.slice(0, 7)).toEqual([1, -2.5, 0.5, 3, true, false, null])
    expect(o[7]).toEqual({ kind: 'name', name: 'Na me' })
    expect(decode((o[8] as { bytes: Uint8Array }).bytes)).toBe('lit (x) A\n')
    expect(decode((o[9] as { bytes: Uint8Array }).bytes)).toBe('Hep')
    expect(o[10]).toEqual([1, { kind: 'name', name: 'A' }, [2]])
    expect(o[11]).toMatchObject({ kind: 'dict', entries: { K: 1 } })
  })

  it('operand text parses back to the same operands', () => {
    const src = bytes(
      '/F1 12 Tf (a\\)b\\\\c\\200) Tj <00ff> Tj [(x) -250 (y)] TJ /Span <</MCID 3 /Alt (A b)>> BDC 0.333333 0 0 1 10.5 -2 cm'
    )
    const ops = parseContent(src)
    const again = parseContent(
      text(ops.map((op) => [...op.operands.map((x: Operand) => operandText(x)), op.op].join(' ')).join('\n'))
    )
    expect(again.map((op) => [op.op, op.operands])).toEqual(ops.map((op) => [op.op, op.operands]))
  })

  it('an inline image whose data contains "EI" ends at its known length', () => {
    const src = bytes('q BI /W 2 /H 2 /CS /G /BPC 8 ID \x00EI\xff EI Q /X Do')
    const ops = parseContent(src)
    expect(ops.map((o) => o.op)).toEqual(['q', 'BI', 'Q', 'Do'])
    const bi = ops[1]
    expect(bi?.inline?.dict).toMatchObject({ W: 2, H: 2, BPC: 8 })
    expect([...src.subarray(bi?.inline?.dataStart, bi?.inline?.dataEnd)]).toEqual([0, 69, 73, 255])
    // A filtered one is ended by the first EI token.
    const f = parseContent(bytes('BI /W 4 /H 4 /F /AHx /CS /G /BPC 8 ID 00ff00ff> EI Q'))
    expect(f.map((o) => o.op)).toEqual(['BI', 'Q'])
    expect(
      decode(
        bytes('BI /W 4 /H 4 /F /AHx /CS /G /BPC 8 ID 00ff00ff> EI').subarray(
          f[0]?.inline?.dataStart,
          f[0]?.inline?.dataEnd
        )
      )
    ).toBe('00ff00ff>')
  })

  it('refuses what it cannot read, instead of guessing', () => {
    for (const bad of ['(unterminated', '<4g>', '[1 2', 'BI /W 1 ID abc', '>> x', '<< /A 1 ]'])
      expect(() => parseContent(bytes(bad)), bad).toThrow(ContentSyntaxError)
  })

  it('splicing replaces and deletes operations and keeps every other byte', () => {
    const src = bytes('q  1 0 0 1 5 5 cm\n/ImA Do % keep me\nQ')
    const ops = parseContent(src)
    const out = spliceOperations(
      src,
      ops,
      new Map([
        [2, bytes('q 2 0 0 2 0 0 cm /ImA Do Q')],
        [1, new Uint8Array()]
      ])
    )
    expect(decode(out)).toBe('q  \nq 2 0 0 2 0 0 cm /ImA Do Q % keep me\nQ')
  })

  it('retargets a drawing: X then the old CTM gives the new one', () => {
    const from: Matrix = [120, 0, 0, 60, 72, 600]
    const to: Matrix = [60, 30, -15, 30, 400, 100]
    const x = retarget(from, to)
    expect(concatMatrix(x, from).map((v) => Math.round(v * 1e6) / 1e6)).toEqual([...to])
  })

  it('tracks the CTM through q, Q and cm, and marked content', () => {
    const ops = parseContent(
      bytes('q 2 0 0 2 0 0 cm /A <</MCID 1>> BDC q 1 0 0 1 10 0 cm /X Do Q EMC /Y Do Q /Z Do')
    )
    const seen: [string, Matrix, string[]][] = []
    walkOperations(ops, (op, _i, st) => {
      if (op.op === 'Do')
        seen.push([(op.operands[0] as { name: string }).name, st.ctm, st.marked.map((m) => m.tag)])
    })
    expect(seen).toEqual([
      ['X', [2, 0, 0, 2, 20, 0], ['A']],
      ['Y', [2, 0, 0, 2, 0, 0], []],
      ['Z', [1, 0, 0, 1, 0, 0], []]
    ])
  })
})

describe('page content (D-008)', () => {
  it('finds every image on the content-edit fixture: top-level ones editable, the one in a form not', () => {
    const doc = new mupdf.PDFDocument(fixture('contentEdit').bytes())
    const exp = fixture('contentEdit').expect as {
      images: Record<number, number>
      editable: Record<number, number>
    }
    for (let p = 0; p < doc.countPages(); p++) {
      const list = imagePlacements(doc, p)
      expect(list.length, `page ${p}`).toBe(exp.images[p])
      expect(list.filter((i) => i.editable).length, `page ${p}`).toBe(exp.editable[p])
    }
    const p0 = imagePlacements(doc, 0)
    expect(p0.map((i) => [i.kind, i.name, i.ctm.map((v) => Math.round(v))])).toEqual([
      ['xobject', 'ImA', [120, 0, 0, 60, 72, 600]],
      ['xobject', 'ImB', [100, 0, 0, 50, 300, 600]],
      ['xobject', 'ImA', [60, 0, 0, 30, 72, 500]],
      ['inline', null, [80, 0, 0, 40, 300, 500]],
      ['xobject', 'ImA', [100, 0, 0, 80, 72, 380]]
    ])
    // The inherited-resources page with an operation split across two streams.
    expect(imagePlacements(doc, 2).map((i) => i.ctm)).toEqual([[150, 0, 0, 75, 72, 600]])
  })

  it('writes changes into new streams (other pages may share them); a straddling change merges the streams', () => {
    const doc = new mupdf.PDFDocument(fixture('contentEdit').bytes())
    const before = doc.findPage(0).get('Contents')
    const beforeNum = before.isIndirect() ? before.asIndirect() : -1
    const pc = readPageContent(doc, 0)
    const doIndex = pc.ops.findIndex((o) => o.op === 'Do')
    writePageContent(doc, 0, pc, new Map([[doIndex, new Uint8Array()]]))
    const after = doc.findPage(0).get('Contents')
    expect(after.isIndirect() ? after.asIndirect() : -1).not.toBe(beforeNum)
    expect(imagePlacements(doc, 0)).toHaveLength(4)
    // Page 2: "q 150 0 0 75 72 600 cm" | "/ImA Do Q" — the cm straddles nothing, but Do's operand and operator are together.
    const pc2 = readPageContent(doc, 2)
    expect(pc2.streams).toHaveLength(2)
    const cm = pc2.ops.findIndex((o) => o.op === 'cm')
    writePageContent(doc, 2, pc2, new Map([[cm, bytes('q 300 0 0 150 72 500 cm')]]))
    expect(readPageContent(doc, 2).streams).toHaveLength(2)
    expect(imagePlacements(doc, 2)[0]?.ctm).toEqual([300, 0, 0, 150, 72, 500])
  })

  it('adding a resource to a page never adds it to other pages sharing its resources', () => {
    // simple.pdf: both pages point at one indirect resource dictionary.
    const doc = new mupdf.PDFDocument(fixture('simple').bytes())
    const shared = doc.findPage(0).get('Resources')
    expect(shared.isIndirect() && shared.asIndirect() === doc.findPage(1).get('Resources').asIndirect()).toBe(
      true
    )
    addResource(doc, 1, 'XObject', 'PaperTidyX', doc.addObject({ Test: true }))
    expect(doc.findPage(1).get('Resources', 'XObject', 'PaperTidyX0').isNull()).toBe(false)
    expect(doc.findPage(0).get('Resources', 'XObject').isNull()).toBe(true)
    // The page keeps everything it had (its fonts).
    expect(doc.findPage(1).get('Resources', 'Font').isDictionary()).toBe(true)
  })

  it('writes every operation from the model back to the same page', () => {
    const doc = new mupdf.PDFDocument(fixture('contentEdit').bytes())
    const pc = readPageContent(doc, 0)
    const model = writeOperations(pc.ops, pc.bytes)
    expect(parseContent(model).map((o) => [o.op, o.operands])).toEqual(pc.ops.map((o) => [o.op, o.operands]))
  })
})
