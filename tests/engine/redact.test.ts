import type * as Mupdf from 'mupdf'
import { beforeAll, describe, expect, it } from 'vitest'
import { provideMupdf } from '../../src/engine/annotations/annotations'
import type { MupdfModule } from '../../src/engine/engine'
import { loadMupdf } from '../../src/engine/core/load-mupdf'
import { addMark } from '../../src/engine/redaction/redact'
import { sanitize } from '../../src/engine/redaction/sanitize'
import { redactDocument } from '../../src/engine/redaction/verify-redaction'
import { DEFAULT_APPLY, NO_SANITIZE } from '../../src/shared/redaction/redaction'
import { fixture } from '../support/fixtures'
import { contains, openPdf, save, saveForInterop } from '../spikes/helpers'

let mupdf: MupdfModule
beforeAll(async () => {
  mupdf = await loadMupdf()
  mupdf.setLog(null)
  provideMupdf(mupdf)
})

const quadsOf = (doc: Mupdf.PDFDocument, page: number, needle: string): number[][] =>
  doc
    .loadPage(page)
    .search(needle, null)
    .flat()
    .map((q) => [...q])

/** The first image on a page, decoded. */
function imagePixels(
  doc: Mupdf.PDFDocument,
  page: number
): { px: Uint8ClampedArray; w: number; h: number; n: number } {
  let ref: Mupdf.PDFObject | undefined
  doc
    .findPage(page)
    .get('Resources', 'XObject')
    .forEach((v) => {
      if (!ref && v.get('Subtype').asName() === 'Image') ref = v
    })
  if (!ref) throw new Error('no image')
  const pm = doc.loadImage(ref).toPixmap()
  return {
    px: new Uint8ClampedArray(pm.getPixels()),
    w: pm.getWidth(),
    h: pm.getHeight(),
    n: pm.getNumberOfComponents()
  }
}

function darkPixels(img: ReturnType<typeof imagePixels>, x0: number, x1: number): number {
  let n = 0
  for (let y = 0; y < img.h; y++)
    for (let x = Math.ceil(x0); x < Math.floor(x1); x++)
      if ((img.px[(y * img.w + x) * img.n] ?? 255) < 100) n++
  return n
}

/** Every page's text (off-page included), joined. */
const allText = (doc: Mupdf.PDFDocument): string =>
  Array.from({ length: doc.countPages() }, (_, i) =>
    doc.loadPage(i).toStructuredText('clip=no').asText()
  ).join('\n')

