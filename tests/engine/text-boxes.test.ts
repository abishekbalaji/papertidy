import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { beforeAll, describe, expect, it } from 'vitest'
import { Engine, type MupdfModule } from '../../src/engine/engine'
import { loadMupdf } from '../../src/engine/core/load-mupdf'
import { loadFont } from '../../src/engine/content/fonts'
import { layoutText } from '../../src/shared/text/text-layout'
import type { EditCommand, EngineResult, TextBoxSpec } from '../../src/shared/engine-types'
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

const NOTO = new Uint8Array(
  readFileSync(
    join(__dirname, '../../node_modules/@expo-google-fonts/noto-sans/400Regular/NotoSans_400Regular.ttf')
  )
)
const helv = (text: string, extra: Partial<TextBoxSpec> = {}): TextBoxSpec => ({
  text,
  font: { kind: 'standard', name: 'Helvetica' },
  size: 12,
  color: [0, 0, 0],
  align: 'left',
  ...extra
})
const add = (
  page: number,
  x: number,
  y: number,
  width: number,
  spec: TextBoxSpec,
  fontBytes?: Uint8Array
): EditCommand => ({
  kind: 'addTextBox',
  page,
  at: { x, y, width },
  spec,
  ...(fontBytes ? { fontBytes } : {})
})

function opened(name: Parameters<typeof fixture>[0]): Engine {
  const e = new Engine(mupdf)
  expectOk(e.open('d', fixture(name).bytes()))
  return e
}

const dark = (r: number, g: number, b: number): boolean => r < 100 && g < 100 && b < 100
const near = (a: number, b: number, tol = 0.6): boolean => Math.abs(a - b) <= tol

