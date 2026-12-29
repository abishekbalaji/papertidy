import type * as Mupdf from 'mupdf'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { beforeAll, describe, expect, it } from 'vitest'
import type { EditCommand, EngineResult, TextLineInfo } from '../../src/shared/engine-types'
import type { FontRef } from '../../src/shared/text/fonts'
import { Engine, type MupdfModule } from '../../src/engine/engine'
import { loadMupdf } from '../../src/engine/core/load-mupdf'
import { fixture } from '../support/fixtures'

// X1: Edit Text. S88: a line rewritten in place keeps its font, size,
// colour and position, and nothing else moves. S89: a replaced line's old
// glyphs are removed by text-only redaction (images, vector art and
// neighbouring lines untouched) and the new text is set on its baseline.

let mupdf: MupdfModule
beforeAll(async () => {
  mupdf = await loadMupdf()
  mupdf.setLog(null)
})

const NOTO: FontRef = { kind: 'bundled', id: 'noto-sans' }
const notoBytes = (): Uint8Array =>
  new Uint8Array(
    readFileSync(
      join(__dirname, '../../node_modules/@expo-google-fonts/noto-sans/400Regular/NotoSans_400Regular.ttf')
    )
  )
const HELV: FontRef = { kind: 'standard', name: 'Helvetica' }

function expectOk<T>(r: EngineResult<T>): T {
  if (!r.ok) throw new Error(`expected ok, got ${r.error.code}: ${r.error.detail ?? ''}`)
  return r.value
}

function opened(name: string): Engine {
  const e = new Engine(mupdf)
  expectOk(e.open('d', fixture(name).bytes()))
  return e
}

interface Line {
  text: string
  x: number
  y: number
  size: number
  font: string
  color: number[]
  dir: number[]
}

/** Lines as MuPDF reads them from bytes: text, first origin, size, font, colour, direction. */
function linesOf(bytes: Uint8Array, page = 0): Line[] {
  const doc = mupdf.Document.openDocument(bytes, 'application/pdf')
  const out: Line[] = []
  try {
    let cur: Line | null = null
    let dir: number[] = [1, 0]
    doc
      .loadPage(page)
      .toStructuredText('preserve-whitespace')
      .walk({
        beginLine(_b, _w, d) {
          cur = null
          dir = [d[0], d[1]]
        },
        onChar(c, origin, font, size, _q, color) {
          if (!cur) cur = { text: '', x: origin[0], y: origin[1], size, font: font.getName(), color, dir }
          cur.text += c
        },
        endLine() {
          if (cur) out.push(cur)
        }
      })
  } finally {
    doc.destroy()
  }
  return out
}

const saved = (e: Engine): Uint8Array => expectOk(e.save('d', 'full')).bytes

/** Every stream of a file, decoded, as Latin-1 (to look for old text in the bytes). */
function allStreams(bytes: Uint8Array): string {
  const doc = mupdf.Document.openDocument(bytes, 'application/pdf').asPDF()
  if (!doc) throw new Error('not a PDF')
  let out = ''
  try {
    for (let i = 1; i < doc.countObjects(); i++) {
      const o = doc.newIndirect(i)
      if (o.isStream()) out += Buffer.from(o.readStream().asUint8Array()).toString('latin1')
    }
  } finally {
    doc.destroy()
  }
  return out
}

/** The line whose text starts with `prefix`, from the engine's own text. */
function find(e: Engine, prefix: string, page = 0): TextLineInfo {
  const lines = expectOk(e.pageText('d', page)).lines
  const l = lines.find((x) => x.text.startsWith(prefix))
  if (!l) throw new Error(`no line ${prefix}: ${lines.map((x) => x.text).join(' | ')}`)
  const cx = (l.bbox[0] + l.bbox[2]) / 2
  const cy = (l.bbox[1] + l.bbox[3]) / 2
  const info = expectOk(e.textLineAt('d', page, cx, cy))
  if (!info) throw new Error(`no line at ${cx},${cy}`)
  return info
}

