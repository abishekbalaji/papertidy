import type * as Mupdf from 'mupdf'
import type { MupdfModule } from '../../src/engine/engine'
import { DocBuilder, pdfString } from './builders'
import type { FixtureEntry } from './manifest'

/**
 * Comparing (M15): an old and a new version with known edits.
 *
 * | old page | new page | what changed                                      |
 * | -------- | -------- | ------------------------------------------------- |
 * | 0        | 1        | "seven" → "eight", "very" inserted, "really" gone |
 * | 1        | 2        | a line inserted at the top; the last line flows   |
 * | 2        | 3        | … onto the next page (that's not a text change)   |
 * | 3        | –        | the appendix page is deleted                      |
 * | –        | 4        | a new page about budgets is inserted              |
 * | 4        | 5        | the figure's block turns from red to blue, and a  |
 * |          |          | faint grey patch appears (seen only when sensitive)|
 * | 5        | 0        | the glossary moves to the front                   |
 * | 6        | 6        | a scan (no text), unchanged                       |
 * | 7        | 7        | Letter becomes A4, same text                      |
 */

type Fixture = { name: string; file: string; bytes: Uint8Array; entry: Omit<FixtureEntry, 'file'> }

const REPORT = [
  'Quarterly report for the northern region',
  'Revenue grew by seven percent compared with last year.',
  'The team opened two offices in coastal towns.',
  'Customer surveys show a really strong preference for delivery.',
  'Costs stayed within the approved budget envelope.',
  'Hiring will continue through the autumn months.'
]

/** Old page 1: thirty numbered lines, so one pushed off the end is easy to spot. */
const SECTION = Array.from(
  { length: 30 },
  (_, i) => `Section line ${i + 1} describes milestone ${i + 101} in detail.`
)
const FOLLOW = Array.from(
  { length: 6 },
  (_, i) => `Follow up item ${i + 1} covers vendor ${i + 201} contracts.`
)
const APPENDIX = [
  'Appendix with archived tables',
  'Archived figures from the previous decade.',
  'These tables are kept for reference only.'
]
const BUDGETS = [
  'Brand new page about budgets',
  'Planned spending rises for maintenance and training.',
  'Contingency reserves are set aside for winter.'
]
const GLOSSARY = ['Glossary', 'Ledger: the book of accounts.', 'Accrual: income recorded when earned.']
const FIGURE = ['Figure one shows a coloured block.']
const SIZED = ['Page size test', 'This page changes from Letter to A4 only.']

const LETTER = { width: 612, height: 792 }
const A4 = { width: 595, height: 842 }

/** A text page with a 200 × 100 block of `rgb` under its caption. */
function figurePage(b: DocBuilder, rgb: string, faint = false): void {
  const h = LETTER.height
  let content = `BT /F1 12 Tf 16.8 TL 72 ${h - 72} Td\n`
  for (const line of FIGURE) content += `${pdfString(line)} Tj T*\n`
  content += `ET\n${rgb} rg 72 ${h - 260} 200 100 re f\n`
  // FAINT_PATCH: grey 0.95, a difference of 13 from white paper.
  if (faint) content += `0.95 g 360 ${h - 560} 120 60 re f\n`
  b.addRawPage([0, 0, LETTER.width, h], content)
}

/** An image-only page that looks like a scan: grey paper, dark bars for lines. */
function scanPage(b: DocBuilder): void {
  const mupdf = b.mupdf
  const w = 306
  const h = 396
  const pm = new mupdf.Pixmap(mupdf.ColorSpace.DeviceGray, [0, 0, w, h], false)
  const px = pm.getPixels()
  for (let y = 0; y < h; y++)
    for (let x = 0; x < w; x++) {
      const bar = y >= 40 && y < 340 && y % 24 < 8 && x >= 36 && x < 36 + ((y * 7) % 200) + 60
      px[y * w + x] = bar ? 40 : 235
    }
  const ref = b.doc.addImage(new mupdf.Image(pm))
  const res = b.doc.addObject({ XObject: { Im0: ref } })
  b.addRawPage(
    [0, 0, LETTER.width, LETTER.height],
    `q ${LETTER.width} 0 0 ${LETTER.height} 0 0 cm /Im0 Do Q`,
    0,
    res
  )
}

function build(mupdf: MupdfModule, add: (b: DocBuilder) => void): Uint8Array {
  const b = new DocBuilder(mupdf)
  try {
    add(b)
    b.doc.setMetaData('info:Title', 'Comparison fixture')
    return b.save()
  } finally {
    b.destroy()
  }
}

function oldVersion(mupdf: MupdfModule): Uint8Array {
  return build(mupdf, (b) => {
    b.addTextPage(REPORT)
    b.addTextPage(SECTION)
    b.addTextPage(FOLLOW)
    b.addTextPage(APPENDIX)
    figurePage(b, '1 0 0')
    b.addTextPage(GLOSSARY)
    scanPage(b)
    b.addTextPage(SIZED, LETTER)
  })
}

function newVersion(mupdf: MupdfModule): Uint8Array {
  const report = REPORT.map((l) =>
    l
      .replace('seven', 'eight')
      .replace('opened two', 'opened two very')
      .replace('a really strong', 'a strong')
  )
  return build(mupdf, (b) => {
    b.addTextPage(GLOSSARY)
    b.addTextPage(report)
    b.addTextPage(['An extra line was added here at the top.', ...SECTION.slice(0, 29)])
    b.addTextPage([SECTION[29] ?? '', ...FOLLOW])
    b.addTextPage(BUDGETS)
    figurePage(b, '0 0 1', true)
    scanPage(b)
    b.addTextPage(SIZED, A4)
  })
}

export function compareFixtures(mupdf: MupdfModule): Fixture[] {
  return [
    {
      name: 'compareOld',
      file: 'compare-old.pdf',
      bytes: oldVersion(mupdf),
      entry: {
        description: 'Comparison: the old version (see scripts/fixtures/compare.ts for the edits)',
        pageCount: 8
      }
    },
    {
      name: 'compareNew',
      file: 'compare-new.pdf',
      bytes: newVersion(mupdf),
      entry: {
        description: 'Comparison: the new version, with known edits against compare-old.pdf',
        pageCount: 8,
        expect: {
          pairs: [
            [0, 1],
            [1, 2],
            [2, 3],
            [4, 5],
            [6, 6],
            [7, 7]
          ],
          deleted: [3],
          inserted: [4],
          moved: [[5, 0]]
        }
      }
    }
  ]
}

/** The page's figure block, in MuPDF page space. */
export const FIGURE_BLOCK: Mupdf.Rect = [72, 160, 272, 260]
/** The new figure page's faint patch (grey 0.95 on white: a difference of 13). */
export const FAINT_PATCH: Mupdf.Rect = [360, 500, 480, 560]
