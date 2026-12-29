import { beforeAll, describe, expect, it } from 'vitest'
import { provideMupdf } from '../../src/engine/annotations/annotations'
import type { MupdfModule } from '../../src/engine/engine'
import { Engine } from '../../src/engine/engine'
import { loadMupdf } from '../../src/engine/core/load-mupdf'
import { documentProperties, fontsOnPages } from '../../src/engine/document/properties'
import { readXmp, updateXmp, type XmpFields } from '../../src/engine/document/xmp'
import { groupPageSizes, isLinearized, mergeFonts, type FontInfo } from '../../src/shared/document/properties'
import { ALL_PERMISSIONS } from '../../src/shared/document/security'
import { fixture } from '../support/fixtures'
import { openPdf, saveForInterop } from '../spikes/helpers'

let mupdf: MupdfModule

beforeAll(async () => {
  mupdf = await loadMupdf()
  mupdf.setLog(null)
  provideMupdf(mupdf)
})

describe('document properties (M13)', () => {
  it('reads Info, dates, version, XMP and tagging', () => {
    const p = documentProperties(openPdf(mupdf, fixture('properties').bytes()), 'none')
    expect(p).toMatchObject({
      title: 'Quarterly Report',
      author: 'Jane Example',
      subject: 'North region figures',
      keywords: 'finance, quarterly; north',
      creator: 'Folio fixtures',
      producer: 'Folio fixtures (MuPDF)',
      created: '2026-01-15T09:30:00+01:00',
      modified: '2026-02-01T12:00:00+00:00',
      hasXmp: true,
      tagged: true,
      security: { encrypted: false, canChange: true }
    })
    expect(p.version).toMatch(/^PDF 1\.\d$/)
    const plain = documentProperties(openPdf(mupdf, fixture('simple').bytes()), 'none')
    expect(plain).toMatchObject({ tagged: false, hasXmp: false, created: null })
  })

  it('reports security: method, open password, permissions, and whether it may be changed', () => {
    const user = fixture('userPassword')
    const asUser = openPdf(mupdf, user.bytes())
    asUser.authenticatePassword(user.userPassword ?? '')
    expect(documentProperties(asUser, 'user').security).toMatchObject({
      encrypted: true,
      hasOpenPassword: true
    })
    // The owner-restricted fixture: no open password, restricted, opened without the owner password.
    const restricted = documentProperties(openPdf(mupdf, fixture('ownerRestricted').bytes()), 'none').security
    expect(restricted.encrypted).toBe(true)
    expect(restricted.hasOpenPassword).toBe(false)
    expect(restricted.permissions).not.toEqual(ALL_PERMISSIONS)
    expect(restricted.canChange).toBe(false)
    // The same as PaperTidy's open reports it (the engine and the dialog agree).
    const e = new Engine(mupdf)
    const opened = e.open('r', fixture('ownerRestricted').bytes())
    expect(opened.ok && opened.value.permissions.copy).toBe(restricted.permissions.copy)
    expect(opened.ok && opened.value.permissions.print).toBe(restricted.permissions.print !== 'none')
  })

  it('lists fonts: embedded, subset, not embedded, and inside a form, with their pages', () => {
    const doc = openPdf(mupdf, fixture('properties').bytes())
    expect(doc.loadPage(1).toStructuredText('').asText()).toContain('Bold serif')
    let fonts = new Map<number, FontInfo>()
    // In two chunks, as the dialog reads long documents.
    fonts = mergeFonts(fonts, fontsOnPages(doc, 0, 2))
    fonts = mergeFonts(fonts, fontsOnPages(doc, 2, 4))
    const byName = Object.fromEntries([...fonts.values()].map((f) => [f.name, f]))
    expect(byName['Times-Roman']).toMatchObject({
      type: 'Type 1',
      embedded: false,
      subset: false,
      pages: [0]
    })
    expect(byName['Times-Bold']).toMatchObject({ embedded: true, subset: true, pages: [1] })
    expect(byName['Times-Bold']?.type).toMatch(/^Type 0/)
    // Helvetica: page 1, in the form on page 3, and page 4.
    expect(byName['Helvetica']?.pages).toEqual([0, 2, 3])
  })

  it('groups page sizes and names them', () => {
    const doc = openPdf(mupdf, fixture('properties').bytes())
    const sizes = Array.from({ length: doc.countPages() }, (_, i) => {
      const [x0, y0, x1, y1] = doc.loadPage(i).getBounds()
      return { width: x1 - x0, height: y1 - y0 }
    })
    expect(groupPageSizes(sizes)).toEqual([
      { name: 'Letter, 8.5 × 11 in (216 × 279 mm)', pages: [0, 1] },
      { name: 'A4, 8.26 × 11.69 in (210 × 297 mm)', pages: [2] },
      { name: 'A4 landscape, 11.69 × 8.26 in (297 × 210 mm)', pages: [3] }
    ])
  })

  it('tells linearized files', () => {
    expect(isLinearized(fixture('linearizedFlag').bytes())).toBe(true)
    expect(isLinearized(fixture('simple').bytes())).toBe(false)
    expect(isLinearized(fixture('properties').bytes())).toBe(false)
    expect(new Engine(mupdf).open('l', fixture('linearizedFlag').bytes())).toMatchObject({ ok: true })
  })
})