function edit(
  e: Engine,
  line: TextLineInfo,
  text: string,
  fallback: FontRef = HELV,
  fontBytes?: Uint8Array
): EngineResult<{ created?: readonly number[] }> {
  const cmd: EditCommand = {
    kind: 'replaceTextLine',
    page: line.page,
    line: { bbox: line.bbox, text: line.text },
    text,
    fallback,
    ...(fontBytes ? { fontBytes } : {})
  }
  return e.apply('d', cmd)
}

/** Lines other than those named are exactly where they were, with the same text. */
function othersUnchanged(before: Line[], after: Line[], except: string[]): void {
  const keep = (ls: Line[]): Line[] => ls.filter((l) => !except.some((x) => l.text.startsWith(x)))
  const b = keep(before)
  const a = keep(after)
  expect(a.map((l) => l.text)).toEqual(b.map((l) => l.text))
  a.forEach((l, k) => {
    expect(l.x).toBeCloseTo(b[k]?.x ?? 0, 2)
    expect(l.y).toBeCloseTo(b[k]?.y ?? 0, 2)
  })
}

describe('Edit Text in place (X1, S88)', () => {
  it('a standard-14 line: same font, size, colour and place; old text gone from the file; one undo step', () => {
    const e = opened('textEditStandard')
    const before = linesOf(fixture('textEditStandard').bytes())
    const line = find(e, 'Invoice')
    expect(line.inPlace?.chars).toContain('3')
    expect(line.reason).toBeNull()
    expect(line.font.name).toBe('Helvetica')
    const r = expectOk(edit(e, line, 'Invoice number 1043'))
    expect(r.created ?? []).toEqual([])
    expect(expectOk(e.editState('d')).undoLabel).toBe('Edit Text')

    const bytes = saved(e)
    const after = linesOf(bytes)
    const edited = after.find((l) => l.text.startsWith('Invoice'))
    const was = before.find((l) => l.text.startsWith('Invoice'))
    expect(edited?.text).toBe('Invoice number 1043')
    expect(edited?.font).toBe('Helvetica')
    expect(edited?.size).toBeCloseTo(was?.size ?? 0, 3)
    expect(edited?.x).toBeCloseTo(was?.x ?? 0, 3)
    expect(edited?.y).toBeCloseTo(was?.y ?? 0, 3)
    othersUnchanged(before, after, ['Invoice'])
    expect(allStreams(bytes)).not.toContain('1042')

    expectOk(e.undo('d'))
    expect(linesOf(saved(e)).find((l) => l.text.startsWith('Invoice'))?.text).toBe('Invoice number 1042')
  })

  it('keeps colour; accents in WinAnsi; a paragraph’s middle line (the next stays put)', () => {
    const e = opened('textEditStandard')
    const before = linesOf(fixture('textEditStandard').bytes())
    expectOk(edit(e, find(e, 'Coloured'), 'Still coloured, longer than before'))
    expectOk(edit(e, find(e, 'Café'), 'Crème brûlée, s’il vous plaît'))
    expectOk(edit(e, find(e, 'Second paragraph'), 'Second'))
    const after = linesOf(saved(e))
    const col = after.find((l) => l.text.startsWith('Still'))
    expect(col?.color.map((c) => Math.round(c * 10) / 10)).toEqual([0, 0.4, 0.8])
    expect(after.find((l) => l.text.startsWith('Crème'))?.text).toBe('Crème brûlée, s’il vous plaît')
    expect(after.find((l) => l.text.startsWith('Crème'))?.font).toBe('Times-Roman')
    othersUnchanged(before, after, ['Coloured', 'Café', 'Second paragraph', 'Still', 'Crème', 'Second'])
    expect(after.find((l) => l.text === 'Third paragraph line')).toBeTruthy()
  })

  it('on a rotated page and in an offset crop', () => {
    const e = opened('textEditStandard')
    for (const [page, prefix, text] of [
      [1, 'On a rotated', 'Turned and edited'],
      [2, 'Inside an offset', 'Cropped and edited']
    ] as const) {
      const before = linesOf(fixture('textEditStandard').bytes(), page)[0]
      const line = find(e, prefix, page)
      expect(line.inPlace).not.toBeNull()
      expectOk(edit(e, line, text))
      const after = linesOf(saved(e), page)[0]
      expect(after?.text).toBe(text)
      expect(after?.x).toBeCloseTo(before?.x ?? 0, 2)
      expect(after?.y).toBeCloseTo(before?.y ?? 0, 2)
      expect(after?.dir).toEqual(before?.dir)
    }
  })

  it('an embedded subset: only the glyphs it kept; others make it a replacement', () => {
    const e = opened('textEditEmbedded')
    const line = find(e, 'Embedded Noto')
    const chars = line.inPlace?.chars ?? ''
    // In the subset (used somewhere on the page): kept. Never drawn: left out.
    for (const ch of 'EmbedNotlinSkpsgyh') expect(chars).toContain(ch)
    for (const ch of 'qzQZ') expect(chars).not.toContain(ch)
    expectOk(edit(e, line, 'Embedded Noto lines'))
    const after = linesOf(saved(e))
    const edited = after.find((l) => l.text.startsWith('Embedded'))
    expect(edited?.text).toBe('Embedded Noto lines')
    expect(edited?.font).toMatch(/^[A-Z]{6}\+NotoSans$/)

    // Greek in the same subset, in place.
    const greek = find(e, 'Ελληνικά')
    expect(greek.inPlace?.chars).toContain('λ')
    expectOk(edit(e, greek, 'κείμενο Ελληνικά'))
    expect(linesOf(saved(e)).some((l) => l.text === 'κείμενο Ελληνικά')).toBe(true)

    // A simple embedded TrueType subset.
    const serif = find(e, 'Simple embedded')
    expect(serif.inPlace).not.toBeNull()
    expectOk(edit(e, serif, 'Simple serif embedded'))
    expect(linesOf(saved(e)).find((l) => l.text.startsWith('Simple'))?.font).toMatch(/NotoSerif$/)
  })

  it('text operators: TJ, T* / \' / ", Tc/Tw, Tz, Ts, Tm, cm; what follows doesn’t move', () => {
    const e = opened('textEditMixed')
    const before = linesOf(fixture('textEditMixed').bytes())
    const edits: [string, string][] = [
      ['Wave kerned', 'Wave edited'],
      ['Line two', 'Line two, now longer'],
      ['Line three', '3'],
      ['Line four', 'Line four edited'],
      ['Spaced out', 'Spaced words'],
      ['Condensed', 'Condensed text'],
      ['Raised', 'Raised again'],
      ['Scaled', 'Scaled up'],
      ['Rotated', 'Rotated edit'],
      ['Moved by', 'Moved text']
    ]
    for (const [from] of edits) expect(find(e, from).inPlace, from).not.toBeNull()
    for (const [from, to] of edits) expectOk(edit(e, find(e, from), to))
    const after = linesOf(saved(e))
    for (const [from, to] of edits) {
      const was = before.find((l) => l.text.startsWith(from))
      const now = after.find((l) => l.text === to)
      expect(now, to).toBeTruthy()
      expect(now?.x).toBeCloseTo(was?.x ?? 0, 2)
      expect(now?.y).toBeCloseTo(was?.y ?? 0, 2)
      expect(now?.size).toBeCloseTo(was?.size ?? 0, 2)
      expect(now?.dir).toEqual(was?.dir)
    }
    othersUnchanged(
      before,
      after,
      edits.flatMap(([a, b]) => [a, b])
    )
    expect(after.find((l) => l.text === 'Line one')?.y).toBeCloseTo(
      before.find((l) => l.text === 'Line one')?.y ?? 0,
      2
    )
  })

  it('a line drawn with ligature glyphs (structured text spells them out) edits in place', () => {
    const e = opened('textFeatures')
    const line = find(e, 'The first')
    expect(line.reason).toBeNull()
    expect(line.inPlace).not.toBeNull()
    expectOk(edit(e, line, 'The first offline test'))
    expect(linesOf(saved(e)).some((l) => l.text === 'The first offline test')).toBe(true)
  })

  it('an operation that also draws other text, in characters the font can’t name, isn’t rewritten', () => {
    // A TJ that draws "Hello", then jumps right to draw codes its ToUnicode doesn't map.
    const doc = new mupdf.PDFDocument()
    const tu = doc.addStream(
      '/CIDInit /ProcSet findresource begin 12 dict begin begincmap 1 begincodespacerange <00> <FF> endcodespacerange 4 beginbfchar <48> <0048> <65> <0065> <6C> <006C> <6F> <006F> endbfchar endcmap CMapName currentdict /CMap defineresource pop end end',
      {}
    )
    const font = doc.addObject({
      Type: doc.newName('Font'),
      Subtype: doc.newName('Type1'),
      BaseFont: doc.newName('Helvetica'),
      Encoding: doc.newName('WinAnsiEncoding'),
      ToUnicode: tu
    })
    doc.insertPage(
      -1,
      doc.addPage(
        [0, 0, 612, 792],
        0,
        doc.addObject({ Font: { F1: font } }),
        'BT /F1 12 Tf 72 700 Td [(Hello) -20000 (xyz)] TJ ET'
      )
    )
    const e = new Engine(mupdf)
    expectOk(e.open('d', doc.saveToBuffer('').asUint8Array().slice()))
    doc.destroy()
    const line = find(e, 'Hello')
    expect(line.inPlace).toBeNull()
    expect(line.reason).toMatch(/other text/)
  })

  it('says why a line can’t be edited in place: a form, Type 3, two fonts', () => {
    const e = opened('textEditMixed')
    expect(find(e, 'Text in a form').reason).toMatch(/form/)
    expect(find(e, 'abba').reason).toMatch(/Type 3/)
    expect(find(e, 'Mixed').reason).toMatch(/mixes fonts/)
    expect(find(e, 'Mixed').inPlace).toBeNull()
  })
})

