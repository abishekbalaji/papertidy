import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { beforeAll, describe, expect, it } from 'vitest'
import { Engine, type MupdfModule } from '../../src/engine/engine'
import { addPageText, removeDecorations } from '../../src/engine/content/decorations'
import { loadMupdf } from '../../src/engine/core/load-mupdf'
import type { PageTextSpec } from '../../src/shared/document/decorations'
import { fixture } from '../support/fixtures'
import { renderRgb, saveForInterop } from '../spikes/helpers'

let mupdf: MupdfModule
beforeAll(async () => {
  mupdf = await loadMupdf()
  mupdf.setLog(null)
  new Engine(mupdf)
})

const NOTO = new Uint8Array(
  readFileSync(
    join(__dirname, '../../node_modules/@expo-google-fonts/noto-sans/400Regular/NotoSans_400Regular.ttf')
  )
)

const spec = (extra: Partial<PageTextSpec> = {}): PageTextSpec => ({
  slots: { headerLeft: '{filename}', headerRight: '{date}', footerCenter: 'Page {page} of {total}' },
  look: { font: { kind: 'standard', name: 'Helvetica' }, size: 10, color: [0, 0, 0] },
  margins: { top: 36, bottom: 36, left: 54, right: 54 },
  pages: null,
  startNumber: 1,
  replace: true,
  fileName: 'report.pdf',
  date: '22/10/2026',
  ...extra
})

interface Line {
  text: string
  bbox: { x: number; y: number; w: number; h: number }
}
function lines(doc: InstanceType<MupdfModule['PDFDocument']>, page: number): Line[] {
  const json = JSON.parse(doc.loadPage(page).toStructuredText('').asJSON()) as {
    blocks: { lines?: Line[] }[]
  }
  return json.blocks.flatMap((b) => b.lines ?? [])
}
const find = (ls: Line[], text: string): Line | undefined => ls.find((l) => l.text === text)

describe('headers and footers (M8)', () => {
  it('fills the tokens on every page, in their slots inside the margins; the text is real text', () => {
    const doc = new mupdf.PDFDocument(fixture('simple').bytes())
    expect(addPageText(doc, 'HeaderFooter', spec(), undefined)).toBe(2)
    for (const p of [0, 1]) {
      const ls = lines(doc, p)
      const footer = find(ls, `Page ${p + 1} of 2`)
      const name = find(ls, 'report.pdf')
      const date = find(ls, '22/10/2026')
      expect(footer, `page ${p}`).toBeDefined()
      // Centred at the bottom, above the 36 pt margin.
      expect(Math.abs((footer?.bbox.x ?? 0) + (footer?.bbox.w ?? 0) / 2 - 306)).toBeLessThan(2)
      expect(792 - (footer?.bbox.y ?? 0) - (footer?.bbox.h ?? 0)).toBeGreaterThan(36)
      expect(792 - (footer?.bbox.y ?? 0) - (footer?.bbox.h ?? 0)).toBeLessThan(42)
      expect(Math.abs((name?.bbox.x ?? 0) - 54)).toBeLessThan(2)
      expect(Math.abs((date?.bbox.x ?? 0) + (date?.bbox.w ?? 0) - (612 - 54))).toBeLessThan(2)
      // The extracted box includes the font's full ascender, a little above the margin the text sits at.
      expect(name?.bbox.y ?? 0).toBeGreaterThan(32)
      expect(name?.bbox.y ?? 0).toBeLessThan(42)
    }
    expect(doc.loadPage(1).search('Page 2 of 2', null)).toHaveLength(1)
    saveForInterop('m8-header-footer.pdf', doc.saveToBuffer('garbage,compress').asUint8Array().slice())
  })

  it('a page range with its own start number; upright on rotated pages; one font for all pages', () => {
    const doc = new mupdf.PDFDocument(fixture('rotatedCropped').bytes())
    addPageText(
      doc,
      'HeaderFooter',
      spec({
        slots: { footerRight: 'Page {page}' },
        pages: [1, 2, 3],
        startNumber: 10,
        look: { font: { kind: 'bundled', id: 'noto-sans' }, size: 12, color: [0, 0, 0.6] }
      }),
      NOTO
    )
    expect(lines(doc, 0).map((l) => l.text)).not.toContain('Page 10')
    for (const [page, n] of [
      [1, 'Page 10'],
      [2, 'Page 11'],
      [3, 'Page 12']
    ] as const) {
      const [, , w, h] = doc.loadPage(page).getBounds()
      const l = find(lines(doc, page), n)
      expect(l, `page ${page}`).toBeDefined()
      // Bottom right of the page as shown, whatever /Rotate is; horizontal.
      expect(Math.abs((l?.bbox.x ?? 0) + (l?.bbox.w ?? 0) - (w - 54)), `page ${page}`).toBeLessThan(1.5)
      expect((l?.bbox.y ?? 0) > h - 60, `page ${page}`).toBe(true)
      expect((l?.bbox.w ?? 0) > (l?.bbox.h ?? 0), `page ${page}`).toBe(true)
    }
    // The pages share one subset font.
    const fonts = new Set<number>()
    for (const page of [1, 2, 3]) {
      const xo = doc.findPage(page).get('Resources', 'XObject')
      xo.forEach((x) => {
        const f = x.get('Resources', 'Font', 'F0')
        if (f.isIndirect()) fonts.add(f.asIndirect())
      })
    }
    expect(fonts.size).toBe(1)
  })

  it('replace takes out PaperTidy’s earlier ones; removing them leaves the pages as they were', () => {
    const doc = new mupdf.PDFDocument(fixture('simple').bytes())
    const before = [0, 1].map((p) => renderRgb(mupdf, doc.loadPage(p)))
    addPageText(doc, 'HeaderFooter', spec(), undefined)
    addPageText(doc, 'HeaderFooter', spec({ slots: { footerCenter: '- {page} -' } }), undefined)
    expect(lines(doc, 0).map((l) => l.text)).toContain('- 1 -')
    expect(lines(doc, 0).map((l) => l.text)).not.toContain('Page 1 of 2')
    expect(removeDecorations(doc, 'HeaderFooter')).toBe(2)
    for (const p of [0, 1]) {
      const after = renderRgb(mupdf, doc.loadPage(p))
      let differ = 0
      for (let i = 0; i < after.px.length; i++) if (after.px[i] !== before[p]?.px[i]) differ++
      expect(differ, `page ${p}`).toBe(0)
    }
  })
})
