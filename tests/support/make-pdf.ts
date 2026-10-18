import type { MupdfModule } from '../../src/engine/engine'

export interface SimplePageSpec {
  readonly width?: number
  readonly height?: number
  readonly text?: string
  readonly rotate?: 0 | 90 | 180 | 270
}

/** Builds a small PDF with MuPDF itself. Each page has one line of Helvetica text near the top-left. */
export function makePdf(
  mupdf: MupdfModule,
  pages: readonly SimplePageSpec[],
  saveOptions = 'compress'
): Uint8Array {
  const doc = new mupdf.PDFDocument()
  try {
    const font = doc.addSimpleFont(new mupdf.Font('Helvetica'))
    const resources = doc.addObject({ Font: { F1: font } })
    for (const spec of pages) {
      const w = spec.width ?? 612
      const h = spec.height ?? 792
      const text = (spec.text ?? '').replace(/[\\()]/g, (c) => '\\' + c)
      const contents = text ? `BT /F1 24 Tf 72 ${h - 72} Td (${text}) Tj ET` : ''
      doc.insertPage(-1, doc.addPage([0, 0, w, h], spec.rotate ?? 0, resources, contents))
    }
    return doc.saveToBuffer(saveOptions).asUint8Array().slice()
  } finally {
    doc.destroy()
  }
}
