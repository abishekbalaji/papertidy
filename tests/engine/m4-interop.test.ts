import { beforeAll, describe, expect, it } from 'vitest'
import type { AnnotSpec, EngineResult } from '../../src/shared/engine-types'
import { Engine, type MupdfModule } from '../../src/engine/engine'
import { loadMupdf } from '../../src/engine/core/load-mupdf'
import { fixture } from '../support/fixtures'
import { saveForInterop } from '../spikes/helpers'

let mupdf: MupdfModule
beforeAll(async () => {
  mupdf = await loadMupdf()
  mupdf.setLog(null)
})

function expectOk<T>(r: EngineResult<T>): T {
  if (!r.ok) throw new Error(`expected ok, got ${r.error.code}`)
  return r.value
}

/** One of every kind PaperTidy creates, on page 1 of the simple fixture (page space, Letter). */
function everyKind(png: Uint8Array): AnnotSpec[] {
  const base = { author: 'PaperTidy interop', opacity: 1 }
  return [
    { ...base, type: 'Highlight', color: [1, 0.92, 0.23], quads: [[72, 62, 160, 62, 72, 78, 160, 78]] },
    { ...base, type: 'Underline', color: [0.13, 0.4, 0.95], quads: [[72, 79, 300, 79, 72, 95, 300, 95]] },
    { ...base, type: 'StrikeOut', color: [0.9, 0.12, 0.12], quads: [[310, 79, 400, 79, 310, 95, 400, 95]] },
    { ...base, type: 'Squiggly', color: [0.9, 0.12, 0.12], quads: [[72, 96, 200, 96, 72, 112, 200, 112]] },
    {
      ...base,
      type: 'Square',
      color: [0.9, 0.12, 0.12],
      rect: [72, 150, 200, 230],
      borderWidth: 2,
      interiorColor: []
    },
    {
      ...base,
      type: 'Circle',
      color: [0.13, 0.4, 0.95],
      rect: [220, 150, 340, 230],
      borderWidth: 3,
      interiorColor: [0.42, 0.85, 0.39]
    },
    {
      ...base,
      type: 'Line',
      color: [0, 0, 0],
      line: [
        [72, 260],
        [300, 300]
      ],
      borderWidth: 2,
      lineEndings: { start: 'None', end: 'None' }
    },
    {
      ...base,
      type: 'Line',
      color: [0.9, 0.12, 0.12],
      line: [
        [320, 260],
        [520, 300]
      ],
      borderWidth: 2,
      lineEndings: { start: 'None', end: 'OpenArrow' }
    },
    {
      ...base,
      type: 'PolyLine',
      color: [0.6, 0.3, 0.9],
      vertices: [
        [72, 340],
        [130, 310],
        [190, 350],
        [250, 320]
      ],
      borderWidth: 2,
      interiorColor: []
    },
    {
      ...base,
      type: 'Polygon',
      color: [0, 0.5, 0.5],
      vertices: [
        [300, 340],
        [360, 310],
        [420, 350],
        [360, 380]
      ],
      borderWidth: 2,
      interiorColor: [0.31, 0.83, 0.96]
    },
    {
      ...base,
      type: 'Ink',
      color: [0.13, 0.4, 0.95],
      borderWidth: 2,
      ink: [
        [
          [72, 420],
          [100, 400],
          [130, 430],
          [160, 405],
          [190, 425]
        ],
        [
          [72, 450],
          [190, 450]
        ]
      ]
    },
    {
      ...base,
      type: 'Text',
      color: [1, 0.85, 0.2],
      at: [540, 72],
      icon: 'Comment',
      contents: 'A sticky note from PaperTidy'
    },
    {
      ...base,
      type: 'FreeText',
      color: [0, 0, 0],
      rect: [300, 420, 540, 470],
      contents: 'A text box from PaperTidy',
      font: 'Helv',
      size: 14,
      background: [1, 0.92, 0.23],
      borderWidth: 1
    },
    { ...base, type: 'Stamp', color: [0.9, 0.12, 0.12], rect: [72, 520, 232, 568], icon: 'Approved' },
    { ...base, type: 'Stamp', color: [], rect: [300, 520, 420, 560], image: png }
  ]
}

describe('M4 interop: every annotation PaperTidy makes', () => {
  it('has an appearance stream, survives save and reopen, and is written out for the interop check', () => {
    // A 3:1 PNG with a transparent right quarter.
    const pm = new mupdf.Pixmap(mupdf.ColorSpace.DeviceRGB, [0, 0, 120, 40], true)
    const px = pm.getPixels()
    for (let i = 0; i < 120 * 40; i++) {
      const opaque = i % 120 < 90
      px.set(opaque ? [0, 160, 0, 255] : [0, 0, 0, 0], i * 4)
    }
    const png = pm.asPNG().slice()

    const e = new Engine(mupdf)
    expectOk(e.open('d', fixture('simple').bytes()))
    const specs = everyKind(png)
    const created =
      expectOk(e.apply('d', { kind: 'addAnnotations', items: specs.map((spec) => ({ page: 0, spec })) }))
        .created ?? []
    expect(created).toHaveLength(specs.length)
    const note = created[11] ?? -1
    expectOk(
      e.apply('d', {
        kind: 'addReply',
        page: 0,
        parentId: note,
        contents: 'A reply in the thread',
        author: 'PaperTidy interop'
      })
    )

    const bytes = expectOk(e.save('d', 'incremental')).bytes
    saveForInterop('m4-annotations.pdf', bytes)
    const xfdf = expectOk(e.exportXfdf('d', 'm4-annotations.pdf'))
    saveForInterop('m4-annotations.xfdf', new TextEncoder().encode(xfdf.xml))

    const re = new Engine(mupdf)
    expectOk(re.open('x', bytes))
    const list = expectOk(re.pageAnnotations('x', 0))
    expect(list.map((a) => a.type)).toEqual([...specs.map((s) => s.type), 'Text'])
    expect(list.at(-1)?.inReplyTo).toBe(note)

    // Rule 2: every one carries its normal appearance in the file.
    const doc = mupdf.Document.openDocument(bytes, 'application/pdf').asPDF()
    const annots = doc?.findPage(0).get('Annots')
    let missing = 0
    annots?.forEach((v) => {
      if (v.get('Subtype').asName() !== 'Popup' && v.get('AP', 'N').isNull()) missing++
    })
    expect(missing).toBe(0)
  })
})