describe('redaction (M10)', () => {
  it('acceptance: after apply + save, the secrets are gone from the text and from the decompressed bytes; a half-covered picture loses only the covered pixels', () => {
    const f = fixture('secrets')
    const rect = (kind: string): number[] => {
      const s = (f.secrets ?? []).find((x) => x.kind === kind)
      if (!s?.rect) throw new Error(kind)
      return [...s.rect]
    }
    const doc = openPdf(mupdf, f.bytes())
    const before = imagePixels(doc, 1)
    addMark(doc, 0, { quads: quadsOf(doc, 0, 'SECRET-ALPHA-7731') })
    addMark(doc, 0, { quads: quadsOf(doc, 0, 'SECRET-HIDDEN-5520') })
    addMark(doc, 0, { rect: rect('vector') })
    addMark(doc, 0, { rect: rect('annotation') })
    const img = rect('image-pixels')
    addMark(doc, 1, { rect: [img[0] ?? 0, img[1] ?? 0, ((img[0] ?? 0) + (img[2] ?? 0)) / 2, img[3] ?? 0] })
    const marked = save(doc, 'incremental')

    const { bytes, report } = redactDocument(marked, undefined, {
      apply: DEFAULT_APPLY,
      sanitize: { ...NO_SANITIZE, metadata: true }
    })
    saveForInterop('m10-redacted.pdf', bytes)
    expect(report).toMatchObject({ marks: 5, pages: 2, annotationsRemoved: 1, remaining: [] })
    expect(report.checked).toEqual(
      expect.arrayContaining(['SECRET-ALPHA-7731', 'SECRET-HIDDEN-5520', 'SECRET-ECHO-6614'])
    )

    const out = openPdf(mupdf, bytes)
    const raw = save(out, 'decompress')
    const text = allText(out)
    for (const s of ['SECRET-ALPHA-7731', 'SECRET-HIDDEN-5520', 'SECRET-DELTA-3307', 'SECRET-ECHO-6614']) {
      expect(text, s).not.toContain(s)
      expect(contains(raw, s), s).toBe(false)
    }
    expect(text).toContain('This line stays.')
    expect(text).toContain('Account holder:')
    // The picture: its left half (marked) has no dark pixels left; its right half is unchanged.
    const after = imagePixels(out, 1)
    const half = before.w / 2
    expect(darkPixels(before, 0, half)).toBeGreaterThan(100)
    expect(darkPixels(after, 0, half - 2)).toBe(0)
    expect(darkPixels(after, half + 2, after.w)).toBe(darkPixels(before, half + 2, before.w))
    // Never incremental: one revision, and the marked file's old revision is gone.
    expect(out.countVersions()).toBe(1)
  })

  it('sanitize everything: every hidden secret goes, visible content and the web link stay', () => {
    const secrets = (fixture('sanitize').secrets ?? [])
      .map((s) => s.text)
      .filter((s) => s !== 'SECRET-FIELD-1112')
    const { bytes, report } = redactDocument(fixture('sanitize').bytes(), undefined, {
      apply: null,
      sanitize: {
        metadata: true,
        hiddenText: true,
        attachments: true,
        scripts: true,
        comments: true,
        hiddenLayers: true
      },
      check: secrets
    })
    saveForInterop('m10-sanitized.pdf', bytes)
    expect(report.remaining).toEqual([])
    expect(report.sanitized.hiddenText).toBeGreaterThan(50)
    const out = openPdf(mupdf, bytes)
    const text = allText(out)
    for (const s of (fixture('sanitize').expect?.visible as string[] | undefined) ?? [])
      expect(text, s).toContain(s)
    expect(
      out
        .loadPage(0)
        .getLinks()
        .map((l) => l.getURI())
    ).toEqual(['https://example.com/stays'])
    // The field isn't hidden content: it stays, with its value.
    expect(out.loadPage(0).getWidgets()[0]?.getValue()).toBe('SECRET-FIELD-1112')
  })

  it('each option alone removes only its part', () => {
    const run = (part: keyof typeof NO_SANITIZE): Uint8Array =>
      save(
        openPdf(
          mupdf,
          redactDocument(fixture('sanitize').bytes(), undefined, {
            apply: null,
            sanitize: { ...NO_SANITIZE, [part]: true }
          }).bytes
        ),
        'decompress'
      )
    const metadata = run('metadata')
    expect(contains(metadata, 'SECRET-INFO-1110')).toBe(false)
    expect(contains(metadata, 'SECRET-JS-1107')).toBe(true)
    const scripts = run('scripts')
    expect(contains(scripts, 'SECRET-JS-1107')).toBe(false)
    expect(contains(scripts, 'SECRET-INFO-1110')).toBe(true)
    const attachments = run('attachments')
    expect(contains(attachments, 'SECRET-ATTACH-1108')).toBe(false)
    expect(contains(attachments, 'SECRET-NOTE-1111')).toBe(true)
    const comments = run('comments')
    expect(contains(comments, 'SECRET-NOTE-1111')).toBe(false)
    expect(contains(comments, 'SECRET-LAYER-1105')).toBe(true)
    const layers = run('hiddenLayers')
    expect(contains(layers, 'SECRET-LAYER-1105')).toBe(false)
    expect(contains(layers, 'SECRET-WHITE-1102')).toBe(true)
    const hidden = run('hiddenText')
    expect(contains(hidden, 'SECRET-WHITE-1102')).toBe(false)
    expect(contains(hidden, 'SECRET-INFO-1110')).toBe(true)
  })

  it('hidden text under visible text stays, and the visible text is untouched', () => {
    const doc = new mupdf.PDFDocument()
    const font = doc.addSimpleFont(new mupdf.Font('Helvetica'))
    doc.insertPage(
      -1,
      doc.addPage(
        [0, 0, 612, 792],
        0,
        doc.addObject({ Font: { F1: font } }),
        'BT /F1 14 Tf 72 700 Td (Visible line here) Tj ET\nq BT 3 Tr /F1 14 Tf 72 700 Td (UNDERNEATH) Tj ET Q'
      )
    )
    const counts = sanitize(doc, { ...NO_SANITIZE, hiddenText: true })
    // Rendered without any text, the visible line goes too, so the text under it counts as visible.
    expect(counts.hiddenText).toBe(0)
    expect(doc.loadPage(0).toStructuredText('').asText()).toContain('Visible line here')
  })

  it('hidden text goes; a link over it stays (MuPDF deletes links under its marks)', () => {
    const doc = new mupdf.PDFDocument()
    const font = doc.addSimpleFont(new mupdf.Font('Helvetica'))
    doc.insertPage(
      -1,
      doc.addPage(
        [0, 0, 612, 792],
        0,
        doc.addObject({ Font: { F1: font } }),
        'BT /F1 14 Tf 72 400 Td (Visible elsewhere) Tj ET\nq BT 3 Tr /F1 14 Tf 72 700 Td (INVISIBLE) Tj ET Q'
      )
    )
    doc.loadPage(0).createLink([70, 85, 200, 100], 'https://example.com')
    const counts = sanitize(doc, { ...NO_SANITIZE, hiddenText: true })
    expect(counts.hiddenText).toBeGreaterThan(0)
    const reopened = openPdf(mupdf, save(doc, ''))
    expect(reopened.loadPage(0).toStructuredText('').asText()).not.toContain('INVISIBLE')
    expect(
      reopened
        .loadPage(0)
        .getLinks()
        .map((l) => l.getURI())
    ).toEqual(['https://example.com'])
  })

  it('hidden text is refused while marks are waiting (redaction applies every mark on a page)', () => {
    const doc = openPdf(mupdf, fixture('simple').bytes())
    addMark(doc, 0, { rect: [72, 72, 200, 100] })
    expect(() => sanitize(doc, { ...NO_SANITIZE, hiddenText: true })).toThrow('MARKS_PRESENT')
  })

  it('an encrypted document stays encrypted; its marked text is gone', () => {
    const f = fixture('userPassword')
    const doc = openPdf(mupdf, f.bytes())
    doc.authenticatePassword(f.userPassword ?? '')
    const words = doc
      .loadPage(0)
      .toStructuredText('')
      .asText()
      .split(/\s+/)
      .filter((w) => w.length > 4)
    const word = words[0] ?? ''
    addMark(doc, 0, { quads: quadsOf(doc, 0, word) })
    const marked = save(doc, 'incremental')
    const { bytes, report } = redactDocument(marked, f.userPassword, {
      apply: DEFAULT_APPLY,
      sanitize: NO_SANITIZE
    })
    const out = openPdf(mupdf, bytes)
    expect(out.needsPassword()).toBe(true)
    out.authenticatePassword(f.userPassword ?? '')
    expect(report.checked).toContain(word)
    expect(report.remaining.filter((r) => r.where !== 'the file’s data')).toEqual(
      report.remaining.filter((r) => r.where.startsWith('page') && !word)
    )
    expect(out.loadPage(0).toStructuredText('').asText().split(/\s+/)).not.toContain(word)
  })
})

