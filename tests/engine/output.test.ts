import { beforeAll, describe, expect, it } from 'vitest'
import { provideMupdf } from '../../src/engine/annotations/annotations'
import type { MupdfModule } from '../../src/engine/engine'
import { loadMupdf } from '../../src/engine/core/load-mupdf'
import { saveOutput } from '../../src/engine/core/output'
import { fixture } from '../support/fixtures'
import { openPdf, save } from '../spikes/helpers'

let mupdf: MupdfModule

beforeAll(async () => {
  mupdf = await loadMupdf()
  mupdf.setLog(null)
  provideMupdf(mupdf)
})

/** Page 2's image data, in bytes (0 when the object has lost its stream). */
const imageBytes = (b: Uint8Array): number => {
  const im = openPdf(mupdf, b).findPage(1).get('Resources').get('XObject').get('Im0')
  return im.isStream() ? im.readRawStream().getLength() : 0
}

describe('saving job outputs (M12)', () => {
  it('a stream resolve()d earlier keeps its data (a renumbering save of the same document loses it: D-003)', () => {
    const src = fixture('scanPhoto').bytes()
    const original = imageBytes(src)
    // The MuPDF behaviour this works around: still present in mupdf 1.28.1.
    const direct = openPdf(mupdf, src)
    direct.newIndirect(12).resolve()
    expect(imageBytes(save(direct, 'garbage=compact,compress'))).toBeLessThan(original)
    // saveOutput writes a fresh copy, so nothing is lost.
    const safe = openPdf(mupdf, src)
    safe.newIndirect(12).resolve()
    expect(imageBytes(saveOutput(safe))).toBe(original)
  })

  it('keeps encryption, opening the fresh copy with the password', () => {
    const f = fixture('userPassword')
    const doc = openPdf(mupdf, f.bytes())
    doc.authenticatePassword(f.userPassword ?? '')
    const out = openPdf(mupdf, saveOutput(doc, f.userPassword))
    expect(out.needsPassword()).toBe(true)
    expect(out.authenticatePassword(f.userPassword ?? '')).toBeGreaterThan(0)
  })
})