const FIELDS: XmpFields = {
  title: 'New <Title> & more',
  author: 'Ana PaperTidy',
  subject: 'About it',
  keywords: 'one, two; three',
  producer: 'PaperTidy',
  creatorTool: 'Folio fixtures',
  created: '2026-01-15T09:30:00+01:00',
  modified: '2026-10-28T10:00:00+00:00'
}

function xmpOf(name: string): string {
  const m = openPdf(mupdf, fixture(name).bytes()).getTrailer().get('Root').get('Metadata')
  return new TextDecoder().decode(m.readStream().asUint8Array())
}

describe('XMP in step with Info (M13)', () => {
  it('replaces PaperTidy’s properties (element and attribute forms) and keeps the others', () => {
    const { xml, replaced } = updateXmp(xmpOf('properties'), FIELDS)
    expect(replaced).toBe(false)
    expect(readXmp(xml)).toEqual({
      title: 'New <Title> & more',
      author: 'Ana PaperTidy',
      subject: 'About it',
      keywords: 'one, two; three'
    })
    // One of each: the old values are gone, wherever they were.
    expect(xml.match(/<dc:title>/g)).toHaveLength(1)
    expect(xml).not.toContain('Quarterly Report')
    expect(xml).not.toContain('pdf:Producer="')
    expect(xml).not.toContain('pdf:Keywords="')
    // Not PaperTidy's: kept.
    expect(xml).toContain('<xmpRights:Marked>True</xmpRights:Marked>')
    expect(xml).toContain('<photoshop:AuthorsPosition>Analyst</photoshop:AuthorsPosition>')
    expect(xml).toContain('<dc:format>application/pdf</dc:format>')
    expect(xml).toContain(
      '<dc:subject><rdf:Bag><rdf:li>one</rdf:li><rdf:li>two</rdf:li><rdf:li>three</rdf:li></rdf:Bag></dc:subject>'
    )
    expect(xml.trim().endsWith('<?xpacket end="w"?>')).toBe(true)
    // Updating again keeps one copy.
    const again = updateXmp(xml, { ...FIELDS, title: 'Third' }).xml
    expect(again.match(/<dc:title>/g)).toHaveLength(1)
    expect(readXmp(again).title).toBe('Third')
  })

  it('a new packet when there is none; a fresh one (flagged) when the old isn’t XMP; empty fields are left out', () => {
    expect(updateXmp(null, FIELDS).replaced).toBe(false)
    expect(readXmp(updateXmp(null, FIELDS).xml).author).toBe('Ana PaperTidy')
    expect(updateXmp('<not xmp/>', FIELDS).replaced).toBe(true)
    const empty = updateXmp(null, { ...FIELDS, title: '', keywords: '' }).xml
    expect(empty).not.toContain('dc:title')
    expect(empty).not.toContain('dc:subject')
    expect(empty).not.toContain('pdf:Keywords')
  })
})