describe('outputs keep image data (M10, fixed in M12)', () => {
  it('sanitize leaves the pages of an image document exactly as they were', () => {
    for (const name of ['scanned', 'bloated']) {
      const src = fixture(name).bytes()
      const render = (b: Uint8Array): Buffer[] => {
        const doc = openPdf(mupdf, b)
        return Array.from({ length: doc.countPages() }, (_, p) =>
          Buffer.from(
            doc
              .loadPage(p)
              .toPixmap(mupdf.Matrix.scale(0.5, 0.5), mupdf.ColorSpace.DeviceRGB, false, false)
              .getPixels()
          )
        )
      }
      const { bytes } = redactDocument(src, undefined, {
        apply: null,
        sanitize: { ...NO_SANITIZE, metadata: true, attachments: true, scripts: true }
      })
      const before = render(src)
      const after = render(bytes)
      for (const [p, px] of before.entries()) expect(after[p]?.equals(px), `${name} page ${p + 1}`).toBe(true)
    }
  })
})

describe('the Redact panel’s list (M10)', () => {
  it('lists each mark with the text under it; whole pages are recognised; removing is one undo step', async () => {
    const { Engine } = await import('../../src/engine/engine')
    const e = new Engine(mupdf)
    const ok = <T>(r: { ok: true; value: T } | { ok: false; error: { code: string } }): T => {
      if (!r.ok) throw new Error(r.error.code)
      return r.value
    }
    ok(e.open('d', fixture('secrets').bytes()))
    const doc = openPdf(mupdf, fixture('secrets').bytes())
    const quads = quadsOf(doc, 0, 'SECRET-ALPHA-7731')
    ok(
      e.apply('d', {
        kind: 'addRedactions',
        items: [
          { page: 0, quads },
          { page: 0, rect: [72, 352, 272, 412] },
          { page: 1, rect: [0, 0, 612, 792] }
        ]
      })
    )
    const list = ok(e.redactionMarks('d'))
    expect(list.map((m) => [m.page, m.text, m.wholePage])).toEqual([
      [0, 'SECRET-ALPHA-7731', false],
      [0, '', false],
      [1, 'Image below contains a secret', true]
    ])
    const r = ok(
      e.apply('d', {
        kind: 'removeRedactions',
        items: [
          { page: 0, ids: [list[0]?.id ?? 0] },
          { page: 1, ids: [list[2]?.id ?? 0] }
        ]
      })
    )
    expect(r.state.undoLabel).toBe('Remove Redaction Marks')
    expect(ok(e.redactionMarks('d')).length).toBe(1)
    ok(e.undo('d'))
    expect(ok(e.redactionMarks('d')).length).toBe(3)
    // Only marks can be removed this way.
    const notes = ok(e.pageAnnotations('d', 0)).filter((a) => a.type === 'Text')
    const bad = e.apply('d', { kind: 'removeRedactions', items: [{ page: 0, ids: notes.map((a) => a.id) }] })
    expect(bad.ok ? null : bad.error.code).toBe('NOT_FOUND')
  })
})
