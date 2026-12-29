import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import type * as Mupdf from 'mupdf'
import type { MupdfModule } from '../../src/engine/engine'
import {
  PdfName,
  addImagePage,
  addWidget,
  DocBuilder,
  filler,
  gradientPixmap,
  pdfString,
  renderPagesGray,
  toPdfValue
} from './builders'
import {
  FIXTURE_VERSION,
  type FixtureEntry,
  type FixtureManifest,
  type Rect,
  type SecretSpec
} from './manifest'
import { sanitizeFixture } from './sanitize'
import { scanFixtures } from './scans'
import { optimizeFixtures } from './optimize'
import { propertiesFixtures } from './properties'
import { convertFixtures } from './convert'
import { compareFixtures } from './compare'
import { structureFixtures } from './structure'
import { printFixtures } from './print'
import { textEditFixtures } from './text-edit'
import { exportTableFixtures } from './export-tables'
import { signedFixtures } from './signed'

export const GENERATED_DIR = join(__dirname, '..', '..', 'tests', 'fixtures', 'generated')
export const MANIFEST_PATH = join(GENERATED_DIR, 'manifest.json')

type Out = Record<string, FixtureEntry>

function write(
  name: string,
  file: string,
  bytes: Uint8Array,
  entry: Omit<FixtureEntry, 'file'>,
  out: Out
): void {
  writeFileSync(join(GENERATED_DIR, file), bytes)
  out[name] = { file, ...entry }
}

function withBuilder<T>(mupdf: MupdfModule, fn: (b: DocBuilder) => T): T {
  const b = new DocBuilder(mupdf)
  try {
    return fn(b)
  } finally {
    b.destroy()
  }
}

function longDoc(mupdf: MupdfModule, pages: number): Uint8Array {
  return withBuilder(mupdf, (b) => {
    for (let i = 0; i < pages; i++) {
      const lines = [`Page ${i + 1} of ${pages}`, '']
      for (let l = 0; l < 30; l++) lines.push(filler(i * 31 + l, 11))
      b.addTextPage(lines)
    }
    // A few outline entries so navigation has something to chew on.
    const it = b.doc.outlineIterator()
    for (let i = 0; i < pages; i += Math.max(1, Math.floor(pages / 10))) {
      it.insert({
        title: `Section at page ${i + 1}`,
        uri: b.doc.formatLinkURI(new mupdf.LinkDestination(0, i, 'Fit')),
        open: false
      })
    }
    return b.save()
  })
}

/** Finds the bbox of `text` on a page via search, in MuPDF page space. */
function findRect(mupdf: MupdfModule, bytes: Uint8Array, page: number, text: string): Rect {
  const doc = mupdf.Document.openDocument(bytes, 'application/pdf')
  try {
    const hits = doc.loadPage(page).search(text, '')
    const quads = hits[0]
    if (!quads || quads.length === 0) throw new Error(`fixture bug: "${text}" not found on page ${page}`)
    const xs = quads.flatMap((q) => [q[0], q[2], q[4], q[6]])
    const ys = quads.flatMap((q) => [q[1], q[3], q[5], q[7]])
    return [Math.min(...xs), Math.min(...ys), Math.max(...xs), Math.max(...ys)]
  } finally {
    doc.destroy()
  }
}

/** Deterministic pseudo-random numbers in [0, n). */
function lcg(seed: number): (n: number) => number {
  let x = seed >>> 0
  return (n) => {
    x = (x * 1103515245 + 12345) >>> 0
    return (x / 0xffffffff) * n
  }
}

