import { describe, expect, it } from 'vitest'
import { jpegOrientation, placementMatrix, swapsSides } from '../../../src/shared/convert/exif'

/** A JPEG skeleton: SOI, an APP1 EXIF segment with `tiff`, then SOS. */
function jpeg(tiff: number[] | null, id = 'Exif\0\0'): Uint8Array {
  const parts = [0xff, 0xd8]
  if (tiff) {
    const payload = [...Array.from(id, (c) => c.charCodeAt(0)), ...tiff]
    const len = payload.length + 2
    parts.push(0xff, 0xe1, len >> 8, len & 0xff, ...payload)
  }
  parts.push(0xff, 0xda, 0, 2)
  return new Uint8Array(parts)
}
const little = (o: number): number[] => [
  0x49,
  0x49,
  0x2a,
  0,
  8,
  0,
  0,
  0,
  1,
  0,
  0x12,
  0x01,
  3,
  0,
  1,
  0,
  0,
  0,
  o,
  0,
  0,
  0,
  0,
  0,
  0,
  0
]
const big = (o: number): number[] => [
  0x4d,
  0x4d,
  0,
  0x2a,
  0,
  0,
  0,
  8,
  0,
  1,
  0x01,
  0x12,
  0,
  3,
  0,
  0,
  0,
  1,
  0,
  o,
  0,
  0,
  0,
  0,
  0,
  0
]

describe('EXIF orientation (M14)', () => {
  it('reads the tag, little- and big-endian', () => {
    for (const o of [1, 3, 6, 8]) {
      expect(jpegOrientation(jpeg(little(o)))).toBe(o)
      expect(jpegOrientation(jpeg(big(o)))).toBe(o)
    }
  })

  it('1 when there is no tag or the data is odd', () => {
    expect(jpegOrientation(jpeg(null))).toBe(1)
    expect(jpegOrientation(jpeg(little(9)))).toBe(1)
    expect(jpegOrientation(jpeg(little(6), 'Exiv\0\0'))).toBe(1)
    expect(jpegOrientation(jpeg(little(6)).subarray(0, 20))).toBe(1)
    expect(jpegOrientation(new Uint8Array([0x89, 0x50, 0x4e, 0x47]))).toBe(1)
  })

  it('places the image upright in its box', () => {
    // As stored: the unit square scaled to the box.
    expect(placementMatrix(1, 10, 20, 200, 100)).toEqual([200, 0, 0, 100, 10, 20])
    // Turned 90° clockwise for display: the stored top row becomes the right edge.
    expect(placementMatrix(6, 0, 0, 100, 200)).toEqual([0, -200, 100, 0, 0, 200])
    expect(swapsSides(6)).toBe(true)
    expect(swapsSides(3)).toBe(false)
  })
})
