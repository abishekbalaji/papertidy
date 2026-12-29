import { create } from 'zustand'
import * as Comlink from 'comlink'
import { toast } from 'sonner'
import { sniffImage, type ImageInput, type ImagePageOptions, type PaperName } from '@shared/convert/convert'
import type { EngineHost } from '../../engine-host/engine-host'
import type { CommandBus } from '../../state/commands'
import type { DocumentController } from '../../state/documents'
import { withProgress } from '../../state/progress'
import { views } from '../view-store'

/** An image chosen for a new PDF. */
export interface ImageItem {
  readonly key: string
  readonly name: string
  readonly bytes: ArrayBuffer
  /** An object URL for the thumbnail (revoked when the item goes). */
  readonly url: string
}

interface ConvertDialogs {
  readonly newDocument: boolean
  readonly images: readonly ImageItem[] | null
}

export const useCreateDialogs = create<ConvertDialogs>(() => ({ newDocument: false, images: null }))

let nextKey = 0
export function imageItem(name: string, bytes: ArrayBuffer): ImageItem {
  return { key: `img-${nextKey++}`, name, bytes, url: URL.createObjectURL(new Blob([bytes])) }
}

export const createDialogs = {
  openNewDocument(): void {
    useCreateDialogs.setState({ newDocument: true })
  },
  closeNewDocument(): void {
    useCreateDialogs.setState({ newDocument: false })
  },
  setImages(items: readonly ImageItem[] | null): void {
    const old = useCreateDialogs.getState().images ?? []
    const keep = new Set((items ?? []).map((i) => i.key))
    for (const i of old) if (!keep.has(i.key)) URL.revokeObjectURL(i.url)
    useCreateDialogs.setState({ images: items })
  }
}

/** Asks for images and opens the dialog with them (nothing when none are chosen). */
export async function chooseImages(add = false): Promise<void> {
  const handles = await window.papertidy.files.chooseImages('Choose Images')
  if (handles.length === 0) return
  const items = await Promise.all(
    handles.map(async (h) => imageItem(h.name, await window.papertidy.files.read(h.id)))
  )
  createDialogs.setImages([...(add ? (useCreateDialogs.getState().images ?? []) : []), ...items])
}

/**
 * An image as the engine takes it: files MuPDF reads as they are; WebP
 * (and anything else Chromium decodes) as RGBA pixels. Throws a readable
 * message for files neither can read (HEIC, say).
 */
export async function imageInput(name: string, bytes: ArrayBuffer): Promise<ImageInput> {
  const kind = sniffImage(new Uint8Array(bytes))
  if (kind === 'mupdf') return { kind: 'encoded', bytes: new Uint8Array(bytes) }
  try {
    const bmp = await createImageBitmap(new Blob([bytes]))
    try {
      const canvas = new OffscreenCanvas(bmp.width, bmp.height)
      const ctx = canvas.getContext('2d')
      if (!ctx) throw new Error('no canvas')
      ctx.drawImage(bmp, 0, 0)
      const data = ctx.getImageData(0, 0, bmp.width, bmp.height).data
      return {
        kind: 'pixels',
        width: bmp.width,
        height: bmp.height,
        rgba: new Uint8Array(data.buffer.slice(0))
      }
    } finally {
      bmp.close()
    }
  } catch {
    throw new Error(
      `“${name}” isn’t an image PaperTidy can read (PNG, JPEG, JPEG 2000, TIFF, BMP, GIF and WebP are).`
    )
  }
}

/** File > New Document…: blank pages in a new, unsaved tab. */
export async function newDocument(
  host: EngineHost,
  docs: DocumentController,
  size: PaperName,
  landscape: boolean,
  count: number
): Promise<void> {
  const r = await host.runJob((api) => api.blankPdf(size, landscape, count))
  if (!r.ok) {
    toast.error('Couldn’t create the document', { description: r.error.message })
    return
  }
  await docs.openNew('Untitled.pdf', r.value)
}

/** File > Create PDF from Images…: one page per image, in a new, unsaved tab. */
export async function imagesToPdf(
  host: EngineHost,
  docs: DocumentController,
  items: readonly ImageItem[],
  options: ImagePageOptions
): Promise<boolean> {
  let inputs: ImageInput[]
  try {
    inputs = await Promise.all(items.map((i) => imageInput(i.name, i.bytes)))
  } catch (err) {
    toast.error('Couldn’t create the PDF', { description: err instanceof Error ? err.message : String(err) })
    return false
  }
  const r = await withProgress('Creating the PDF…', (signal, report) => {
    const progress = Comlink.proxy((done: number, total: number): void => {
      report(`Creating the PDF: image ${done} of ${total}…`)
    })
    return host.runJob((api) => api.imagesToPdf(inputs, options, progress), signal)
  })
  if (!r.ok) {
    if (r.error.code !== 'CANCELLED') toast.error('Couldn’t create the PDF', { description: r.error.message })
    return false
  }
  const first = items[0]?.name.replace(/\.[^.]+$/, '') ?? 'Images'
  await docs.openNew(items.length === 1 ? `${first}.pdf` : 'Images.pdf', r.value)
  return true
}

/**
 * Edit > Paste Image as New Page: the clipboard's image after the current
 * page of the open document (fitted to that page's size, one undo step),
 * or a new document when none is open.
 */
export async function pasteImagePage(
  host: EngineHost,
  docs: DocumentController,
  commands: CommandBus,
  active: string | null
): Promise<void> {
  const png = await window.papertidy.clipboard.readImage()
  if (!png) {
    toast.message('The clipboard has no image.')
    return
  }
  const view = active ? views.get(active) : undefined
  if (!active || !view) {
    const r = await host.runJob((api) =>
      api.imagesToPdf(
        [{ kind: 'encoded', bytes: new Uint8Array(png) }],
        { size: 'fit', margin: 0, autoOrient: false },
        Comlink.proxy(() => undefined)
      )
    )
    if (r.ok) await docs.openNew('Pasted image.pdf', r.value)
    else toast.error('Couldn’t paste the image', { description: r.error.message })
    return
  }
  const page = view.page
  const size = view.sizes[page] ?? { width: 612, height: 792 }
  const r = await commands.run(active, {
    kind: 'insertImagePage',
    at: page + 1,
    image: new Uint8Array(png),
    options: { size: { width: size.width, height: size.height }, margin: 36, autoOrient: true }
  })
  if (r.ok) views.jumpTo(active, page + 1)
}
