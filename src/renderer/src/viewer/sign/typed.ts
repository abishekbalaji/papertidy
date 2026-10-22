import { fontFamily, loadSignatureFonts, type SignatureFontId } from './fonts'

/** Pixels per point for signature pictures: crisp when zoomed and printed. */
export const SIGNATURE_SCALE = 4

/** The font size of a typed signature, in points. */
const SIZE_PT = 36

export interface SignaturePicture {
  /** PNG with transparency. */
  png: Uint8Array
  /** In pixels; points are pixels / SIGNATURE_SCALE. */
  width: number
  height: number
}

/** Draws a typed name in a handwriting font, tightly cropped, at SIGNATURE_SCALE. */
export async function typedSignature(
  text: string,
  font: SignatureFontId,
  colour: string
): Promise<SignaturePicture> {
  await loadSignatureFonts()
  const px = SIZE_PT * SIGNATURE_SCALE
  const css = `${px}px "${fontFamily(font)}", cursive`
  const probe = document.createElement('canvas').getContext('2d')
  if (!probe) throw new Error('no 2D canvas')
  probe.font = css
  const m = probe.measureText(text)
  // Script fonts overhang their advance; measure the ink, and pad for the stroke ends.
  const pad = Math.ceil(px * 0.08)
  const left = Math.ceil(m.actualBoundingBoxLeft)
  const width = Math.max(1, Math.ceil(left + m.actualBoundingBoxRight) + 2 * pad)
  const ascent = Math.ceil(m.actualBoundingBoxAscent)
  const height = Math.max(1, ascent + Math.ceil(m.actualBoundingBoxDescent) + 2 * pad)
  const canvas = document.createElement('canvas')
  canvas.width = width
  canvas.height = height
  const ctx = canvas.getContext('2d')
  if (!ctx) throw new Error('no 2D canvas')
  ctx.font = css
  ctx.fillStyle = colour
  ctx.textBaseline = 'alphabetic'
  ctx.fillText(text, pad + left, pad + ascent)
  const blob = await new Promise<Blob | null>((resolve) => {
    canvas.toBlob(resolve, 'image/png')
  })
  if (!blob) throw new Error('PNG encoding failed')
  return { png: new Uint8Array(await blob.arrayBuffer()), width, height }
}
