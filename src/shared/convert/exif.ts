/**
 * EXIF orientation (M14, D-037). MuPDF ignores it (S65), so a phone photo
 * stored sideways would land sideways on its page. PaperTidy reads the tag and
 * places the image with a matrix that shows it upright; the JPEG data
 * itself is embedded unchanged.
 *
 * Orientation (TIFF tag 0x0112) says how the stored image must be turned
 * for display: 1 as stored, 2 mirrored, 3 turned 180°, 4 flipped, 5
 * transposed, 6 turned 90° clockwise, 7 transversed, 8 turned 90°
 * anticlockwise.
 */

export type Orientation = 1 | 2 | 3 | 4 | 5 | 6 | 7 | 8

/** The orientation in a JPEG's EXIF data (APP1), or 1 when there is none or it can't be read. */
export function jpegOrientation(b: Uint8Array): Orientation {
  if (b.length < 4 || b[0] !== 0xff || b[1] !== 0xd8) return 1
  let i = 2
  while (i + 4 <= b.length) {
    if (b[i] !== 0xff) return 1
    const marker = b[i + 1] ?? 0
    // Start of scan or end of image: no more headers.
    if (marker === 0xda || marker === 0xd9) return 1
    const len = ((b[i + 2] ?? 0) << 8) | (b[i + 3] ?? 0)
    if (len < 2) return 1
    if (marker === 0xe1 && i + 10 <= b.length) {
      const id = String.fromCharCode(...b.subarray(i + 4, i + 10))
      if (id === 'Exif\0\0') return tiffOrientation(b.subarray(i + 10, Math.min(b.length, i + 2 + len)))
    }
    i += 2 + len
  }
  return 1
}

function tiffOrientation(t: Uint8Array): Orientation {
  if (t.length < 8) return 1
  const view = new DataView(t.buffer, t.byteOffset, t.byteLength)
  const little = t[0] === 0x49 && t[1] === 0x49
  if (!little && !(t[0] === 0x4d && t[1] === 0x4d)) return 1
  const u16 = (o: number): number => view.getUint16(o, little)
  const u32 = (o: number): number => view.getUint32(o, little)
  if (u16(2) !== 42) return 1
  const ifd = u32(4)
  if (ifd + 2 > t.length) return 1
  const n = u16(ifd)
  for (let k = 0; k < n; k++) {
    const e = ifd + 2 + k * 12
    if (e + 12 > t.length) return 1
    if (u16(e) === 0x0112) {
      const v = u16(e + 8)
      return v >= 1 && v <= 8 ? (v as Orientation) : 1
    }
  }
  return 1
}

/** Orientations 5–8 swap width and height for display. */
export const swapsSides = (o: Orientation): boolean => o >= 5

type Pt = readonly [number, number]

/** Where a stored pixel position (u right, v down, both 0–1) shows in the upright picture (X right, Y down). */
export function displayPoint(o: Orientation, u: number, v: number): Pt {
  switch (o) {
    case 1:
      return [u, v]
    case 2:
      return [1 - u, v]
    case 3:
      return [1 - u, 1 - v]
    case 4:
      return [u, 1 - v]
    case 5:
      return [v, u]
    case 6:
      return [1 - v, u]
    case 7:
      return [1 - v, 1 - u]
    case 8:
      return [v, 1 - u]
  }
}

/**
 * The `cm` matrix that draws an image (PDF's unit square: its top row at
 * t = 1) upright into the box [x, y, width, height] (PDF user space, y up,
 * the box's lower-left corner at x, y).
 */
export function placementMatrix(
  o: Orientation,
  x: number,
  y: number,
  width: number,
  height: number
): [number, number, number, number, number, number] {
  // Unit square point (s, t) is stored pixel (u, v) = (s, 1 - t).
  const page = (s: number, t: number): Pt => {
    const [X, Y] = displayPoint(o, s, 1 - t)
    return [x + X * width, y + (1 - Y) * height]
  }
  const [e, f] = page(0, 0)
  const [ax, ay] = page(1, 0)
  const [cx, cy] = page(0, 1)
  return [ax - e, ay - f, cx - e, cy - f, e, f]
}
