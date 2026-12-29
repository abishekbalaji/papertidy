import type * as Mupdf from 'mupdf'
import { beforeAll, describe, expect, it } from 'vitest'
import { provideMupdf } from '../../src/engine/annotations/annotations'
import type { MupdfModule } from '../../src/engine/engine'
import { loadMupdf } from '../../src/engine/core/load-mupdf'
import { addMark, applyAllMarks, countMarks } from '../../src/engine/redaction/redact'
import {
  hiddenCharacters,
  removeAttachments,
  removeComments,
  removeHiddenLayers,
  removeHiddenText,
  removeMetadata,
  removeScripts
} from '../../src/engine/redaction/sanitize'
import { findRemaining, redactDocument } from '../../src/engine/redaction/verify-redaction'
import { DEFAULT_APPLY } from '../../src/shared/redaction/redaction'
import { fixture } from '../support/fixtures'
import { contains, countInRect, openPdf, renderRgb, save, saveForInterop } from './helpers'

let mupdf: MupdfModule
beforeAll(async () => {
  mupdf = await loadMupdf()
  mupdf.setLog(null)
  provideMupdf(mupdf)
})

const log = (...a: unknown[]): void => {
  process.stdout.write(`SPIKE ${a.map((x) => (typeof x === 'string' ? x : JSON.stringify(x))).join(' ')}\n`)
}

const sanitizeDoc = (): Mupdf.PDFDocument => openPdf(mupdf, fixture('sanitize').bytes())
const decompressed = (doc: Mupdf.PDFDocument): Uint8Array => save(doc, 'garbage=compact,decompress')
const text = (doc: Mupdf.PDFDocument, page = 0): string =>
  doc.loadPage(page).toStructuredText('clip=no').asText()

/** The page-space quads of `needle` on a page (MuPDF's search). */
function quadsOf(doc: Mupdf.PDFDocument, page: number, needle: string): number[][] {
  return doc
    .loadPage(page)
    .search(needle, null)
    .flat()
    .map((q) => [...q])
}