export async function generateFixtures(mupdf: MupdfModule): Promise<FixtureManifest> {
  mkdirSync(GENERATED_DIR, { recursive: true })
  const out: Out = {}

  // --- simple text -----------------------------------------------------
  const simpleLines = ['Hello Folio', 'The quick brown fox jumps over the lazy dog.', filler(1, 12)]
  const simple = withBuilder(mupdf, (b) => {
    b.addTextPage(simpleLines)
    b.addTextPage(['Second page', filler(2, 12)])
    b.doc.setMetaData('info:Title', 'Simple text fixture')
    return b.save()
  })
  write(
    'simple',
    'simple.pdf',
    simple,
    {
      description: 'Two pages of Helvetica text with a title',
      pageCount: 2,
      textByPage: { 0: ['Hello Folio', 'quick brown fox'], 1: ['Second page'] },
      expect: { title: 'Simple text fixture' }
    },
    out
  )

  // --- long documents ---------------------------------------------------
  for (const n of [500, 1500]) {
    write(
      `pages${n}`,
      `pages-${n}.pdf`,
      longDoc(mupdf, n),
      {
        description: `${n} text pages with an outline`,
        pageCount: n,
        textByPage: { 0: [`Page 1 of ${n}`], [n - 1]: [`Page ${n} of ${n}`] }
      },
      out
    )
  }

  // --- mixed page sizes -------------------------------------------------
  const sizes: [string, number, number][] = [
    ['A4', 595, 842],
    ['Letter', 612, 792],
    ['Legal', 612, 1008],
    ['A3 landscape', 1191, 842],
    ['Business card', 252, 144],
    ['Banner 200in', 14400, 720]
  ]
  write(
    'mixedSizes',
    'mixed-sizes.pdf',
    withBuilder(mupdf, (b) => {
      for (const [name, w, h] of sizes) b.addTextPage([name], { width: w, height: h })
      return b.save()
    }),
    {
      description: 'Pages of different sizes, including a very wide banner',
      pageCount: sizes.length,
      expect: { sizes: sizes.map(([name, width, height]) => ({ name, width, height })) }
    },
    out
  )

  // --- rotation and box offsets ------------------------------------------
  write(
    'rotatedCropped',
    'rotated-cropped.pdf',
    withBuilder(mupdf, (b) => {
      for (const rot of [0, 90, 180, 270] as const)
        b.addTextPage([`Rotate ${rot}`, 'TOP-LEFT MARKER'], { rotate: rot })
      // Non-zero CropBox.
      const cropIdx = b.addTextPage(['CropBox page', 'TOP-LEFT MARKER'])
      // PDF user space directly: setPageBox() takes MuPDF page space (S7).
      b.doc.findPage(cropIdx).put('CropBox', [50, 40, 562, 752])
      // MediaBox with a non-zero origin.
      const content = `BT /F1 12 Tf 172 820 Td ${pdfString('Offset MediaBox')} Tj 0 -16 Td ${pdfString('TOP-LEFT MARKER')} Tj ET`
      b.addRawPage([100, 100, 712, 892], content)
      // Rotated and cropped together.
      const both = b.addTextPage(['Rotate 90 + CropBox', 'TOP-LEFT MARKER'], { rotate: 90 })
      b.doc.findPage(both).put('CropBox', [36, 36, 576, 756])
      return b.save()
    }),
    {
      description: '/Rotate 0/90/180/270, a non-zero CropBox, an offset MediaBox, and rotate + crop',
      pageCount: 7,
      expect: {
        pages: [
          { rotate: 0 },
          { rotate: 90 },
          { rotate: 180 },
          { rotate: 270 },
          { cropBox: [50, 40, 562, 752] },
          { mediaBox: [100, 100, 712, 892] },
          { rotate: 90, cropBox: [36, 36, 576, 756] }
        ],
        marker: 'TOP-LEFT MARKER'
      }
    },
    out
  )

  // --- encryption ----------------------------------------------------------
  write(
    'userPassword',
    'encrypted-user.pdf',
    withBuilder(mupdf, (b) => {
      b.addTextPage(['Encrypted with a user password'])
      return b.save('compress,garbage,encrypt=aes-256,user-password=folio-user,owner-password=folio-owner')
    }),
    {
      description: 'AES-256, user password "folio-user", owner password "folio-owner"',
      pageCount: 1,
      userPassword: 'folio-user',
      ownerPassword: 'folio-owner',
      textByPage: { 0: ['Encrypted with a user password'] }
    },
    out
  )

  // permissions=0 → nothing allowed (bits 1-2 reserved).
  write(
    'ownerRestricted',
    'owner-restricted.pdf',
    withBuilder(mupdf, (b) => {
      b.addTextPage(['Restricted: no print, copy or edit'])
      return b.save('compress,garbage,encrypt=aes-256,owner-password=folio-owner,permissions=0')
    }),
    {
      description: 'Opens without a password; owner password "folio-owner"; no permissions granted',
      pageCount: 1,
      ownerPassword: 'folio-owner',
      expect: { permissions: { print: false, copy: false, edit: false, annotate: false } }
    },
    out
  )

  // --- forms ---------------------------------------------------------------
  write(
    'forms',
    'forms-all-fields.pdf',
    withBuilder(mupdf, (b) => {
      b.addTextPage(['Form with every field type'])
      const page = b.doc.loadPage(0)
      const da = '/Helv 12 Tf 0 g'
      const fields: { name: string; type: string }[] = []
      const add = (rect: Mupdf.Rect, field: Record<string, unknown>, label: string, type: string): void => {
        addWidget(b, page, rect, { DA: da, ...field })
        fields.push({ name: label, type })
      }
      add([72, 120, 300, 140], { FT: new PdfName('Tx'), T: 'name', V: 'Ada Lovelace' }, 'name', 'text')
      add(
        [72, 150, 300, 210],
        { FT: new PdfName('Tx'), T: 'notes', Ff: 1 << 12, V: 'Line one\nLine two' },
        'notes',
        'text-multiline'
      )
      add(
        [72, 220, 232, 240],
        { FT: new PdfName('Tx'), T: 'zip', Ff: 1 << 24, MaxLen: 8 },
        'zip',
        'text-comb'
      )
      add([72, 250, 232, 270], { FT: new PdfName('Tx'), T: 'short', MaxLen: 5 }, 'short', 'text-maxlen')
      const off = new PdfName('Off')
      add([72, 280, 88, 296], { FT: new PdfName('Btn'), T: 'agree', V: off, AS: off }, 'agree', 'checkbox')
      add(
        [72, 340, 232, 360],
        { FT: new PdfName('Ch'), T: 'color', Ff: 1 << 17, Opt: ['Red', 'Green', 'Blue'], V: 'Green' },
        'color',
        'combo'
      )
      add(
        [72, 370, 232, 430],
        { FT: new PdfName('Ch'), T: 'fruits', Ff: 1 << 21, Opt: ['Apple', 'Banana', 'Cherry'] },
        'fruits',
        'listbox'
      )
      add([72, 450, 300, 500], { FT: new PdfName('Sig'), T: 'signature' }, 'signature', 'signature')
      add(
        [320, 120, 420, 145],
        {
          FT: new PdfName('Btn'),
          T: 'reset',
          Ff: 1 << 16,
          MK: { CA: 'Reset' },
          A: { S: new PdfName('ResetForm') }
        },
        'reset',
        'pushbutton'
      )

      // Radio group: one parent field, two widget kids.
      const parent = b.doc.addObject({
        FT: b.doc.newName('Btn'),
        T: b.doc.newString('size'),
        Ff: (1 << 15) | (1 << 14),
        Kids: [],
        V: b.doc.newName('Off')
      })
      const fieldsArr = b.doc.getTrailer().get('Root').get('AcroForm').get('Fields')
      fieldsArr.push(parent)
      for (const [i, opt] of ['Small', 'Large'].entries()) {
        addWidget(
          b,
          page,
          [72 + i * 60, 310, 88 + i * 60, 326],
          { DA: da, AS: off, AP: { N: { [opt]: null, Off: null } } },
          parent
        )
      }
      fields.push({ name: 'size', type: 'radio' })

      for (const w of page.getWidgets()) w.update()
      return b.save('compress,garbage,appearance=all')
    }),
    {
      description:
        'AcroForm with text (single, multiline, comb, maxlen), checkbox, radio group, combo, list box, signature field and push button',
      pageCount: 1,
      expect: {
        fields: ['name', 'notes', 'zip', 'short', 'agree', 'color', 'fruits', 'signature', 'reset', 'size'],
        values: { name: 'Ada Lovelace', color: 'Green' }
      }
    },
    out
  )

  // --- more forms (M6): tab order, flags, custom values, scripts ------------------
  write(
    'formsExtra',
    'forms-extra.pdf',
    withBuilder(mupdf, (b) => {
      b.addTextPage([
        'Form, page 1',
        '',
        'Name (required)',
        '',
        'ID',
        '',
        'Subscribe',
        '',
        'Plan',
        '',
        'Colours'
      ])
      b.addTextPage(['Form, page 2', '', 'Notes', '', 'Country', '', 'Agree'])
      const d = b.doc
      const da = '/Helv 12 Tf 0 g'
      const p0 = d.loadPage(0)
      const p1 = d.loadPage(1)
      const js = (code: string): Record<string, unknown> => ({ S: new PdfName('JavaScript'), JS: code })
      // Created out of reading order: tab order by row (/Tabs R) must still be top to bottom.
      addWidget(b, p0, [72, 600, 300, 620], {
        DA: da,
        FT: new PdfName('Tx'),
        T: 'total',
        V: '10',
        // Scripts that would change the value if they ever ran.
        AA: {
          K: js('event.value = "SCRIPT RAN";'),
          F: js('event.value = "SCRIPT RAN";'),
          V: js('event.value = "SCRIPT RAN";'),
          C: js('event.value = "SCRIPT RAN";')
        }
      })
      addWidget(b, p0, [72, 100, 300, 120], { DA: da, FT: new PdfName('Tx'), T: 'name', Ff: 1 << 1 })
      addWidget(b, p0, [72, 140, 300, 160], { DA: da, FT: new PdfName('Tx'), T: 'id', Ff: 1, V: 'X-1' })
      const off = new PdfName('Off')
      addWidget(b, p0, [72, 180, 88, 196], {
        DA: da,
        FT: new PdfName('Btn'),
        T: 'subscribe',
        V: off,
        AS: off,
        AP: { N: { Subscribed: null, Off: null } }
      })
      const plan = d.addObject({
        FT: d.newName('Btn'),
        T: d.newString('plan'),
        Ff: (1 << 15) | (1 << 14),
        Kids: [],
        V: d.newName('Off')
      })
      d.getTrailer().get('Root', 'AcroForm', 'Fields').push(plan)
      for (const [i, opt] of ['basic', 'pro'].entries()) {
        addWidget(
          b,
          p0,
          [72 + i * 80, 220, 88 + i * 80, 236],
          { DA: da, AS: off, AP: { N: { [opt]: null, Off: null } } },
          plan
        )
      }
      addWidget(b, p0, [72, 260, 232, 330], {
        DA: da,
        FT: new PdfName('Ch'),
        T: 'colors',
        Ff: 1 << 21,
        Opt: ['Red', 'Green', 'Blue', 'Cyan']
      })
      addWidget(b, p1, [72, 100, 400, 160], { DA: da, FT: new PdfName('Tx'), T: 'notes', Ff: 1 << 12 })
      addWidget(b, p1, [72, 180, 232, 200], {
        DA: da,
        FT: new PdfName('Ch'),
        T: 'country',
        Ff: (1 << 17) | (1 << 18),
        Opt: ['France', 'Germany', 'India']
      })
      addWidget(b, p1, [72, 220, 88, 236], { DA: da, FT: new PdfName('Btn'), T: 'agree', V: off, AS: off })
      for (const p of [0, 1]) d.findPage(p).put('Tabs', d.newName('R'))
      // Document-level scripts.
      const root = d.getTrailer().get('Root')
      root.put(
        'Names',
        d.addObject({
          JavaScript: d.addObject({
            Names: [d.newString('init'), toPdfValue(b, js('app.alert("doc script");'))]
          })
        })
      )
      root.put('OpenAction', toPdfValue(b, js('app.alert("open script");')))
      for (const p of [0, 1]) for (const w of d.loadPage(p).getWidgets()) w.update()
      return b.save('compress,garbage,appearance=all')
    }),
    {
      description:
        'Two pages with /Tabs R: required, read-only, custom check-box value, radio group, multi-select list, editable combo; field and document JavaScript (M6)',
      pageCount: 2,
      expect: {
        tabOrder: ['name', 'id', 'subscribe', 'plan', 'plan', 'colors', 'total', 'notes', 'country', 'agree']
      }
    },
    out
  )

  // --- XFA (M6): hybrid (AcroForm + XFA) and pure XFA ---------------------------
  const xfaParts = (b: DocBuilder, data: string): Mupdf.PDFObject => {
    const arr = b.doc.newArray()
    const part = (name: string, xml: string): void => {
      arr.push(b.doc.newString(name))
      arr.push(b.doc.addStream(xml, {}))
    }
    part('preamble', '<xdp:xdp xmlns:xdp="http://ns.adobe.com/xdp/">')
    part(
      'template',
      '<template xmlns="http://www.xfa.org/schema/xfa-template/3.3/"><subform name="form1"><field name="hybridName"/></subform></template>'
    )
    part(
      'datasets',
      `<xfa:datasets xmlns:xfa="http://www.xfa.org/schema/xfa-data/1.0/"><xfa:data><form1><hybridName>${data}</hybridName></form1></xfa:data></xfa:datasets>`
    )
    part('postamble', '</xdp:xdp>')
    return arr
  }
  write(
    'xfaHybrid',
    'xfa-hybrid.pdf',
    withBuilder(mupdf, (b) => {
      b.addTextPage(['Hybrid XFA form', '', 'Name'])
      const page = b.doc.loadPage(0)
      addWidget(b, page, [72, 140, 300, 160], {
        DA: '/Helv 12 Tf 0 g',
        FT: new PdfName('Tx'),
        T: 'hybridName',
        V: 'from AcroForm'
      })
      b.doc.getTrailer().get('Root', 'AcroForm').put('XFA', xfaParts(b, 'from XFA'))
      for (const w of page.getWidgets()) w.update()
      return b.save('compress,garbage,appearance=all')
    }),
    { description: 'An AcroForm with an /XFA part whose data differs (M6)', pageCount: 1 },
    out
  )
  write(
    'xfaPure',
    'xfa-pure.pdf',
    withBuilder(mupdf, (b) => {
      b.addTextPage([
        'Please wait...',
        'If this message is not eventually replaced by the proper contents of the document,',
        'your PDF viewer may not be able to display this type of document.'
      ])
      const root = b.doc.getTrailer().get('Root')
      root.put('AcroForm', b.doc.addObject({ Fields: [], XFA: xfaParts(b, '') }))
      root.put('NeedsRendering', true)
      return b.save('compress,garbage')
    }),
    { description: 'A pure XFA form: no AcroForm fields, /NeedsRendering (M6)', pageCount: 1 },
    out
  )

  // --- content editing (M8) ---------------------------------------------------
  write(
    'contentEdit',
    'content-edit.pdf',
    withBuilder(mupdf, (b) => {
      const { doc } = b
      const solid = (w: number, h: number, rgb: [number, number, number]): Mupdf.PDFObject => {
        const pm = new mupdf.Pixmap(mupdf.ColorSpace.DeviceRGB, [0, 0, w, h], false)
        const px = pm.getPixels()
        for (let i = 0; i < w * h; i++) px.set(rgb, i * 3)
        return doc.addImage(new mupdf.Image(pm))
      }
      const imA = solid(8, 4, [220, 20, 20])
      const imB = solid(8, 4, [20, 20, 220])
      const helv = doc.addSimpleFont(new mupdf.Font('Helvetica'))
      const form = doc.addStream('q 100 0 0 80 0 0 cm /ImA Do Q', {
        Type: 'XObject',
        Subtype: 'Form',
        BBox: [0, 0, 100, 80],
        Resources: { XObject: { ImA: imA } }
      })
      const res = doc.addObject({ Font: { F1: helv }, XObject: { ImA: imA, ImB: imB, Fm1: form } })
      // Page 0: images drawn every way, plus text and tokens a tokenizer can trip on.
      // The inline image's data holds the bytes "EI" followed by a non-space.
      const latin1 = (str: string): Uint8Array => Uint8Array.from(str, (c) => c.charCodeAt(0))
      const page0 = latin1(
        [
          'BT /F1 14 Tf 72 740 Td (Content edit fixture) Tj ET',
          'q 120 0 0 60 72 600 cm /ImA Do Q',
          'q 1 0 0 1 300 600 cm q 100 0 0 50 0 0 cm /ImB Do Q Q',
          'q 60 0 0 30 72 500 cm /ImA Do Q',
          'q 80 0 0 40 300 500 cm BI /W 2 /H 2 /CS /G /BPC 8 ID \x00EI\xff EI Q',
          'q 1 0 0 1 72 380 cm /Fm1 Do Q',
          '0 0.6 0 rg 300 380 100 60 re f',
          'BT /F1 10 Tf 72 300 Td (A string with \\) a paren, a % sign and \\(nested\\) ones) Tj ET',
          '% a comment line with q Q cm /ImA Do in it',
          '[3 1] 0 d 0 0 0 RG 72 280 m 300 280 l S',
          'BT /F1 10 Tf 72 260 Td <48657820737472696e67> Tj ET'
        ].join('\n')
      )
      doc.insertPage(-1, doc.addPage([0, 0, 612, 792], 0, res, page0))
      // Page 1: /Rotate 90 with one image.
      doc.insertPage(-1, doc.addPage([0, 0, 612, 792], 90, res, 'q 200 0 0 100 100 100 cm /ImB Do Q'))
      // Page 2: content in two streams split inside an operation, resources inherited from /Pages.
      doc.insertPage(-1, doc.addPage([0, 0, 612, 792], 0, res, ''))
      const p2 = doc.findPage(2)
      p2.put('Contents', [doc.addStream('q 150 0 0 75 72 600 cm', {}), doc.addStream('/ImA Do Q', {})])
      p2.delete('Resources')
      doc.getTrailer().get('Root', 'Pages').put('Resources', res)
      return b.save('compress,garbage')
    }),
    {
      description:
        'M8 content editing: images drawn twice, nested cm, an inline image, an image in a form, tricky strings, a rotated page, split content streams with inherited resources',
      pageCount: 3,
      textByPage: {
        0: ['Content edit fixture', 'A string with ) a paren, a % sign and (nested) ones', 'Hex string']
      },
      expect: {
        // Image placements by page (top-level ones are editable; the one in Fm1 is not).
        images: { 0: 5, 1: 1, 2: 1 },
        editable: { 0: 4, 1: 1, 2: 1 }
      }
    },
    out
  )

  // --- annotations -----------------------------------------------------------
  write(
    'annotated',
    'annotated.pdf',
    withBuilder(mupdf, (b) => {
      b.addTextPage(['Annotated document', 'Highlight this sentence please.', filler(5, 12)])
      const page = b.doc.loadPage(0)
      const target = page.search('Highlight this sentence', '')
      const hl = page.createAnnotation('Highlight')
      hl.setQuadPoints(target[0] ?? [])
      hl.setColor([1, 1, 0])
      hl.setAuthor('Fixture')
      const ink = page.createAnnotation('Ink')
      ink.setInkList([
        [
          [100, 300],
          [150, 280],
          [200, 320],
          [250, 290]
        ]
      ])
      ink.setColor([0, 0, 1])
      const sq = page.createAnnotation('Square')
      sq.setRect([300, 300, 400, 380])
      sq.setColor([1, 0, 0])
      const ft = page.createAnnotation('FreeText')
      ft.setRect([72, 400, 300, 440])
      ft.setContents('Free text note')
      ft.setDefaultAppearance('Helv', 12, [0, 0, 0])
      const note = page.createAnnotation('Text')
      note.setRect([500, 72, 520, 92])
      note.setContents('Sticky note')
      note.setAuthor('Fixture')
      const reply = page.createAnnotation('Text')
      reply.setRect([500, 72, 520, 92])
      reply.setContents('A reply')
      reply.getObject().put('IRT', note.getObject())
      const stamp = page.createAnnotation('Stamp')
      stamp.setRect([350, 450, 550, 520])
      stamp.setIcon('Approved')
      for (const a of page.getAnnotations()) a.update()
      return b.save()
    }),
    {
      description: 'Highlight, ink, square, free text, sticky note with a reply (IRT) and an Approved stamp',
      pageCount: 1,
      expect: { annotationTypes: ['Highlight', 'Ink', 'Square', 'FreeText', 'Text', 'Text', 'Stamp'] }
    },
    out
  )

  // --- foreign annotations (M4): written the way other apps write them -------
  write(
    'foreignAnnots',
    'foreign-annotations.pdf',
    withBuilder(mupdf, (b) => {
      b.addTextPage(['Foreign annotations made by other apps', filler(60, 12)])
      const doc = b.doc
      const str = (v: string): Mupdf.PDFObject => doc.newString(v)
      const helv = b.resources.get('Font', 'F1')
      const form = (
        w: number,
        h: number,
        content: string,
        res: Record<string, unknown> = {}
      ): Mupdf.PDFObject =>
        doc.addStream(content, { Type: 'XObject', Subtype: 'Form', BBox: [0, 0, w, h], Resources: res })
      const annots = doc.newArray()
      doc.findPage(0).put('Annots', annots)
      const add = (dict: Record<string, unknown>): Mupdf.PDFObject => {
        const ref = doc.addObject({ Type: 'Annot', F: 4, ...dict })
        annots.push(ref)
        return ref
      }
      const dates = { CreationDate: str('D:20250102030405Z'), M: str('D:20250102030405Z') }
      // PDF user space below (y up). 1. Acrobat-style cloudy square with its own (magenta) appearance.
      add({
        Subtype: 'Square',
        Rect: [72, 600, 172, 680],
        C: [0, 0, 1],
        BS: { W: 2 },
        BE: { S: 'C', I: 1 },
        T: str('Acrobat User'),
        NM: str('acro-square-1'),
        Contents: str('Cloudy box from Acrobat'),
        ...dates,
        AP: { N: form(100, 80, '1 0 1 rg 0 0 100 80 re f') }
      })
      // 2. Preview-style highlight: quads plus its own multiply appearance.
      const gs = doc.addObject({ Type: 'ExtGState', BM: 'Multiply' })
      add({
        Subtype: 'Highlight',
        Rect: [72, 714, 300, 734],
        QuadPoints: [72, 734, 300, 734, 72, 714, 300, 714],
        C: [1, 1, 0],
        T: str('Preview User'),
        NM: str('preview-highlight-1'),
        ...dates,
        AP: { N: form(228, 20, '/G0 gs 1 1 0 rg 0 0 228 20 re f', { ExtGState: { G0: gs } }) }
      })
      // 3. A file attachment (a type PaperTidy doesn't edit).
      const file = doc.addStream('notes from another app', { Type: 'EmbeddedFile' })
      add({
        Subtype: 'FileAttachment',
        Rect: [500, 600, 520, 620],
        Name: 'PushPin',
        Contents: str('Attached notes'),
        T: str('Acrobat User'),
        FS: { Type: 'Filespec', F: str('notes.txt'), EF: { F: file } },
        AP: { N: form(20, 20, '0.4 g 2 2 16 16 re f') }
      })
      // 4. An insertion mark (caret), also not editable in PaperTidy.
      add({
        Subtype: 'Caret',
        Rect: [300, 690, 312, 702],
        C: [0, 0, 1],
        Contents: str('insert a word here'),
        AP: { N: form(12, 12, '0 0 1 rg 0 0 m 12 0 l 6 12 l f') }
      })
      // 5. A note with a pop-up, a reply and a review state.
      const noteAp = form(20, 20, '1 0.9 0.3 rg 0 0 20 20 re f')
      const note = add({
        Subtype: 'Text',
        Rect: [540, 700, 560, 720],
        Name: 'Comment',
        Contents: str('Please review'),
        T: str('Acrobat User'),
        NM: str('acro-note-1'),
        ...dates,
        AP: { N: noteAp }
      })
      const popup = add({ Subtype: 'Popup', Rect: [560, 600, 760, 700], Parent: note, Open: false })
      note.put('Popup', popup)
      add({
        Subtype: 'Text',
        Rect: [540, 700, 560, 720],
        IRT: note,
        RT: 'R',
        Contents: str('Looks good'),
        T: str('Second Reviewer'),
        ...dates,
        AP: { N: noteAp }
      })
      add({
        Subtype: 'Text',
        Rect: [540, 700, 560, 720],
        IRT: note,
        State: str('Accepted'),
        StateModel: str('Review'),
        Contents: str('Accepted set by Second Reviewer'),
        T: str('Second Reviewer'),
        AP: { N: noteAp }
      })
      // 6. A locked free-text box (flag 128 = Locked).
      add({
        Subtype: 'FreeText',
        Rect: [72, 450, 300, 500],
        F: 4 | 128,
        DA: str('0 0 1 rg /Helv 14 Tf'),
        Contents: str('Locked text box'),
        T: str('Acrobat User'),
        AP: {
          N: form(228, 50, 'BT /Helv 14 Tf 0 0 1 rg 4 20 Td (Locked text box) Tj ET', {
            Font: { Helv: helv }
          })
        }
      })
      // 7. Ink without an appearance stream (some apps leave it to the viewer).
      add({
        Subtype: 'Ink',
        Rect: [95, 295, 205, 355],
        InkList: [[100, 300, 150, 350, 200, 300]],
        C: [0, 0.5, 0],
        BS: { W: 3 }
      })
      return b.save('compress')
    }),
    {
      description:
        'Annotations as other apps write them: own appearances, cloudy border, attachment, caret, note with pop-up, reply and review state, locked free text, ink without /AP',
      pageCount: 1,
      expect: {
        annotationTypes: [
          'Square',
          'Highlight',
          'FileAttachment',
          'Caret',
          'Text',
          'Text',
          'Text',
          'FreeText',
          'Ink'
        ],
        squareRect: [72, 112, 172, 192]
      }
    },
    out
  )

  // --- outline -------------------------------------------------------------
  write(
    'outline',
    'outline.pdf',
    withBuilder(mupdf, (b) => {
      for (let i = 0; i < 6; i++) b.addTextPage([`Chapter ${i + 1}`, filler(40 + i, 12)])
      const it = b.doc.outlineIterator()
      const dest = (p: number): string => b.doc.formatLinkURI(new mupdf.LinkDestination(0, p, 'Fit'))
      it.insert({ title: 'Part One', uri: dest(0), open: true })
      it.insert({ title: 'Part Two', uri: dest(3), open: true })
      // insert() adds before the iterator position and stays there.
      it.prev()
      it.prev()
      it.down()
      it.insert({ title: 'Chapter 2', uri: dest(1), open: false })
      it.insert({ title: 'Chapter 3', uri: dest(2), open: false })
      return b.save()
    }),
    {
      description: 'Six pages with a two-level outline',
      pageCount: 6,
      expect: {
        outline: [
          { title: 'Part One', page: 0, children: ['Chapter 2', 'Chapter 3'] },
          { title: 'Part Two', page: 3 }
        ]
      }
    },
    out
  )

  // --- attachments ---------------------------------------------------------
  write(
    'attachments',
    'attachments.pdf',
    withBuilder(mupdf, (b) => {
      b.addTextPage(['Document with attachments'])
      const when = new Date('2026-01-01T00:00:00Z')
      for (const [name, mime, body] of [
        ['notes.txt', 'text/plain', 'Attached notes'],
        ['data.csv', 'text/csv', 'a,b\n1,2\n']
      ] as const) {
        b.doc.insertEmbeddedFile(name, b.doc.addEmbeddedFile(name, mime, body, when, when))
      }
      return b.save()
    }),
    {
      description: 'Two embedded files: notes.txt and data.csv',
      pageCount: 1,
      expect: { attachments: { 'notes.txt': 'Attached notes', 'data.csv': 'a,b\n1,2\n' } }
    },
    out
  )

  // --- "scanned" (image-only) -----------------------------------------------
  const scannedSource = withBuilder(mupdf, (b) => {
    b.addTextPage(['Scanned page one', 'This text exists only as pixels.', filler(9, 10)], { fontSize: 14 })
    b.addTextPage(['Scanned page two', filler(10, 10)], { fontSize: 14 })
    return b.save()
  })
  write(
    'scanned',
    'scanned-image-only.pdf',
    withBuilder(mupdf, (b) => {
      for (const pm of renderPagesGray(mupdf, scannedSource, 150)) {
        try {
          addImagePage(b, new mupdf.Image(pm), 612, 792)
        } finally {
          pm.destroy()
        }
      }
      return b.save()
    }),
    {
      description: 'Two text pages rasterized at 150 dpi grayscale; no text layer',
      pageCount: 2,
      expect: { textLayer: false, ocrText: ['Scanned page one', 'Scanned page two'] }
    },
    out
  )

  // --- scans for OCR (M11) ----------------------------------------------------
  for (const f of scanFixtures(mupdf)) write(f.name, f.file, f.bytes, f.entry, out)

  // --- optimize and compress (M12) -------------------------------------------
  for (const f of optimizeFixtures(mupdf)) write(f.name, f.file, f.bytes, f.entry, out)

  // --- security and properties (M13) ------------------------------------------
  for (const f of propertiesFixtures(mupdf)) write(f.name, f.file, f.bytes, f.entry, out)

  // --- convert and export (M14) -----------------------------------------------
  for (const f of convertFixtures(mupdf, GENERATED_DIR)) write(f.name, f.file, f.bytes, f.entry, out)

  // --- compare (M15) ----------------------------------------------------------
  for (const f of compareFixtures(mupdf)) write(f.name, f.file, f.bytes, f.entry, out)

  // --- document structure (M16) ------------------------------------------------
  for (const f of structureFixtures(mupdf)) write(f.name, f.file, f.bytes, f.entry, out)

  // --- print (M17) -------------------------------------------------------------
  for (const f of printFixtures(mupdf)) write(f.name, f.file, f.bytes, f.entry, out)

  // --- edit existing text (X1) ---------------------------------------------------
  for (const f of textEditFixtures(mupdf)) write(f.name, f.file, f.bytes, f.entry, out)

  // --- tables and columns for export (X2) ------------------------------------------
  for (const f of exportTableFixtures(mupdf)) write(f.name, f.file, f.bytes, f.entry, out)

  // --- huge images -----------------------------------------------------------
  write(
    'hugeImages',
    'huge-images.pdf',
    withBuilder(mupdf, (b) => {
      for (const [w, h] of [
        [8000, 8000],
        [12000, 6000]
      ] as const) {
        const pm = gradientPixmap(mupdf, w, h)
        try {
          addImagePage(b, new mupdf.Image(pm), 612, (612 * h) / w)
        } finally {
          pm.destroy()
        }
      }
      return b.save()
    }),
    {
      description: 'Two pages with 8000×8000 and 12000×6000 RGB images (~190 MB decoded each)',
      pageCount: 2,
      expect: {
        images: [
          [8000, 8000],
          [12000, 6000]
        ]
      }
    },
    out
  )

  // --- secrets for redaction -------------------------------------------------
  const secretBytes = withBuilder(mupdf, (b) => {
    const lines = [
      'Redaction test document',
      'Account holder: SECRET-ALPHA-7731 must be removed.',
      'This line stays.',
      filler(77, 10)
    ]
    // White-on-white hidden text (sanitize, M10) and a red vector box.
    const extra =
      `BT 1 1 1 rg /F1 12 Tf 72 500 Td ${pdfString('SECRET-HIDDEN-5520')} Tj ET\n` +
      '0.8 0 0 rg 72 380 200 60 re f\n'
    b.addTextPage(lines, { extra })
    // A page whose image contains secret text as pixels.
    const imgSrc = withBuilder(mupdf, (ib) => {
      ib.addTextPage(['SECRET-CHARLIE-9902'], { width: 300, height: 100, fontSize: 18 })
      return ib.save()
    })
    const [pm] = renderPagesGray(mupdf, imgSrc, 144)
    if (!pm) throw new Error('fixture bug: no pixmap')
    try {
      const imgRef = b.doc.addImage(new mupdf.Image(pm))
      const res = b.doc.addObject({ Font: b.resources.get('Font'), XObject: { Im0: imgRef } })
      b.addRawPage(
        [0, 0, 612, 792],
        `BT /F1 12 Tf 72 720 Td ${pdfString('Image below contains a secret')} Tj ET\nq 300 0 0 100 72 500 cm /Im0 Do Q`,
        0,
        res
      )
    } finally {
      pm.destroy()
    }
    b.doc.setMetaData('info:Subject', 'SECRET-DELTA-3307')
    const page0 = b.doc.loadPage(0)
    const note = page0.createAnnotation('Text')
    note.setRect([500, 72, 520, 92])
    note.setContents('SECRET-ECHO-6614')
    note.update()
    return b.save()
  })
  const secrets: SecretSpec[] = [
    {
      text: 'SECRET-ALPHA-7731',
      kind: 'text',
      page: 0,
      rect: findRect(mupdf, secretBytes, 0, 'SECRET-ALPHA-7731')
    },
    {
      text: 'SECRET-HIDDEN-5520',
      kind: 'hidden-text',
      page: 0,
      rect: findRect(mupdf, secretBytes, 0, 'SECRET-HIDDEN-5520')
    },
    // Page space: y down. Vector box drawn at user y 380..440 on a 792pt page.
    { text: '(red box)', kind: 'vector', page: 0, rect: [72, 792 - 440, 272, 792 - 380] },
    { text: 'SECRET-CHARLIE-9902', kind: 'image-pixels', page: 1, rect: [72, 792 - 600, 372, 792 - 500] },
    { text: 'SECRET-DELTA-3307', kind: 'metadata', page: null, rect: null },
    { text: 'SECRET-ECHO-6614', kind: 'annotation', page: 0, rect: [500, 72, 520, 92] }
  ]
  write(
    'secrets',
    'secrets.pdf',
    secretBytes,
    {
      description:
        'Known secret strings in text, hidden text, image pixels, vector art, metadata and an annotation',
      pageCount: 2,
      secrets
    },
    out
  )

  const sanitize = sanitizeFixture(mupdf)
  write('sanitize', 'sanitize.pdf', sanitize.bytes, sanitize.entry, out)

  // --- non-Latin (generated part; CJK/RTL need a real sample) -----------------
  write(
    'nonLatinGenerated',
    'non-latin-generated.pdf',
    (() => {
      const buf = new mupdf.Buffer()
      const writer = new mupdf.DocumentWriter(buf, 'pdf', 'compress')
      const dev = writer.beginPage([0, 0, 612, 792])
      const lines: [string, string][] = [
        ['Times-Roman', 'Привет, мир — Cyrillic'],
        ['Helvetica', 'Γειά σου κόσμε — Greek'],
        ['Courier', 'Zażółć gęślą jaźń — Polish']
      ]
      lines.forEach(([fontName, text], i) => {
        const t = new mupdf.Text()
        // DocumentWriter devices use page space (y down).
        t.showString(
          new mupdf.Font(fontName),
          mupdf.Matrix.concat(mupdf.Matrix.scale(18, -18), mupdf.Matrix.translate(72, 100 + i * 40)),
          text
        )
        dev.fillText(t, mupdf.Matrix.identity, mupdf.ColorSpace.DeviceRGB, [0, 0, 0], 1)
      })
      writer.endPage()
      writer.close()
      return buf.asUint8Array().slice()
    })(),
    {
      description: 'Cyrillic, Greek and Polish text with embedded fonts and ToUnicode',
      pageCount: 1,
      textByPage: { 0: ['Привет, мир', 'Γειά σου κόσμε', 'Zażółć gęślą jaźń'] }
    },
    out
  )

  // --- heavy vector pages ------------------------------------------------------
  // Realistic: dense short segments like a contour map or CAD sheet (spike S2).
  write(
    'vectorHeavy',
    'vector-heavy.pdf',
    withBuilder(mupdf, (b) => {
      const rnd = lcg(12345)
      const parts: string[] = ['0.4 w 1 J 1 j']
      for (let line = 0; line < 2000; line++) {
        const c = (line % 7) / 7
        let px = rnd(612)
        let py = rnd(792)
        let seg = `${c.toFixed(2)} 0.25 ${(1 - c).toFixed(2)} RG ${px.toFixed(1)} ${py.toFixed(1)} m`
        for (let k = 0; k < 40; k++) {
          px += rnd(8) - 4
          py += rnd(8) - 4
          seg += ` ${px.toFixed(1)} ${py.toFixed(1)} l`
        }
        parts.push(seg + ' S')
      }
      for (let i = 0; i < 3000; i++) {
        const cx = rnd(612)
        const cy = rnd(792)
        parts.push(
          `0.9 ${(i % 5) / 5} 0.4 rg ${cx.toFixed(1)} ${cy.toFixed(1)} m ${(cx + rnd(12)).toFixed(1)} ${(cy + rnd(12)).toFixed(1)} l ` +
            `${(cx - rnd(12)).toFixed(1)} ${(cy + rnd(12)).toFixed(1)} l h f`
        )
      }
      b.addRawPage([0, 0, 612, 792], parts.join('\n'))
      return b.save()
    }),
    {
      description:
        'One Letter page with 2000 contour polylines (80k short segments) and 3000 small filled triangles',
      pageCount: 1
    },
    out
  )

  // Worst case: 30k Béziers that each span the whole page. Takes tens of
  // seconds to render; used to test stuck-render handling (M1).
  write(
    'vectorPathological',
    'vector-pathological.pdf',
    withBuilder(mupdf, (b) => {
      const rnd = lcg(999)
      const parts: string[] = ['0.3 w']
      for (let i = 0; i < 30000; i++) {
        parts.push(
          `${rnd(612).toFixed(1)} ${rnd(792).toFixed(1)} m ${rnd(612).toFixed(1)} ${rnd(792).toFixed(1)} ` +
            `${rnd(612).toFixed(1)} ${rnd(792).toFixed(1)} ${rnd(612).toFixed(1)} ${rnd(792).toFixed(1)} c S`
        )
      }
      b.addRawPage([0, 0, 612, 792], parts.join('\n'))
      return b.save()
    }),
    {
      description:
        'One page with 30k page-spanning Bézier strokes; renders in tens of seconds (stuck-render tests)',
      pageCount: 1
    },
    out
  )

  // --- links (M1) ------------------------------------------------------------------
  const linkLabels = {
    fit: 'Go to page 3 (fit)',
    xyz: 'Go to the heading on page 2',
    web: 'Open example.com',
    mail: 'Email someone',
    broken: 'Broken link to page 99',
    script: 'Script link (must never run)',
    back: 'Back to page 1'
  }
  write(
    'links',
    'links.pdf',
    withBuilder(mupdf, (b) => {
      b.addTextPage(['Links', '', ...Object.values(linkLabels).slice(0, 6)], { fontSize: 14 })
      const p2 = b.addTextPage(['Page 2 top'], { fontSize: 14 })
      // The XYZ target: a heading ~300 pt down page 2.
      b.doc
        .findPage(p2)
        .put(
          'Contents',
          b.doc.addStream(
            `BT /F1 14 Tf 72 720 Td ${pdfString('Page 2 top')} Tj ET BT /F2 18 Tf 72 492 Td ${pdfString('Heading on page 2')} Tj ET`,
            {}
          )
        )
      b.addTextPage(['Page 3'], { fontSize: 14 })
      b.addTextPage([linkLabels.back], { fontSize: 14, rotate: 90 })

      const rectOf = (pageIdx: number, label: string): Mupdf.Rect => {
        const hits = b.doc.loadPage(pageIdx).search(label, '')[0]
        if (!hits?.length) throw new Error(`fixture bug: "${label}" not found`)
        const [x0, y0, x1, y1] = hits.reduce<[number, number, number, number]>(
          (r, q) => [
            Math.min(r[0], q[0], q[4]),
            Math.min(r[1], q[1], q[3]),
            Math.max(r[2], q[2], q[6]),
            Math.max(r[3], q[5], q[7])
          ],
          [Infinity, Infinity, -Infinity, -Infinity]
        )
        return [x0 - 2, y0 - 2, x1 + 2, y1 + 2]
      }
      const dest = (page: number, type: 'Fit' | 'XYZ', x = 0, y = 0): string =>
        b.doc.formatLinkURI(new mupdf.LinkDestination(0, page, type, x, y, 0, 0, 0))

      const page0 = b.doc.loadPage(0)
      page0.createLink(rectOf(0, linkLabels.fit), dest(2, 'Fit'))
      // XYZ x/y are MuPDF page space of the target page (y down): heading at user y 492 → 300.
      page0.createLink(rectOf(0, linkLabels.xyz), dest(1, 'XYZ', 72, 280))
      page0.createLink(rectOf(0, linkLabels.web), 'https://example.com/folio-test')
      page0.createLink(rectOf(0, linkLabels.mail), 'mailto:someone@example.com')
      // Written raw: MuPDF refuses to create links to missing targets. Rects
      // are user space (y flipped on a 792 pt page).
      const rawLink = (label: string, extra: Record<string, Mupdf.PDFObject>): void => {
        const [x0, y0, x1, y1] = rectOf(0, label)
        const dict = b.doc.newDictionary()
        dict.put('Type', b.doc.newName('Annot'))
        dict.put('Subtype', b.doc.newName('Link'))
        dict.put('Rect', [x0, 792 - y1, x1, 792 - y0])
        dict.put('Border', [0, 0, 0])
        for (const [k, v] of Object.entries(extra)) dict.put(k, v)
        b.doc.findPage(0).get('Annots').push(b.doc.addObject(dict))
      }
      // A named destination that doesn't exist.
      rawLink(linkLabels.broken, { Dest: b.doc.newString('no-such-destination') })
      const js = b.doc.newDictionary()
      js.put('S', b.doc.newName('JavaScript'))
      js.put('JS', b.doc.newString('app.alert("should never run")'))
      rawLink(linkLabels.script, { A: js })
      b.doc.loadPage(3).createLink(rectOf(3, linkLabels.back), dest(0, 'Fit'))
      return b.save()
    }),
    {
      description:
        'Internal Fit and XYZ links, external https and mailto, a broken internal link, a JavaScript link, and a link on a /Rotate 90 page',
      pageCount: 4,
      expect: {
        labels: linkLabels,
        targets: {
          fit: { kind: 'page', page: 2 },
          xyz: { kind: 'page', page: 1, x: 72, y: 280 },
          web: { kind: 'uri', uri: 'https://example.com/folio-test' },
          mail: { kind: 'uri', uri: 'mailto:someone@example.com' },
          broken: { kind: 'invalid' },
          back: { kind: 'page', page: 0 }
        }
      }
    },
    out
  )

  // --- organizer (M5): everything a page operation must keep right -------------
  write(
    'organizer',
    'organizer.pdf',
    withBuilder(mupdf, (b) => {
      for (let i = 0; i < 6; i++)
        b.addTextPage([`Organizer page ${i + 1}`, filler(70 + i, 6)], { fontSize: 16 })
      const d = b.doc
      const dest = (p: number): string => d.formatLinkURI(new mupdf.LinkDestination(0, p, 'Fit'))
      const p0 = d.loadPage(0)
      p0.createLink([72, 200, 300, 220], dest(2))
      p0.createLink([72, 230, 300, 250], dest(4))
      d.loadPage(5).createLink([72, 200, 300, 220], dest(0))
      // A named destination, chap4, in the /Names tree. (Not also an old-style /Root/Dests:
      // when that exists, MuPDF looks only there.)
      // The attachment first: inserting an embedded file rewrites /Names.
      const when = new Date('2026-01-01T00:00:00Z')
      d.insertEmbeddedFile(
        'list.txt',
        d.addEmbeddedFile('list.txt', 'text/plain', 'Attached list', when, when)
      )
      const root = d.getTrailer().get('Root')
      root
        .get('Names')
        .put('Dests', d.addObject({ Names: [d.newString('chap4'), [d.findPage(3), d.newName('Fit')]] }))
      const rawLink = (rect: number[], dst: Mupdf.PDFObject): void => {
        d.findPage(0)
          .get('Annots')
          .push(
            d.addObject({
              Type: d.newName('Annot'),
              Subtype: d.newName('Link'),
              Rect: rect,
              Border: [0, 0, 0],
              Dest: dst
            })
          )
      }
      rawLink([72, 500, 300, 520], d.newString('chap4'))
      // Outline: Part A (p1) > A.2, A.3; Part B (p4) > B.5, B.6.
      const it = d.outlineIterator()
      it.insert({ title: 'Part A', uri: dest(0), open: true })
      it.insert({ title: 'Part B', uri: dest(3), open: true })
      it.prev()
      it.prev()
      it.down()
      it.insert({ title: 'A.2', uri: dest(1), open: false })
      it.insert({ title: 'A.3', uri: dest(2), open: false })
      it.up()
      it.next()
      it.down()
      it.insert({ title: 'B.5', uri: dest(4), open: false })
      it.insert({ title: 'B.6', uri: dest(5), open: false })
      // Labels: i, ii, then 1, 2, 3, 4.
      d.setPageLabels(0, 'r')
      d.setPageLabels(2, 'D', '', 1)
      // Fields: a merged text field on page 2; a radio group with widgets on pages 3 and 5.
      const da = '/Helv 12 Tf 0 g'
      addWidget(b, d.loadPage(1), [72, 300, 300, 320], {
        DA: da,
        FT: new PdfName('Tx'),
        T: 'p2name',
        V: 'On page two'
      })
      const off = new PdfName('Off')
      const radio = d.addObject({
        FT: d.newName('Btn'),
        T: d.newString('choice'),
        Ff: (1 << 15) | (1 << 14),
        Kids: [],
        V: d.newName('Off')
      })
      d.getTrailer().get('Root', 'AcroForm', 'Fields').push(radio)
      for (const [page, opt] of [
        [2, 'Three'],
        [4, 'Five']
      ] as const) {
        addWidget(
          b,
          d.loadPage(page),
          [72, 300, 88, 316],
          { DA: da, AS: off, AP: { N: { [opt]: null, Off: null } } },
          radio
        )
      }
      // A note with a pop-up and a reply on page 2; a highlight on page 4.
      const p1 = d.loadPage(1)
      const note = p1.createAnnotation('Text')
      note.setRect([400, 72, 416, 88])
      note.setContents('A note on page two')
      note.setPopup([420, 72, 600, 160])
      note.update()
      const reply = p1.createAnnotation('Text')
      reply.setRect([400, 72, 416, 88])
      reply.setContents('A reply')
      reply.getObject().put('IRT', note.getObject())
      reply.update()
      const hl = d.loadPage(3).createAnnotation('Highlight')
      hl.setQuadPoints(d.loadPage(3).search('Organizer page 4', '')[0] ?? [])
      hl.setColor([1, 1, 0])
      hl.update()
      for (let i = 0; i < 6; i++) for (const w of d.loadPage(i).getWidgets()) w.update()
      root.put('Lang', d.newString('en-GB'))
      return b.save('compress,garbage')
    }),
    {
      description:
        'Six pages: links (explicit, /Names and /Dests destinations), a two-level outline, page labels, form fields on several pages, a note with a pop-up and a reply, a highlight, an attachment, /Lang (M5)',
      pageCount: 6,
      textByPage: { 0: ['Organizer page 1'], 5: ['Organizer page 6'] },
      expect: {
        labels: ['i', 'ii', '1', '2', '3', '4'],
        links: ['1->3', '1->5', '1->4', '6->1'],
        outline: ['Part A=1', '  A.2=2', '  A.3=3', 'Part B=4', '  B.5=5', '  B.6=6']
      }
    },
    out
  )

  // --- text features (M2: selection, copy, search) -----------------------------
  write(
    'textFeatures',
    'text-features.pdf',
    (() => {
      // Pages 0-2 via DocumentWriter + Text, which embeds fonts with ToUnicode
      // and can show ligature glyphs (ﬁ, ﬂ).
      const buf = new mupdf.Buffer()
      const writer = new mupdf.DocumentWriter(buf, 'pdf', 'compress')
      const times = new mupdf.Font('Times-Roman')
      const helv = new mupdf.Font('Helvetica')
      const draw = (
        dev: Mupdf.Device,
        font: Mupdf.Font,
        size: number,
        x: number,
        y: number,
        s: string,
        rot = 0
      ): void => {
        const t = new mupdf.Text()
        const m = mupdf.Matrix.concat(
          mupdf.Matrix.concat(mupdf.Matrix.scale(size, -size), mupdf.Matrix.rotate(rot)),
          mupdf.Matrix.translate(x, y)
        )
        t.showString(font, m, s)
        dev.fillText(t, mupdf.Matrix.identity, mupdf.ColorSpace.DeviceRGB, [0, 0, 0], 1)
      }
      // Page 0: ligatures and end-of-line hyphens (page space, y down).
      let dev = writer.beginPage([0, 0, 612, 792])
      ;[
        'The ﬁrst ofﬂine exam-',
        'ple of a hyphen-',
        'ated sentence.',
        'Twenty-',
        'Five stays capitalised.'
      ].forEach((s, i) => {
        draw(dev, times, 14, 72, 100 + i * 20, s)
      })
      writer.endPage()
      // Page 1: two columns.
      dev = writer.beginPage([0, 0, 612, 792])
      for (let i = 0; i < 5; i++) draw(dev, helv, 12, 72, 100 + i * 16, `Left column line ${i + 1}`)
      for (let i = 0; i < 5; i++) draw(dev, helv, 12, 330, 100 + i * 16, `Right column line ${i + 1}`)
      writer.endPage()
      // Page 2: text rotated 90° on an upright page, plus a normal line.
      dev = writer.beginPage([0, 0, 612, 792])
      draw(dev, helv, 14, 72, 80, 'Upright heading')
      draw(dev, helv, 14, 300, 200, 'Rotated text sample', 90)
      writer.endPage()
      writer.close()

      const doc = mupdf.Document.openDocument(buf.asUint8Array().slice(), 'application/pdf').asPDF()
      if (!doc) throw new Error('fixture bug')
      try {
        // Page 3: /Rotate 90; page 4: image only. Built separately and grafted in.
        const extra = withBuilder(mupdf, (b) => {
          b.addTextPage(['Rotate 90 page text'], { rotate: 90, fontSize: 14 })
          const [pm] = renderPagesGray(mupdf, simple, 100)
          if (!pm) throw new Error('fixture bug')
          try {
            addImagePage(b, new mupdf.Image(pm), 612, 792)
          } finally {
            pm.destroy()
          }
          return b.save()
        })
        const src = mupdf.Document.openDocument(extra, 'application/pdf').asPDF()
        if (!src) throw new Error('fixture bug')
        try {
          doc.graftPage(-1, src, 0)
          doc.graftPage(-1, src, 1)
        } finally {
          src.destroy()
        }
        return doc.saveToBuffer('compress,garbage').asUint8Array().slice()
      } finally {
        doc.destroy()
      }
    })(),
    {
      description:
        'Ligatures and end-of-line hyphens; two columns; a 90°-rotated text run; a /Rotate 90 page; an image-only page',
      pageCount: 5,
      textByPage: {
        0: ['The first offline exam-', 'Twenty-'],
        1: ['Left column line 1', 'Right column line 5'],
        2: ['Upright heading', 'Rotated text sample'],
        3: ['Rotate 90 page text']
      },
      expect: {
        copyPage0: 'The first offline example of a hyphenated sentence.\nTwenty-\nFive stays capitalised.',
        columnOrder: [
          ...[1, 2, 3, 4, 5].map((n) => `Left column line ${n}`),
          ...[1, 2, 3, 4, 5].map((n) => `Right column line ${n}`)
        ],
        rotatedPhrase: 'Rotated text sample',
        noTextPage: 4
      }
    },
    out
  )

  // --- broken files ------------------------------------------------------------
  write(
    'truncated',
    'truncated.pdf',
    simple.slice(0, Math.floor(simple.length * 0.55)),
    {
      description: 'simple.pdf cut off at 55% (generated stand-in for a real corrupted file)',
      pageCount: 0
    },
    out
  )
  write(
    'notPdf',
    'not-a-pdf.pdf',
    new TextEncoder().encode('This is a text file with a .pdf extension.\n'),
    {
      description: 'Plain text with a .pdf extension',
      pageCount: 0
    },
    out
  )

  // --- digital signatures (M9) -----------------------------------------------
  await signedFixtures(mupdf, simple, (name, file, bytes, entry) => {
    write(name, file, bytes, entry, out)
  })

  const manifest: FixtureManifest = {
    version: FIXTURE_VERSION,
    generatedAt: new Date().toISOString(),
    fixtures: out
  }
  writeFileSync(MANIFEST_PATH, JSON.stringify(manifest, null, 2))
  return manifest
}

/** Returns the manifest, generating fixtures first if they're missing or out of date. */
export function readManifest(): FixtureManifest | null {
  try {
    const m = JSON.parse(readFileSync(MANIFEST_PATH, 'utf8')) as FixtureManifest
    return m.version === FIXTURE_VERSION ? m : null
  } catch {
    return null
  }
}
