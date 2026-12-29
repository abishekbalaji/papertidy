import type * as Mupdf from 'mupdf'
import { beforeAll, describe, expect, it } from 'vitest'
import { Engine, type MupdfModule } from '../../src/engine/engine'
import { loadMupdf } from '../../src/engine/core/load-mupdf'
import { fixture } from '../support/fixtures'

// Proves each generated fixture is what the manifest says, so later modules
// can rely on it.

let mupdf: MupdfModule
beforeAll(async () => {
  mupdf = await loadMupdf()
  mupdf.setLog(null)
})

function open(name: string, password?: string): Mupdf.PDFDocument {
  const doc = mupdf.Document.openDocument(fixture(name).bytes(), 'application/pdf').asPDF()
  if (!doc) throw new Error('not a PDF')
  if (password) doc.authenticatePassword(password)
  return doc
}

function pageText(doc: Mupdf.PDFDocument, i: number): string {
  return doc.loadPage(i).toStructuredText('preserve-whitespace').asText()
}

describe('generated fixtures', () => {
  it('signed fixtures (M9): MuPDF reads them without repair; each has its signatures, and the later updates keep the signed bytes', () => {
    const sigs = (doc: Mupdf.PDFDocument): string[] => {
      const out: string[] = []
      const fields = doc.getTrailer().get('Root', 'AcroForm', 'Fields')
      fields.forEach((f) => {
        const v = f.get('V')
        if (v.isDictionary() && v.get('Type').asName() === 'Sig') out.push(v.get('Name').asString())
      })
      return out
    }
    for (const name of [
      'signed',
      'signedChained',
      'signedTampered',
      'signedAnnotated',
      'signedChanged',
      'signedTwice'
    ]) {
      const doc = open(name)
      expect(doc.wasRepaired(), name).toBe(false)
      expect(doc.countPages(), name).toBe(fixture(name).pageCount)
      expect(sigs(doc).length, name).toBe(fixture(name).expect?.signatures)
    }
    expect(sigs(open('signedTwice'))).toEqual(['Grace Hopper', 'Ada Lovelace'])
    const signed = Buffer.from(fixture('signed').bytes())
    for (const name of ['signedAnnotated', 'signedChanged', 'signedTwice'])
      expect(Buffer.from(fixture(name).bytes()).subarray(0, signed.length).equals(signed), name).toBe(true)
    const tampered = Buffer.from(fixture('signedTampered').bytes())
    expect(tampered.length).toBe(signed.length)
    expect(tampered.compare(signed)).not.toBe(0)
  })

  it.each(['simple', 'pages500', 'pages1500', 'nonLatinGenerated', 'userPassword'])(
    '%s: page count and known text',
    (name) => {
      const f = fixture(name)
      const doc = open(name, f.userPassword)
      expect(doc.countPages()).toBe(f.pageCount)
      for (const [page, fragments] of Object.entries(f.textByPage ?? {})) {
        const text = pageText(doc, Number(page))
        for (const frag of fragments) expect(text).toContain(frag)
      }
    }
  )

  it('simple has a title', () => {
    expect(open('simple').getMetaData('info:Title')).toBe('Simple text fixture')
  })

  it('mixed sizes match', () => {
    const doc = open('mixedSizes')
    const sizes = fixture('mixedSizes').expect?.['sizes'] as { width: number; height: number }[]
    sizes.forEach((s, i) => {
      const [x0, y0, x1, y1] = doc.loadPage(i).getBounds()
      expect([x1 - x0, y1 - y0]).toEqual([s.width, s.height])
    })
  })

  it('rotated/cropped pages carry /Rotate, /CropBox and an offset /MediaBox', () => {
    const doc = open('rotatedCropped')
    const pages = fixture('rotatedCropped').expect?.['pages'] as Record<string, unknown>[]
    pages.forEach((p, i) => {
      const obj = doc.findPage(i)
      if (p['rotate'] !== undefined) expect(obj.get('Rotate').asNumber()).toBe(p['rotate'])
      if (p['cropBox']) expect(obj.get('CropBox').asJS()).toEqual(p['cropBox'])
      if (p['mediaBox']) expect(obj.get('MediaBox').asJS()).toEqual(p['mediaBox'])
    })
  })

  it('encryption fixtures behave as described', () => {
    const user = fixture('userPassword')
    const engine = new Engine(mupdf)
    expect(engine.open('u', user.bytes())).toMatchObject({ ok: false, error: { code: 'PASSWORD_REQUIRED' } })
    expect(engine.open('u', user.bytes(), user.userPassword)).toMatchObject({ ok: true })
    const restricted = engine.open('r', fixture('ownerRestricted').bytes())
    expect(restricted).toMatchObject({
      ok: true,
      value: { encrypted: true, permissions: fixture('ownerRestricted').expect?.['permissions'] }
    })
  })

  it('forms fixture has every field type', () => {
    const doc = open('forms')
    const widgets = doc.loadPage(0).getWidgets()
    const types = new Set(widgets.map((w) => w.getFieldType()))
    expect([...types].sort()).toEqual([
      'button',
      'checkbox',
      'combobox',
      'listbox',
      'radiobutton',
      'signature',
      'text'
    ])
    const byName = new Map(widgets.map((w) => [w.getName(), w]))
    expect(byName.get('name')?.getValue()).toBe('Ada Lovelace')
    expect(byName.get('color')?.getValue()).toBe('Green')
    expect(byName.get('zip')?.isComb()).toBe(true)
    expect(byName.get('notes')?.isMultiline()).toBe(true)
    expect(widgets.filter((w) => w.isRadioButton())).toHaveLength(2)
    // Every widget has an appearance stream.
    for (const w of widgets) expect(w.getObject().get('AP').isNull(), w.getName()).toBe(false)
  })

  it('annotated fixture has the expected annotations with appearances and a reply', () => {
    const page = open('annotated').loadPage(0)
    const annots = page.getAnnotations()
    expect(annots.map((a) => a.getType())).toEqual(fixture('annotated').expect?.['annotationTypes'])
    for (const a of annots) expect(a.getObject().get('AP').isNull(), a.getType()).toBe(false)
    expect(annots.some((a) => !a.getObject().get('IRT').isNull())).toBe(true)
  })

  it('outline fixture has two levels', () => {
    const outline = open('outline').loadOutline()
    expect(outline?.map((o) => o.title)).toEqual(['Part One', 'Part Two'])
    expect(outline?.[0]?.down?.map((o) => o.title)).toEqual(['Chapter 2', 'Chapter 3'])
    expect(outline?.[1]?.page).toBe(3)
  })

  it('attachments fixture embeds two files', () => {
    const doc = open('attachments')
    const files = doc.getEmbeddedFiles()
    const expected = fixture('attachments').expect?.['attachments'] as Record<string, string>
    expect(Object.keys(files).sort()).toEqual(Object.keys(expected).sort())
    for (const [name, body] of Object.entries(expected)) {
      const ref = files[name]
      if (!ref) throw new Error(name)
      expect(doc.getEmbeddedFileContents(ref)?.asString()).toBe(body)
    }
  })

  it('scanned fixture has no text layer', () => {
    const doc = open('scanned')
    for (let i = 0; i < doc.countPages(); i++) expect(pageText(doc, i).trim()).toBe('')
  })

  it('huge images fixture embeds the big images', () => {
    const doc = open('hugeImages')
    const sizes: number[][] = []
    for (let i = 0; i < doc.countPages(); i++) {
      doc
        .findPage(i)
        .get('Resources')
        .get('XObject')
        .forEach((x) => {
          sizes.push([x.get('Width').asNumber(), x.get('Height').asNumber()])
        })
    }
    expect(sizes).toEqual(fixture('hugeImages').expect?.['images'])
  })

  it('secrets fixture contains every secret (precondition for redaction tests)', () => {
    const f = fixture('secrets')
    const doc = open('secrets')
    const text = pageText(doc, 0)
    for (const s of f.secrets ?? []) {
      if (s.kind === 'text' || s.kind === 'hidden-text') expect(text).toContain(s.text)
      if (s.kind === 'metadata') expect(doc.getMetaData('info:Subject')).toBe(s.text)
      if (s.kind === 'annotation') expect(doc.loadPage(0).getAnnotations()[0]?.getContents()).toBe(s.text)
      if (s.kind !== 'metadata') expect(s.rect).not.toBeNull()
    }
    // The image secret exists only as pixels.
    expect(pageText(doc, 1)).not.toContain('SECRET-CHARLIE')
  })

  it('broken fixtures fail cleanly', () => {
    const engine = new Engine(mupdf)
    expect(engine.open('n', fixture('notPdf').bytes())).toMatchObject({
      ok: false,
      error: { code: 'NOT_A_PDF' }
    })
    const t = engine.open('t', fixture('truncated').bytes())
    if (t.ok) expect(t.value.repaired).toBe(true)
    else expect(t.error.code).toBe('CORRUPT')
  })
})