describe('M10 spikes', () => {
  it('S47 apply: content, the annotations and fields under marks, PaperTidy’s fill and label', () => {
    const doc = sanitizeDoc()
    // The field, the script link and the note (page space), and a line of text by its quads.
    addMark(doc, 0, { rect: [70, 300, 280, 395] })
    addMark(doc, 0, { rect: [395, 68, 425, 96] })
    addMark(doc, 0, { quads: quadsOf(doc, 0, 'Visible paragraph') })
    expect(countMarks(doc)).toBe(3)
    const r = applyAllMarks(doc, { ...DEFAULT_APPLY, fill: [0.8, 0, 0], label: 'REDACTED' })
    log('S47 applied', r.marks, 'marks; annotations removed', r.annotationsRemoved, 'texts', r.texts)
    expect(r).toMatchObject({ marks: 3, pages: 1 })
    // Two links (script and web), the field and the note.
    expect(r.annotationsRemoved).toBe(4)
    expect(r.texts).toEqual(
      expect.arrayContaining(['SECRET-FIELD-1112', 'SECRET-NOTE-1111', 'Visible paragraph'])
    )
    expect(countMarks(doc)).toBe(0)
    const out = decompressed(doc)
    for (const s of ['SECRET-FIELD-1112', 'SECRET-NOTE-1111', 'Visible paragraph', 'secret_field'])
      expect(contains(out, s), s).toBe(false)
    const re = openPdf(mupdf, out)
    expect(re.getTrailer().get('Root', 'AcroForm', 'Fields').length).toBe(0)
    expect(re.loadPage(0).getAnnotations().length).toBe(0)
    expect(text(re)).toContain('stays.')
    // The fill is drawn, and the label shows in it.
    const img = renderRgb(mupdf, re.loadPage(0))
    const red = (r0: number, g: number, b: number): boolean => r0 > 170 && g < 60 && b < 60
    const white = (r0: number, g: number, b: number): boolean => r0 > 200 && g > 200 && b > 200
    expect(countInRect(img, [72, 310, 270, 390], red).hits).toBeGreaterThan(9000)
    expect(countInRect(img, [72, 310, 270, 390], white).hits).toBeGreaterThan(30)
    saveForInterop('m10-spike-apply.pdf', save(re, 'garbage=compact,compress'))

    // A whole-page mark empties the page; pictures: whole image versus covered pixels.
    const s = openPdf(mupdf, fixture('secrets').bytes())
    addMark(s, 1, { rect: [72, 192, 222, 292] })
    applyAllMarks(s, { ...DEFAULT_APPLY, images: 'whole' })
    const p1 = renderRgb(mupdf, openPdf(mupdf, decompressed(s)).loadPage(1))
    const dark = (r0: number, g: number, b: number): boolean => r0 < 100 && g < 100 && b < 100
    // The right half of the picture is gone too (only its left half was marked).
    expect(countInRect(p1, [230, 200, 370, 290], dark).hits).toBe(0)
    const whole = openPdf(mupdf, fixture('simple').bytes())
    const b = whole.loadPage(0).getBounds()
    addMark(whole, 0, { rect: [b[0], b[1], b[2], b[3]] })
    applyAllMarks(whole, DEFAULT_APPLY)
    expect(text(openPdf(mupdf, decompressed(whole))).trim()).toBe('')
  })

  it('S48 hidden text: invisible, white, covered and off-page text found and removed; visible text kept', () => {
    const doc = sanitizeDoc()
    const t0 = performance.now()
    const r = removeHiddenText(doc)
    log('S48 removed', r.removed, 'kept', r.kept, 'ms', Math.round(performance.now() - t0))
    const out = decompressed(doc)
    const after = text(openPdf(mupdf, out))
    for (const s of [
      'SECRET-INVISIBLE-1101',
      'SECRET-WHITE-1102',
      'SECRET-OFFPAGE-1103',
      // Text in a layer that is off isn't redacted (MuPDF skips hidden content): the layers option removes it (S49).
      'SECRET-COVERED-1104'
    ]) {
      expect(after, s).not.toContain(s)
      expect(contains(out, s), s).toBe(false)
    }
    for (const s of [
      'Sanitize test document',
      'Visible paragraph stays.',
      'VISIBLE-ON-DARK',
      'VISIBLE-LAYER',
      'Links and a field follow.'
    ])
      expect(after, s).toContain(s)
    // Nothing visible changed: the page looks the same.
    const before = renderRgb(mupdf, openPdf(mupdf, fixture('sanitize').bytes()).loadPage(0), {
      annots: false
    })
    const now = renderRgb(mupdf, openPdf(mupdf, out).loadPage(0), { annots: false })
    let diff = 0
    for (let i = 0; i < before.px.length; i++)
      diff = Math.max(diff, Math.abs((before.px[i] ?? 0) - (now.px[i] ?? 0)))
    expect(diff).toBeLessThan(8)
    // Detection only: which characters a page hides.
    const d2 = sanitizeDoc()
    const hidden = hiddenCharacters(d2.loadPage(0), openPdf(mupdf, fixture('sanitize').bytes()).loadPage(0))
    log('S48 hidden chars (detection against itself)', hidden.hidden.length)
  })

  it('S49 hidden layers: their marked content, forms and layers go; the visible layer stays', () => {
    const doc = sanitizeDoc()
    const n = removeHiddenLayers(doc)
    log('S49 removed', n)
    const out = decompressed(doc)
    for (const s of ['SECRET-LAYER-1105', 'SECRET-LAYERXO-1113', 'Hidden layer'])
      expect(contains(out, s), s).toBe(false)
    const re = openPdf(mupdf, out)
    expect(text(re)).toContain('VISIBLE-LAYER')
    const ocgs = re.getTrailer().get('Root', 'OCProperties', 'OCGs')
    expect(ocgs.length).toBe(1)
    expect(ocgs.get(0).get('Name').asString()).toBe('Visible layer')
  })

  it('S50 scripts, attachments, metadata and comments; the web link stays', () => {
    const doc = sanitizeDoc()
    const counts = {
      scripts: removeScripts(doc),
      attachments: removeAttachments(doc),
      metadata: removeMetadata(doc),
      comments: removeComments(doc)
    }
    log('S50 counts', counts)
    const out = decompressed(doc)
    for (const s of [
      'SECRET-JS-1106',
      'SECRET-JS-1107',
      'SECRET-JS-1114',
      'SECRET-JS-1115',
      'SECRET-ATTACH-1108',
      'secret-1108.txt',
      'SECRET-XMP-1109',
      'SECRET-INFO-1110',
      'SECRET-PIECE-1116',
      'SECRET-NOTE-1111',
      '/JavaScript',
      '/OpenAction'
    ])
      expect(contains(out, s), s).toBe(false)
    log(
      'S50 "Producer" still in the bytes',
      contains(out, 'Producer'),
      Buffer.from(out)
        .toString('latin1')
        .match(/.{0,40}Producer.{0,40}/)?.[0] ?? ''
    )
    const re = openPdf(mupdf, out)
    expect(
      re
        .loadPage(0)
        .getLinks()
        .map((l) => l.getURI())
    ).toEqual(['https://example.com/stays'])
    // The form field stays (only scripts went).
    expect(re.loadPage(0).getWidgets().length).toBe(1)
  })

  it('S51 verification finds what is left, where', () => {
    const doc = sanitizeDoc()
    const bytes = save(doc, 'garbage,compress')
    const left = findRemaining(bytes, undefined, [
      'Visible paragraph stays.',
      'SECRET-JS-1107',
      'SECRET-INFO-1110',
      'not anywhere'
    ])
    log('S51 remaining', left)
    expect(left).toEqual(
      expect.arrayContaining([
        { text: 'Visible paragraph stays.', where: 'page 1' },
        { text: 'SECRET-JS-1107', where: 'the file’s data' },
        { text: 'SECRET-INFO-1110', where: 'document properties' }
      ])
    )
    expect(left.some((x) => x.text === 'not anywhere')).toBe(false)

    // The whole job, sanitizing everything: nothing secret is left anywhere.
    const all = {
      metadata: true,
      hiddenText: true,
      attachments: true,
      scripts: true,
      comments: true,
      hiddenLayers: true
    }
    const t0 = performance.now()
    const job = redactDocument(fixture('sanitize').bytes(), undefined, {
      apply: null,
      sanitize: all,
      check: (fixture('sanitize').secrets ?? []).map((s) => s.text).filter((s) => s !== 'SECRET-FIELD-1112')
    })
    log(
      'S51 job ms',
      Math.round(performance.now() - t0),
      'report',
      job.report.sanitized,
      'remaining',
      job.report.remaining
    )
    expect(job.report.remaining).toEqual([])
    saveForInterop('m10-spike-sanitized.pdf', job.bytes)
  })
})
