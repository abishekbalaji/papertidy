import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { beforeAll, describe, expect, it } from 'vitest'
import { Engine, type MupdfModule } from '../../src/engine/engine'
import {
  addBackground,
  addPageText,
  addWatermark,
  removeDecorations
} from '../../src/engine/content/decorations'
import { loadMupdf } from '../../src/engine/core/load-mupdf'
import type { EngineResult } from '../../src/shared/engine-types'
import { fixture } from '../support/fixtures'
import { countInRect, renderRgb, saveForInterop } from '../spikes/helpers'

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
    join(__dirname, '../../node_modules/@expo-google-fonts/noto-serif/400Regular/NotoSerif_400Regular.ttf')
  )
)

function png(w: number, h: number, rgb: [number, number, number]): Uint8Array {
  const pm = new mupdf.Pixmap(mupdf.ColorSpace.DeviceRGB, [0, 0, w, h], false)
  const px = pm.getPixels()
  for (let i = 0; i < w * h; i++) px.set(rgb, i * 3)
  return pm.asPNG().slice()
}

/**
 * The files for the owner's interop check (Acrobat, Preview, Chrome):
 * m8-content.pdf has everything M8 adds on one document; the other m8-*.pdf
 * come from the module's engine tests.
 */
describe('M8 interop: added content', () => {
  it('text, a picture, a link, a watermark, headers and footers, a background and Bates numbers; saved and reopened, the text selects and searches', () => {
    const e = new Engine(mupdf)
    expectOk(e.open('d', fixture('simple').bytes()))
    const run = (cmd: Parameters<Engine['apply']>[1]): readonly number[] =>
      expectOk(e.apply('d', cmd)).created ?? []
    run({
      kind: 'addTextBox',
      page: 0,
      at: { x: 72, y: 260, width: 460 },
      spec: {
        text: 'Added by PaperTidy in Helvetica: selectable and searchable.',
        font: { kind: 'standard', name: 'Helvetica' },
        size: 14,
        color: [0, 0, 0],
        align: 'left'
      }
    })
    run({
      kind: 'addTextBox',
      page: 0,
      at: { x: 72, y: 300, width: 460 },
      spec: {
        text: 'Noto Serif, embedded and subset: Grüße, Привет, Ωμέγα.\nJustified across a wide line of text that wraps to a second line here.',
        font: { kind: 'bundled', id: 'noto-serif' },
        size: 12,
        color: [0.1, 0.2, 0.6],
        align: 'justify'
      },
      fontBytes: NOTO
    })
    run({ kind: 'addImage', page: 0, rect: [72, 400, 232, 480], image: png(40, 20, [30, 150, 60]) })
    run({ kind: 'addLink', page: 0, rect: [72, 500, 300, 520], target: { kind: 'page', page: 1 } })
    run({
      kind: 'addLink',
      page: 0,
      rect: [72, 530, 300, 550],
      target: { kind: 'uri', uri: 'https://example.com/' }
    })
    // The decorations run on the saved bytes, as PaperTidy's jobs do.
    const doc = new mupdf.PDFDocument(expectOk(e.save('d', 'full')).bytes)
    new Engine(mupdf)
    addBackground(
      doc,
      { content: { kind: 'color', color: [1, 0.98, 0.9] }, opacity: 1, pages: null, replace: true },
      undefined
    )
    addWatermark(
      doc,
      {
        content: {
          kind: 'text',
          text: 'SAMPLE',
          font: { kind: 'standard', name: 'Helvetica-Bold' },
          size: 90,
          color: [0.85, 0.1, 0.1]
        },
        opacity: 0.25,
        rotation: 45,
        anchor: 'center',
        offset: [0, 0],
        behind: true,
        pages: null,
        replace: true
      },
      undefined,
      undefined
    )
    const base = {
      look: {
        font: { kind: 'standard' as const, name: 'Helvetica' as const },
        size: 9,
        color: [0, 0, 0] as const
      },
      margins: { top: 30, bottom: 30, left: 54, right: 54 },
      pages: null,
      startNumber: 1,
      replace: true,
      fileName: 'm8-content.pdf',
      date: '22/10/2026'
    }
    addPageText(
      doc,
      'HeaderFooter',
      {
        ...base,
        slots: { headerLeft: '{filename}', headerRight: '{date}', footerCenter: 'Page {page} of {total}' }
      },
      undefined
    )
    addPageText(
      doc,
      'Bates',
      {
        ...base,
        slots: { footerRight: '{bates}' },
        bates: { prefix: 'PAPERTIDY', suffix: '', start: 1, digits: 6 }
      },
      undefined
    )
    const bytes = doc.saveToBuffer('garbage,compress').asUint8Array().slice()
    saveForInterop('m8-content.pdf', bytes)

    const re = new mupdf.PDFDocument(bytes)
    const text = re.loadPage(0).toStructuredText('').asText()
    for (const s of [
      'Added by PaperTidy in Helvetica',
      'Grüße, Привет, Ωμέγα.',
      'Page 1 of 2',
      'PAPERTIDY000001',
      'm8-content.pdf'
    ])
      expect(text, s).toContain(s)
    expect(re.loadPage(0).search('selectable and searchable', null)).toHaveLength(1)
    expect(re.loadPage(1).search('PAPERTIDY000002', null)).toHaveLength(1)
    // Rule 2: the embedded font is a real, subset font with a ToUnicode map.
    const forms: string[] = []
    re.findPage(0)
      .get('Resources', 'XObject')
      .forEach((x) => {
        const f = x.get('Resources', 'Font', 'F0')
        if (f.isDictionary() && f.get('Subtype').asName() === 'Type0') forms.push(f.get('BaseFont').asName())
      })
    expect(forms.some((n) => /^[A-Z]{6}\+/.test(n))).toBe(true)
    // Links are real link annotations; the picture is drawn.
    const links = re
      .loadPage(0)
      .getLinks()
      .map((l) => l.getURI())
    expect(links).toEqual(['#page=2', 'https://example.com/'])
    const green = (r: number, g: number, b: number): boolean => g > 130 && r < 60 && b < 90
    expect(countInRect(renderRgb(mupdf, re.loadPage(0)), [80, 410, 220, 470], green).hits).toBeGreaterThan(
      7000
    )
    // And PaperTidy's own decorations come out again.
    for (const kind of ['Watermark', 'HeaderFooter', 'Bates', 'Background'] as const)
      expect(removeDecorations(re, kind)).toBe(2)
    expect(re.loadPage(0).toStructuredText('').asText()).not.toContain('PAPERTIDY000001')
  })
})
