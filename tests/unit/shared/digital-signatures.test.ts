import { describe, expect, it } from 'vitest'
import {
  coveredBytes,
  embedSignature,
  fillByteRange,
  findPlaceholder,
  isSaneByteRange,
  latin1,
  pdfDate
} from '../../../src/shared/signing/digital-signatures'

const enc = (s: string): Uint8Array => Uint8Array.from(s, (c) => c.charCodeAt(0))
const STARS = '/**********'

/** A tiny "file" with a placeholder dictionary as MuPDF writes it (size 4 bytes for /Contents). */
function file(spacing = ''): Uint8Array {
  return enc(
    `%PDF-1.7\nhead\n9 0 obj\n<</Type/Sig/ByteRange[0${spacing}${STARS}${spacing}${STARS}${spacing}${STARS}]/Contents<00000000>/M(D:2026)>>\nendobj\ntail\n%%EOF\n`
  )
}

describe('digital signature splice', () => {
  it('finds the placeholder and frames /Contents exactly', () => {
    const f = file()
    const p = findPlaceholder(f, 4)
    expect(p).not.toBeNull()
    if (!p) return
    const text = latin1(f)
    expect(text.slice(p.byteRangeAt, p.byteRangeAt + p.byteRangeLength)).toBe(
      `/ByteRange[0${STARS}${STARS}${STARS}]`
    )
    expect(text.slice(p.contentsAt, p.contentsEnd)).toBe('<00000000>')
  })

  it('accepts the spaced form too, and finds the last placeholder when there are two', () => {
    expect(findPlaceholder(file(' '), 4)).not.toBeNull()
    const two = new Uint8Array([...file(), ...file()])
    const p = findPlaceholder(two, 4)
    expect(p?.byteRangeAt).toBeGreaterThan(file().length)
  })

  it('returns null without a placeholder, or when /Contents has another size', () => {
    expect(findPlaceholder(enc('%PDF-1.7\nnothing here\n'), 4)).toBeNull()
    expect(findPlaceholder(file(), 8)).toBeNull()
  })

  it('fills the byte range in place, padded, and covers everything but <…>', () => {
    const f = file()
    const p = findPlaceholder(f, 4)
    if (!p) throw new Error('no placeholder')
    const { bytes, range, data } = fillByteRange(f, p)
    expect(bytes.length).toBe(f.length)
    expect(range).toEqual([0, p.contentsAt, p.contentsEnd, f.length - p.contentsEnd])
    const text = latin1(bytes)
    expect(text).toMatch(
      new RegExp(`/ByteRange\\[0 ${p.contentsAt} ${p.contentsEnd} ${f.length - p.contentsEnd} *\\]/Contents<`)
    )
    // Only the byte range changed.
    expect(text.slice(p.byteRangeAt + p.byteRangeLength)).toBe(
      latin1(f).slice(p.byteRangeAt + p.byteRangeLength)
    )
    expect(latin1(data)).toBe(text.slice(0, p.contentsAt) + text.slice(p.contentsEnd))
    expect(coveredBytes(bytes, range)).toEqual(data)
  })

  it('writes the signature as hex, zero-padded, without moving anything; refuses one too big', () => {
    const f = file()
    const p = findPlaceholder(f, 4)
    if (!p) throw new Error('no placeholder')
    const out = embedSignature(f, p, new Uint8Array([0xab, 0x01]))
    expect(out.length).toBe(f.length)
    expect(latin1(out).slice(p.contentsAt, p.contentsEnd)).toBe('<ab010000>')
    expect(() => embedSignature(f, p, new Uint8Array(5))).toThrow(/needs 5 bytes; 4 are reserved/)
    // The input is not changed.
    expect(latin1(f)).toContain('<00000000>')
  })

  it('checks byte ranges read from a file', () => {
    expect(isSaneByteRange([0, 10, 20, 5], 25)).toBe(true)
    expect(isSaneByteRange([0, 10, 20, 6], 25)).toBe(false)
    expect(isSaneByteRange([1, 10, 20, 5], 25)).toBe(false)
    expect(isSaneByteRange([0, 10, 10, 5], 25)).toBe(false)
    expect(isSaneByteRange([0, 10, 20], 25)).toBe(false)
    expect(isSaneByteRange([0, 1.5, 20, 5], 25)).toBe(false)
  })

  it('writes PDF dates with the offset', () => {
    const d = new Date('2026-10-23T10:05:09Z')
    expect(pdfDate(d, 0)).toBe('D:20261023100509Z')
    expect(pdfDate(d, 330)).toBe("D:20261023153509+05'30'")
    expect(pdfDate(d, -240)).toBe("D:20261023060509-04'00'")
  })
})