function ok<T>(r: { ok: true; value: T } | { ok: false; error: { code: string } }): T {
  if (!r.ok) throw new Error(`expected ok, got ${r.error.code}`)
  return r.value
}

const XMP_OF = (e: Engine, id: string): string => {
  const saved = ok(e.save(id, 'full'))
  const m = openPdf(mupdf, saved.bytes).getTrailer().get('Root').get('Metadata')
  return m.isStream() ? new TextDecoder().decode(m.readStream().asUint8Array()) : ''
}

describe('editing metadata (M13)', () => {
  const AT = Date.UTC(2026, 9, 28, 9, 0, 0)
  const edit = {
    kind: 'setMetadata' as const,
    title: 'Annual Report 2026',
    author: 'Ana PaperTidy',
    subject: '',
    keywords: 'annual; finance',
    at: AT,
    offset: 60
  }

  it('changes Info and XMP together, as one undo step; empty fields are removed', () => {
    const e = new Engine(mupdf)
    ok(e.open('p', fixture('properties').bytes()))
    const r = ok(e.apply('p', edit))
    expect(r.state.undoLabel).toBe('Edit Document Properties')
    const p = ok(e.properties('p'))
    expect(p).toMatchObject({
      title: 'Annual Report 2026',
      author: 'Ana PaperTidy',
      subject: '',
      keywords: 'annual; finance'
    })
    expect(p.modified).toBe('2026-10-28T10:00:00+01:00')
    expect(p.creator).toBe('Folio fixtures')
    const xmp = XMP_OF(e, 'p')
    expect(readXmp(xmp)).toEqual({
      title: 'Annual Report 2026',
      author: 'Ana PaperTidy',
      subject: '',
      keywords: 'annual; finance'
    })
    expect(xmp).toContain('<xmp:ModifyDate>2026-10-28T10:00:00+01:00</xmp:ModifyDate>')
    expect(xmp).toContain('<xmp:CreateDate>2026-01-15T09:30:00+01:00</xmp:CreateDate>')
    expect(xmp).toContain('<photoshop:AuthorsPosition>Analyst</photoshop:AuthorsPosition>')
    saveForInterop('m13-metadata.pdf', ok(e.save('p', 'full')).bytes)
    ok(e.undo('p'))
    expect(ok(e.properties('p'))).toMatchObject({
      title: 'Quarterly Report',
      subject: 'North region figures'
    })
    expect(readXmp(XMP_OF(e, 'p')).title).toBe('Quarterly Report')
  })

  it('a document without XMP gets one; Unicode survives saving and reopening', () => {
    const e = new Engine(mupdf)
    ok(e.open('s', fixture('simple').bytes()))
    expect(ok(e.properties('s')).hasXmp).toBe(false)
    ok(e.apply('s', { ...edit, title: 'Отчёт — 報告書', author: 'Zoë' }))
    const saved = ok(e.save('s', 'incremental')).bytes
    const again = new Engine(mupdf)
    ok(again.open('t', saved))
    expect(ok(again.properties('t'))).toMatchObject({ title: 'Отчёт — 報告書', author: 'Zoë', hasXmp: true })
    expect(readXmp(XMP_OF(again, 't')).title).toBe('Отчёт — 報告書')
  })

  it('refused when the document forbids changes; checked values', () => {
    const e = new Engine(mupdf)
    ok(e.open('r', fixture('ownerRestricted').bytes()))
    expect(e.apply('r', edit)).toMatchObject({ ok: false, error: { code: 'PERMISSION_DENIED' } })
    ok(e.open('q', fixture('simple').bytes()))
    expect(e.apply('q', { ...edit, title: 'x'.repeat(5000) })).toMatchObject({
      ok: false,
      error: { code: 'BAD_VALUE' }
    })
  })
})
