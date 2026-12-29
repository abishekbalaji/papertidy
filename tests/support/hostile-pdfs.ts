/**
 * PDFs made to break a reader (D-047): hand-written hostile structures, and
 * repeatable random damage to good files. Used by damaged-pdfs.test.ts.
 */

const latin1 = (s: string): Uint8Array<ArrayBuffer> => new Uint8Array(Buffer.from(s, 'latin1'))

/** A PDF from its objects' bodies (object 1 is the catalog), with a correct xref. */
function pdf(objects: readonly string[]): Uint8Array<ArrayBuffer> {
  let out = '%PDF-1.7\n'
  const at: number[] = []
  objects.forEach((o, i) => {
    at.push(out.length)
    out += `${i + 1} 0 obj\n${o}\nendobj\n`
  })
  const xref = out.length
  out += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n`
  out += at.map((o) => `${String(o).padStart(10, '0')} 00000 n \n`).join('')
  return latin1(`${out}trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`)
}

const stream = (dict: string, data: string): string =>
  `<< ${dict} /Length ${data.length} >>\nstream\n${data}\nendstream`

/** One page: its content, its resources, and objects from number 5 on. */
const page = (
  content: string,
  resources = '',
  more: readonly string[] = [],
  extra = ''
): Uint8Array<ArrayBuffer> =>
  pdf([
    `<< /Type /Catalog /Pages 2 0 R ${extra} >>`,
    '<< /Type /Pages /Kids [3 0 R] /Count 1 >>',
    `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Contents 4 0 R /Resources << ${resources} >> >>`,
    stream('', content),
    ...more
  ])

const form = (content: string, resources: string): string =>
  stream(`/Type /XObject /Subtype /Form /BBox [0 0 612 792] /Resources << ${resources} >>`, content)

const DEEP = 50_000

/** Forms nested so deep that drawing them runs out of stack: the engine has to stop. */
export function runawayPdf(depth = 3000): Uint8Array<ArrayBuffer> {
  return page(
    '/F Do',
    '/XObject << /F 5 0 R >>',
    Array.from({ length: depth }, (_, i) =>
      form(i < depth - 1 ? '/F Do' : '', `/XObject << /F ${Math.min(i + 6, depth + 4)} 0 R >>`)
    )
  )
}

/** Hostile files by what they do. */
export function hostilePdfs(): Record<string, Uint8Array<ArrayBuffer>> {
  const deepTree = Array.from(
    { length: 5000 },
    (_, i) => `<< /Type /Pages /Parent ${i + 1} 0 R /Kids [${i + 3} 0 R] /Count 1 >>`
  )
  return {
    'arrays nested 50,000 deep in the content': page('['.repeat(DEEP)),
    'dictionaries nested 50,000 deep in the content': page(`/A ${'<</B '.repeat(DEEP)} BDC`),
    'arrays nested 50,000 deep in an object': page('', `/X ${'['.repeat(DEEP)}${']'.repeat(DEEP)}`),
    'a word of 300,000 letters': page('A'.repeat(300_000)),
    'q 50,000 times, never closed': page('q '.repeat(DEEP)),
    'clips nested 20,000 deep': page('q 0 0 600 700 re W n '.repeat(20_000)),
    'a form that draws itself': page('/F Do', '/XObject << /F 5 0 R >>', [
      form('/F Do /F Do', '/XObject << /F 5 0 R >>')
    ]),
    'forms nested 3,000 deep': runawayPdf(),
    'a page tree that contains itself': pdf([
      '<< /Type /Catalog /Pages 2 0 R >>',
      '<< /Type /Pages /Kids [2 0 R 2 0 R] /Count 100000 /Parent 2 0 R >>'
    ]),
    'a page tree 5,000 levels deep': pdf([
      '<< /Type /Catalog /Pages 2 0 R >>',
      ...deepTree,
      '<< /Type /Page /Parent 5001 0 R /MediaBox [0 0 612 792] >>'
    ]),
    'a page count of two billion': pdf([
      '<< /Type /Catalog /Pages 2 0 R >>',
      '<< /Type /Pages /Kids [3 0 R] /Count 2147483647 >>',
      '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] >>'
    ]),
    'a page a billion points wide': pdf([
      '<< /Type /Catalog /Pages 2 0 R >>',
      '<< /Type /Pages /Kids [3 0 R] /Count 1 >>',
      '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 1000000000 1000000000] >>'
    ]),
    'a page with an inside-out, overflowing box': pdf([
      '<< /Type /Catalog /Pages 2 0 R >>',
      '<< /Type /Pages /Kids [3 0 R] /Count 1 >>',
      '<< /Type /Page /Parent 2 0 R /MediaBox [1e38 -1e38 -1e38 1e39] /Rotate 7 /UserUnit 1e30 >>'
    ]),
    'an image of 100,000 × 100,000 pixels with no data': page(
      '600 0 0 600 0 0 cm /I Do',
      '/XObject << /I 5 0 R >>',
      [stream('/Subtype /Image /Width 100000 /Height 100000 /BitsPerComponent 8 /ColorSpace /DeviceRGB', '')]
    ),
    'an image whose mask is itself': page('600 0 0 600 0 0 cm /I Do', '/XObject << /I 5 0 R >>', [
      stream(
        '/Subtype /Image /Width 4 /Height 4 /BitsPerComponent 8 /ColorSpace /DeviceGray /SMask 5 0 R',
        'A'.repeat(16)
      )
    ]),
    'garbage in every image codec': page(
      ['A', 'B', 'C', 'D', 'E'].map((n) => `q 90 0 0 90 0 0 cm /${n} Do Q`).join(' '),
      '/XObject << /A 5 0 R /B 6 0 R /C 7 0 R /D 8 0 R /E 9 0 R >>',
      ['JBIG2Decode', 'JPXDecode', 'DCTDecode', 'CCITTFaxDecode', 'LZWDecode'].map((f) =>
        stream(
          `/Subtype /Image /Width 500 /Height 500 /BitsPerComponent 1 /ColorSpace /DeviceGray /Filter /${f}`,
          '\xff\xd8\xff\xdb\x00\x43\x97JB2\r\n\x1a\n'.repeat(40)
        )
      )
    ),
    'a filter applied 2,000 times': page('/F Do', '/XObject << /F 5 0 R >>', [
      stream(`/Subtype /Form /BBox [0 0 9 9] /Filter [${'/ASCIIHexDecode '.repeat(2000)}]`, '41>')
    ]),
    'a Type 3 glyph that shows itself': page('BT /T 20 Tf 72 700 Td (aaaa) Tj ET', '/Font << /T 5 0 R >>', [
      '<< /Type /Font /Subtype /Type3 /FontBBox [0 0 1 1] /FontMatrix [1 0 0 1 0 0] /FirstChar 97 /LastChar 97 /Widths [1] /Encoding << /Differences [97 /a] >> /CharProcs << /a 6 0 R >> /Resources << /Font << /T 5 0 R >> >> >>',
      stream('', '1 0 0 0 1 1 d1 BT /T 1 Tf (a) Tj ET')
    ]),
    'a pattern painted with itself': page('/Pattern cs /P scn 0 0 600 700 re f', '/Pattern << /P 5 0 R >>', [
      stream(
        '/PatternType 1 /PaintType 1 /TilingType 1 /BBox [0 0 9 9] /XStep 0.001 /YStep 0.001 /Resources << /Pattern << /P 5 0 R >> >>',
        '/Pattern cs /P scn 0 0 9 9 re f'
      )
    ]),
    'a soft mask made of itself': page('/G gs 0 0 600 700 re f', '/ExtGState << /G 5 0 R >>', [
      '<< /SMask << /S /Luminosity /G 6 0 R >> >>',
      stream(
        '/Subtype /Form /BBox [0 0 612 792] /Group << /S /Transparency >> /Resources << /ExtGState << /G 5 0 R >> >>',
        '/G gs 0 0 600 700 re f'
      )
    ]),
    'a PostScript function nested 50,000 deep': page(
      '/C cs 0.5 scn 0 0 99 99 re f',
      '/ColorSpace << /C [/Separation /X /DeviceGray 5 0 R] >>',
      [stream('/FunctionType 4 /Domain [0 1] /Range [0 1]', '{'.repeat(DEEP) + '}'.repeat(DEEP))]
    ),
    'bookmarks that loop': page(
      '',
      '',
      ['<< /First 6 0 R /Last 6 0 R /Count 9 >>', '<< /Title (a) /Parent 5 0 R /Next 6 0 R /First 6 0 R >>'],
      '/Outlines 5 0 R'
    ),
    'form fields that contain themselves': page(
      '',
      '',
      ['<< /Fields [6 0 R] >>', '<< /T (a) /FT /Tx /Kids [6 0 R] /Parent 6 0 R >>'],
      '/AcroForm 5 0 R'
    ),
    'names that loop': page(
      '',
      '',
      ['<< /Kids [5 0 R 5 0 R] >>'],
      '/Names << /EmbeddedFiles 5 0 R /Dests 5 0 R >>'
    ),
    'a stream longer than the file': latin1(
      '%PDF-1.7\n1 0 obj\n<< /Type /Catalog /Pages 2 0 R /Length 4294967295 >>\nstream\nabc\ntrailer << /Root 1 0 R /Prev 0 /Size -1 >>\nstartxref\n9\n%%EOF'
    )
  }
}

/** A repeatable random source (xorshift): the same seed makes the same file. */
function random(seed: number): (n: number) => number {
  let s = Math.imul(seed, 2654435761) | 1
  return (n) => {
    s ^= s << 13
    s ^= s >>> 17
    s ^= s << 5
    return (s >>> 0) % n
  }
}

const VALUES = [
  '-1',
  '0',
  '65536',
  '2147483647',
  '4294967296',
  '1e38',
  'null',
  '[]',
  '<<>>',
  '1 0 R',
  '/Kids'
]

/** `sources[…]` damaged 1–6 times: bytes changed, cut, repeated or cut short, or a number or reference swapped. */
export function damage(sources: readonly Uint8Array[], seed: number): Uint8Array<ArrayBuffer> {
  const rnd = random(seed)
  let b = Buffer.from(sources[rnd(sources.length)] ?? new Uint8Array(64))
  for (let k = 1 + rnd(6); k > 0 && b.length >= 32; k--) {
    const at = rnd(b.length)
    const kind = rnd(6)
    if (kind === 0) for (let j = 1 + rnd(12); j > 0; j--) b[rnd(b.length)] = rnd(256)
    else if (kind === 1) b = Buffer.concat([b.subarray(0, at), b.subarray(Math.min(b.length, at + rnd(400)))])
    else if (kind === 2) b = Buffer.concat([b.subarray(0, at), b.subarray(at, at + rnd(400)), b.subarray(at)])
    else if (kind === 3) b = Buffer.from(b.subarray(0, Math.max(32, at)))
    else {
      const text = b.toString('latin1')
      const hits = [...text.matchAll(/\b\d+(?: 0 R)?\b/g)]
      const h = hits[rnd(Math.max(1, hits.length))]
      if (h)
        b = Buffer.from(
          text.slice(0, h.index) + (VALUES[rnd(VALUES.length)] ?? '0') + text.slice(h.index + h[0].length),
          'latin1'
        )
    }
  }
  return new Uint8Array(b)
}
