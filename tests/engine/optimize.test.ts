import type * as Mupdf from 'mupdf'
import { beforeAll, describe, expect, it } from 'vitest'
import { provideMupdf } from '../../src/engine/annotations'
import type { MupdfModule } from '../../src/engine/engine'
import { loadMupdf } from '../../src/engine/load-mupdf'
import { analyzeSize } from '../../src/engine/optimize/analyze'
import { SIZE_CATEGORIES } from '../../src/shared/optimize'
import { fixture } from '../support/fixtures'
import { openPdf, save } from '../spikes/helpers'

let mupdf: MupdfModule

beforeAll(async () => {
  mupdf = await loadMupdf()
  mupdf.setLog(null)
  provideMupdf(mupdf)
})

function open(name: string): { doc: Mupdf.PDFDocument; size: number } {
  const f = fixture(name)
  const bytes = f.bytes()
  const doc = openPdf(mupdf, bytes)
  if (doc.needsPassword()) doc.authenticatePassword(f.userPassword ?? f.ownerPassword ?? '')
  return { doc, size: bytes.length }
}

const sum = (b: ReturnType<typeof analyzeSize>): number => SIZE_CATEGORIES.reduce((s, c) => s + b.bytes[c], 0)

describe('size breakdown (M12)', () => {
  it('adds up to the file size, every category at least zero', () => {
    for (const name of [
      'simple',
      'userPassword',
      'forms',
      'scanned',
      'bloated',
      'textFeatures',
      'signed',
      'attachments'
    ]) {
      const { doc, size } = open(name)
      const b = analyzeSize(doc, size)
      expect(sum(b), name).toBe(size)
      for (const c of SIZE_CATEGORIES) expect(b.bytes[c], `${name} ${c}`).toBeGreaterThanOrEqual(0)
    }
  })

  it('a scan is almost all images', () => {
    const { doc, size } = open('scanPhoto')
    const b = analyzeSize(doc, size)
    expect(b.images).toBe(3)
    expect(b.bytes.images / size).toBeGreaterThan(0.99)
  })

  it('sorts the bloated fixture: twelve images (a soft mask too), two fonts, metadata, content', () => {
    const { doc, size } = open('bloated')
    const b = analyzeSize(doc, size)
    expect(b.images).toBe(12)
    expect(b.fonts).toBe(2)
    expect(b.bytes.metadata).toBeGreaterThan(400)
    expect(b.bytes.content).toBeGreaterThan(300)
    expect(b.bytes.images / size).toBeGreaterThan(0.95)
  })

  it('fonts dominate a text document with embedded fonts', () => {
    const { doc, size } = open('nonLatinGenerated')
    const b = analyzeSize(doc, size)
    expect(b.fonts).toBeGreaterThan(0)
    expect(b.bytes.fonts).toBeGreaterThan(b.bytes.content)
  })

  it('works on files with object streams (dictionaries compressed together)', () => {
    const { doc } = open('bloated')
    const packed = save(doc, 'garbage=4,compress,objstms')
    const b = analyzeSize(openPdf(mupdf, packed), packed.length)
    expect(sum(b)).toBe(packed.length)
    expect(b.images).toBe(11) // the duplicate photo merged
    expect(b.bytes.images / packed.length).toBeGreaterThan(0.95)
  })
})
