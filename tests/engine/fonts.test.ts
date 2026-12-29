import { existsSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { beforeAll, describe, expect, it } from 'vitest'
import { Engine, type MupdfModule } from '../../src/engine/engine'
import { fontObject, loadFont } from '../../src/engine/content/fonts'
import { loadMupdf } from '../../src/engine/core/load-mupdf'
import type { FontRef } from '../../src/shared/text/fonts'
import { renderRgb } from '../spikes/helpers'

let mupdf: MupdfModule
beforeAll(async () => {
  mupdf = await loadMupdf()
  mupdf.setLog(null)
  // Engine construction hands MuPDF to the engine modules.
  new Engine(mupdf)
})

const noto = (dir: string, file: string): Uint8Array =>
  new Uint8Array(readFileSync(join(__dirname, '../../node_modules/@expo-google-fonts', dir, file)))
const NOTO: FontRef = { kind: 'bundled', id: 'noto-sans' }
const HELV: FontRef = { kind: 'standard', name: 'Helvetica' }

/** A one-page document showing `text` in font `f` at 24 pt. */
function page(f: ReturnType<typeof loadFont>, text: string, subsetFor = text): Uint8Array {
  const doc = new mupdf.PDFDocument()
  const obj = fontObject(doc, f, subsetFor)
  doc.insertPage(
    -1,
    doc.addPage(
      [0, 0, 400, 100],
      0,
      doc.addObject({ Font: { F: obj } }),
      `BT /F 24 Tf 10 40 Td ${f.encode(text)} Tj ET`
    )
  )
  return doc.saveToBuffer('garbage,compress').asUint8Array().slice()
}

describe('fonts for added text (M8)', () => {
  it('standard-14: AFM-compatible widths, WinAnsi encoding, nothing embedded', () => {
    const f = loadFont(HELV)
    // Helvetica: H 722, e 556, l 222, l 222, o 556.
    expect(f.width('Hello', 10)).toBeCloseTo(22.78, 2)
    expect(f.encode('Café (1)')).toBe('(Caf\\351 \\(1\\))')
    expect(f.missing('Ж € é Ж')).toEqual(['Ж'])
    const bytes = page(f, 'Café')
    const doc = new mupdf.PDFDocument(bytes)
    expect(doc.loadPage(0).toStructuredText('').asText()).toContain('Café')
    expect(doc.findPage(0).get('Resources', 'Font', 'F', 'FontDescriptor').isNull()).toBe(true)
  })

  it('embedded: subset to the text, extracts and searches, and draws exactly like the full font', () => {
    const bytes = noto('noto-sans', '400Regular/NotoSans_400Regular.ttf')
    const f = loadFont(NOTO, bytes)
    expect(f.missing('Grüße Ж 中')).toEqual(['中'])
    const text = 'Grüße Ж Ωμέγα'
    const subset = page(f, text)
    const full = page(f, text, `${text} plus every letter abcdefghijklmnopqrstuvwxyz`)
    expect(subset.length).toBeLessThan(30_000)
    const doc = new mupdf.PDFDocument(subset)
    expect(doc.loadPage(0).toStructuredText('').asText()).toContain(text)
    expect(doc.loadPage(0).search('Ωμέγα', null)).toHaveLength(1)
    const a = renderRgb(mupdf, doc.loadPage(0), { scale: 2 })
    const b = renderRgb(mupdf, new mupdf.PDFDocument(full).loadPage(0), { scale: 2 })
    let differ = 0
    for (let i = 0; i < a.px.length; i++) if (a.px[i] !== b.px[i]) differ++
    expect(differ).toBe(0)
  })

  it('reads a face from a font collection (Windows: Cambria Math in cambria.ttc)', () => {
    const path = 'C:/Windows/Fonts/cambria.ttc'
    if (!existsSync(path)) return
    const f = loadFont(
      { kind: 'system', path, index: 1, postscriptName: 'CambriaMath' },
      new Uint8Array(readFileSync(path))
    )
    expect(f.width('x', 10)).toBeGreaterThan(0)
    const doc = new mupdf.PDFDocument(page(f, 'x+y=z'))
    expect(doc.loadPage(0).toStructuredText('').asText()).toContain('x+y=z')
  })
})