describe('text boxes as page content (M8)', () => {
  it('added text is page content: selectable, searchable, where it was put, sized to its lines', () => {
    const e = opened('simple')
    const [id] =
      expectOk(
        e.apply('d', add(0, 100, 300, 300, helv('PaperTidy added this sentence.\nAnd a second line.')))
      ).created ?? []
    const [obj] = expectOk(e.contentObjects('d', 0))
    expect(obj).toMatchObject({
      id,
      kind: 'text',
      width: 300,
      text: { text: 'PaperTidy added this sentence.\nAnd a second line.' }
    })
    expect(obj?.height).toBeCloseTo(2 * 1.2 * 12, 6)
    const [x0 = 0, y0 = 0, x1 = 0, y1 = 0] = obj?.rect ?? []
    expect(near(x0, 100) && near(y0, 300) && near(x1, 400) && near(y1, 328.8)).toBe(true)
    // No annotations: it is in the page's content.
    expect(expectOk(e.pageAnnotations('d', 0))).toEqual([])
    const hits = expectOk(e.searchPages('d', 'added this sentence', 0, 1))
    expect(hits).toHaveLength(1)
    const text = expectOk(e.pageText('d', 0))
    expect(JSON.stringify(text)).toContain('And a second line.')
    // The first line's ink sits just under the box's top.
    const doc = new mupdf.PDFDocument(expectOk(e.save('d', 'full')).bytes)
    const img = renderRgb(mupdf, doc.loadPage(0), { annots: false })
    expect(countInRect(img, [100, 300, 260, 315], dark).hits).toBeGreaterThan(100)
    expect(countInRect(img, [100, 285, 400, 299], dark).hits).toBe(0)
  })

  it('embeds and subsets other fonts; a font that can’t show the text is refused', () => {
    const e = opened('simple')
    const spec: TextBoxSpec = { ...helv('Grüße Ж Ωμέγα'), font: { kind: 'bundled', id: 'noto-sans' } }
    expect(e.apply('d', add(0, 72, 400, 300, helv('Grüße Ж')))).toMatchObject({
      ok: false,
      error: { code: 'MISSING_GLYPHS' }
    })
    expect(expectOk(e.missingGlyphs('Grüße Ж', { kind: 'standard', name: 'Helvetica' }))).toEqual(['Ж'])
    expectOk(e.apply('d', add(0, 72, 400, 300, spec, NOTO)))
    const bytes = expectOk(e.save('d', 'full')).bytes
    const doc = new mupdf.PDFDocument(bytes)
    expect(doc.loadPage(0).toStructuredText('').asText()).toContain('Grüße Ж Ωμέγα')
    expect(bytes.length).toBeLessThan(fixture('simple').bytes().length + 40_000)
  })

  it('wraps to its width and aligns lines (centre), with the font’s own widths', () => {
    const e = opened('simple')
    const text = 'one two three four five six seven eight nine ten'
    expectOk(e.apply('d', add(0, 100, 400, 150, helv(text, { align: 'center', size: 14 }))))
    const font = loadFont({ kind: 'standard', name: 'Helvetica' })
    const lines = layoutText(text, 150, 'center', (s) => font.width(s, 14))
    expect(lines.length).toBeGreaterThanOrEqual(2)
    const [obj] = expectOk(e.contentObjects('d', 0))
    expect(obj?.height).toBeCloseTo(lines.length * 1.2 * 14, 6)
    const doc = new mupdf.PDFDocument(expectOk(e.save('d', 'full')).bytes)
    const img = renderRgb(mupdf, doc.loadPage(0), { annots: false })
    // Each line's ink spans its centred position: nothing left of it, ink right of its start.
    lines.forEach((line, i) => {
      const top = 400 + i * 16.8
      expect(countInRect(img, [100, top, 100 + line.x - 1, top + 16.8], dark).hits, `line ${i}`).toBe(0)
      expect(
        countInRect(img, [100 + line.x, top, 100 + line.x + line.width, top + 16.8], dark).hits,
        `line ${i}`
      ).toBeGreaterThan(30)
      expect(Math.abs(line.x * 2 + line.width - 150)).toBeLessThan(0.01)
    })
  })

  it('stays upright where it was put on pages with /Rotate', () => {
    const e = opened('rotatedCropped')
    for (const page of [1, 2, 3]) {
      expectOk(e.apply('d', add(page, 100, 150, 250, helv(`Upright on page ${page}`, { size: 16 }))))
      const [obj] = expectOk(e.contentObjects('d', page))
      const [x0 = 0, y0 = 0, x1 = 0, y1 = 0] = obj?.rect ?? []
      expect(near(x0, 100) && near(y0, 150) && near(x1, 350) && near(y1, 150 + 19.2), `page ${page}`).toBe(
        true
      )
    }
    const doc = new mupdf.PDFDocument(expectOk(e.save('d', 'full')).bytes)
    for (const page of [1, 2, 3]) {
      const st = doc.loadPage(page).toStructuredText('').asJSON()
      const blocks = (
        JSON.parse(st) as {
          blocks: {
            lines: { text: string; wmode: number; bbox: { x: number; y: number; w: number; h: number } }[]
          }[]
        }
      ).blocks
      const line = blocks.flatMap((b) => b.lines).find((l) => l.text.startsWith('Upright'))
      expect(line, `page ${page}`).toBeDefined()
      // Horizontal on screen: wider than tall, starting at the box's left.
      expect((line?.bbox.w ?? 0) > (line?.bbox.h ?? 0) * 4, `page ${page}`).toBe(true)
      expect(near(line?.bbox.x ?? 0, 100, 2), `page ${page}`).toBe(true)
    }
  })

  it('lands in place even after content that leaves q open and the CTM changed', () => {
    const src = new mupdf.PDFDocument()
    src.insertPage(
      -1,
      src.addPage([0, 0, 612, 792], 0, src.newDictionary(), 'q 2 0 0 2 0 0 cm 0 0 1 rg 10 10 20 20 re f')
    )
    const e = new Engine(mupdf)
    expectOk(e.open('d', src.saveToBuffer('').asUint8Array().slice()))
    expectOk(e.apply('d', add(0, 300, 300, 200, helv('After open state'))))
    const [obj] = expectOk(e.contentObjects('d', 0))
    expect(near(obj?.rect[0] ?? 0, 300) && near(obj?.rect[1] ?? 0, 300)).toBe(true)
    const doc = new mupdf.PDFDocument(expectOk(e.save('d', 'full')).bytes)
    expect(doc.loadPage(0).search('After open state', null)).toHaveLength(1)
  })

  it('edits (text, width), moves and deletes, one undo step each; survives saving', () => {
    const e = opened('simple')
    const [id = 0] = expectOk(e.apply('d', add(0, 100, 300, 300, helv('First text')))).created ?? []
    const [edited = 0] =
      expectOk(
        e.apply('d', {
          kind: 'editTextBox',
          page: 0,
          id,
          spec: helv('Second text, now wider', { size: 18 }),
          width: 400
        })
      ).created ?? []
    let [obj] = expectOk(e.contentObjects('d', 0))
    expect(obj).toMatchObject({ id: edited, width: 400, text: { text: 'Second text, now wider', size: 18 } })
    expect(near(obj?.rect[0] ?? 0, 100) && near(obj?.rect[1] ?? 0, 300)).toBe(true)
    expectOk(e.apply('d', { kind: 'moveContent', page: 0, ids: [edited], dx: 50, dy: -100 }))
    ;[obj] = expectOk(e.contentObjects('d', 0))
    expect(near(obj?.rect[0] ?? 0, 150) && near(obj?.rect[1] ?? 0, 200)).toBe(true)
    // Survives an incremental save and reopening, still PaperTidy's.
    const reopened = new Engine(mupdf)
    expectOk(reopened.open('r', expectOk(e.save('d', 'incremental')).bytes))
    expect(expectOk(reopened.contentObjects('r', 0)).map((o) => o.text?.text)).toEqual([
      'Second text, now wider'
    ])
    expectOk(e.apply('d', { kind: 'deleteContent', page: 0, ids: [edited] }))
    expect(expectOk(e.contentObjects('d', 0))).toEqual([])
    expect(expectOk(e.searchPages('d', 'Second text', 0, 1))).toHaveLength(0)
    expect(e.apply('d', { kind: 'deleteContent', page: 0, ids: [edited] })).toMatchObject({
      ok: false,
      error: { code: 'NOT_FOUND' }
    })
    expectOk(e.undo('d'))
    expect(expectOk(e.searchPages('d', 'Second text', 0, 1))).toHaveLength(1)
    expectOk(e.undo('d'))
    expectOk(e.undo('d'))
    expect(expectOk(e.contentObjects('d', 0)).map((o) => o.text?.text)).toEqual(['First text'])
  })

  it('refuses pages whose content it can’t read', () => {
    const src = new mupdf.PDFDocument()
    src.insertPage(-1, src.addPage([0, 0, 612, 792], 0, src.newDictionary(), '(unterminated string'))
    const e = new Engine(mupdf)
    expectOk(e.open('d', src.saveToBuffer('').asUint8Array().slice()))
    expect(e.apply('d', add(0, 100, 100, 100, helv('x')))).toMatchObject({
      ok: false,
      error: { code: 'CONTENT_UNREADABLE' }
    })
  })
})