/** A page-space region of a render, as grey pixels. */
function region(bytes: Uint8Array, box: readonly number[]): number[] {
  const doc = mupdf.Document.openDocument(bytes, 'application/pdf')
  try {
    const pm = doc.loadPage(0).toPixmap(mupdf.Matrix.identity, mupdf.ColorSpace.DeviceGray, false)
    const w = pm.getWidth()
    const px = pm.getPixels()
    const out: number[] = []
    for (let y = Math.ceil(box[1] ?? 0); y < Math.floor(box[3] ?? 0); y++)
      for (let x = Math.ceil(box[0] ?? 0); x < Math.floor(box[2] ?? 0); x++) out.push(px[y * w + x] ?? 0)
    pm.destroy()
    return out
  } finally {
    doc.destroy()
  }
}

describe('Edit Text by replacement (X1, S89)', () => {
  it('a character the font lacks: old glyphs removed, new text on the baseline in the fallback', () => {
    const e = opened('textEditStandard')
    const before = linesOf(fixture('textEditStandard').bytes())
    const line = find(e, 'Invoice')
    expect(line.inPlace?.chars).not.toContain('Ω')
    // The standard 14 can't show it either: refused, nothing changed.
    expect(edit(e, line, 'Invoice Ω 1042')).toMatchObject({ ok: false, error: { code: 'MISSING_GLYPHS' } })
    const r = expectOk(edit(e, line, 'Invoice Ω 1042', NOTO, notoBytes()))
    expect(r.created).toHaveLength(1)
    const bytes = saved(e)
    const after = linesOf(bytes)
    const was = before.find((l) => l.text.startsWith('Invoice'))
    const now = after.find((l) => l.text.startsWith('Invoice'))
    expect(now?.text).toBe('Invoice Ω 1042')
    expect(now?.font).toMatch(/noto-sans/)
    expect(now?.x).toBeCloseTo(was?.x ?? 0, 1)
    expect(now?.y).toBeCloseTo(was?.y ?? 0, 1)
    expect(now?.size).toBeCloseTo(was?.size ?? 0, 2)
    expect(after.filter((l) => l.text.includes('Invoice number'))).toEqual([])
    othersUnchanged(before, after, ['Invoice'])
    expectOk(e.undo('d'))
    expect(linesOf(saved(e)).find((l) => l.text.startsWith('Invoice'))?.text).toBe('Invoice number 1042')
  })

  it('images, vector art and touching lines are untouched', () => {
    const e = opened('textEditOverlap')
    const fx = fixture('textEditOverlap')
    const src = fx.bytes()
    const ex = fx.expect as { imageRect: number[]; panelRect: number[] }
    // The image part the text doesn't cover, and a rule segment past the text.
    const imageRight = [
      ex.imageRect[0] ?? 0,
      ex.imageRect[1] ?? 0,
      ex.imageRect[2] ?? 0,
      ex.imageRect[3] ?? 0
    ]
    const before = linesOf(src)
    const lines = ['Touching', 'Underlined', 'On a coloured', 'Upper close']
    for (const prefix of lines) {
      const line = find(e, prefix)
      expectOk(edit(e, line, `${prefix} Ω`, NOTO, notoBytes()))
    }
    const bytes = saved(e)
    const after = linesOf(bytes)
    for (const prefix of lines)
      expect(
        after.find((l) => l.text === `${prefix} Ω`),
        prefix
      ).toBeTruthy()
    othersUnchanged(before, after, lines)
    // Rule: still drawn past the text's end (x 250–300, y 204).
    const rule = [250, 202, 300, 206]
    expect(Math.min(...region(bytes, rule))).toBeLessThan(200)
    expect(region(bytes, rule)).toEqual(region(src, rule))
    // Panel: the fill around the text is the same.
    const panel = ex.panelRect
    expect(region(bytes, [panel[0] ?? 0, panel[1] ?? 0, (panel[0] ?? 0) + 4, panel[3] ?? 0])).toEqual(
      region(src, [panel[0] ?? 0, panel[1] ?? 0, (panel[0] ?? 0) + 4, panel[3] ?? 0])
    )
    // Image: its right part (beyond the text) unchanged.
    const right = [(imageRight[0] ?? 0) + 60, imageRight[1] ?? 0, imageRight[2] ?? 0, imageRight[3] ?? 0]
    expect(region(bytes, right)).toEqual(region(src, right))
    expect(after.find((l) => l.text === 'Lower close line')).toBeTruthy()
  })

  it('a link over the replaced line stays, and so does a highlight', () => {
    const src = mupdf.Document.openDocument(fixture('textEditStandard').bytes(), 'application/pdf').asPDF()
    if (!src) throw new Error('not a PDF')
    const page = src.loadPage(0) as Mupdf.PDFPage
    page.createLink([70, 60, 200, 76], 'https://example.com')
    const hl = page.createAnnotation('Highlight')
    hl.setQuadPoints([[72, 62, 180, 62, 72, 75, 180, 75]])
    hl.update()
    const e = new Engine(mupdf)
    expectOk(e.open('d', src.saveToBuffer('').asUint8Array().slice()))
    src.destroy()
    expectOk(edit(e, find(e, 'Invoice'), 'Invoice Ω 1042', NOTO, notoBytes()))
    const out = mupdf.Document.openDocument(saved(e), 'application/pdf')
    expect(
      out
        .loadPage(0)
        .getLinks()
        .map((l) => l.getURI())
    ).toEqual(['https://example.com'])
    expect(expectOk(e.pageAnnotations('d', 0)).map((a) => a.type)).toEqual(['Highlight'])
    out.destroy()
  })

  it('refuses while the page has redaction marks; refuses a line that changed', () => {
    const e = opened('textEditStandard')
    const line = find(e, 'Invoice')
    expectOk(e.apply('d', { kind: 'addRedactions', items: [{ page: 0, rect: [300, 300, 320, 320] }] }))
    expect(edit(e, line, 'Invoice Ω', NOTO, notoBytes())).toMatchObject({
      ok: false,
      error: { code: 'REDACTIONS_PENDING' }
    })
    // In place still works: no redaction needed.
    expectOk(edit(e, line, 'Invoice number 7'))
    expect(edit(e, line, 'again')).toMatchObject({ ok: false, error: { code: 'TEXT_NOT_FOUND' } })
  })

  it('the next save after an edit is full, so the old text isn’t kept in an earlier revision', () => {
    const e = opened('textEditStandard')
    expectOk(edit(e, find(e, 'Invoice'), 'Invoice number 1043'))
    const s = expectOk(e.save('d', 'incremental'))
    expect(s.mode).toBe('full')
    expect(allStreams(s.bytes)).not.toContain('1042')
  })
})
