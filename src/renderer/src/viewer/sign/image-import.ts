import { contentBounds, cropImage, removeWhite, type RgbaImage } from '@shared/signing/remove-white'

/** Pictures are scaled down to this longest side first: plenty for a signature, and quick to clean. */
const MAX_SIDE = 1600

/** Decodes a PNG or JPEG (EXIF orientation applied) into RGBA pixels, scaled down if large. */
export async function decodeImage(bytes: ArrayBuffer): Promise<RgbaImage> {
  const bitmap = await createImageBitmap(new Blob([bytes]), { imageOrientation: 'from-image' })
  try {
    const k = Math.min(1, MAX_SIDE / Math.max(bitmap.width, bitmap.height))
    const width = Math.max(1, Math.round(bitmap.width * k))
    const height = Math.max(1, Math.round(bitmap.height * k))
    const canvas = new OffscreenCanvas(width, height)
    const ctx = canvas.getContext('2d')
    if (!ctx) throw new Error('no 2D canvas')
    ctx.drawImage(bitmap, 0, 0, width, height)
    return { width, height, data: ctx.getImageData(0, 0, width, height).data }
  } finally {
    bitmap.close()
  }
}

/** The paper made transparent (S34) and the picture cropped to the ink; null when no ink is left. */
export function cleanSignature(img: RgbaImage, threshold: number): RgbaImage | null {
  const clean = removeWhite(img, { threshold })
  const box = contentBounds(clean, 8, 4)
  return box ? cropImage(clean, box) : null
}

export async function toPng(img: RgbaImage): Promise<Uint8Array> {
  const canvas = new OffscreenCanvas(img.width, img.height)
  const ctx = canvas.getContext('2d')
  if (!ctx) throw new Error('no 2D canvas')
  ctx.putImageData(new ImageData(new Uint8ClampedArray(img.data), img.width, img.height), 0, 0)
  const blob = await canvas.convertToBlob({ type: 'image/png' })
  return new Uint8Array(await blob.arrayBuffer())
}
