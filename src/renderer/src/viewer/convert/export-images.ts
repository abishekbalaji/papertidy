import { create } from 'zustand'
import * as Comlink from 'comlink'
import { toast } from 'sonner'
import { extractedNames, pageImageName, safeBase } from '@shared/convert/convert'
import type { EngineResult } from '@shared/engine-types'
import type { EngineHost } from '../../engine-host/engine-host'
import type { DocumentController } from '../../state/documents'
import { withProgress } from '../../state/progress'

export type ImageFormat = 'png' | 'jpeg' | 'webp'
export const EXT: Readonly<Record<ImageFormat, string>> = { png: 'png', jpeg: 'jpg', webp: 'webp' }

export interface PageImagesOptions {
  readonly format: ImageFormat
  readonly dpi: number
  readonly quality: number
  /** 0-based pages, in order. */
  readonly pages: readonly number[]
}

export const useExportImages = create<{ readonly docId: string | null }>(() => ({ docId: null }))
export const exportImagesDialog = {
  open(docId: string): void {
    useExportImages.setState({ docId })
  },
  close(): void {
    useExportImages.setState({ docId: null })
  }
}

/** The document as it is now (unsaved changes included), for a job. */
async function currentBytes(host: EngineHost, docId: string): Promise<EngineResult<ArrayBuffer>> {
  const r = await host.save(docId, 'full')
  return r.ok ? { ok: true, value: r.value.bytes.buffer as ArrayBuffer } : r
}

/** Writes `files` into a folder chosen first; says how it went. */
async function writeAll(
  folder: { readonly id: string; readonly name: string },
  files: { name: string; bytes: ArrayBuffer }[],
  what: string
): Promise<boolean> {
  const r = await window.papertidy.files.writeParts(folder.id, files)
  if (r.ok) {
    toast.success(`Saved ${r.written} ${what} in “${folder.name}”.`)
    return true
  }
  if (r.cancelled) toast.message('Nothing was saved.')
  else toast.error('Couldn’t save the images', { description: r.message })
  return false
}

/** File > Export > Pages as Images…: each chosen page rendered into a folder. */
export async function exportPageImages(
  host: EngineHost,
  docs: DocumentController,
  docId: string,
  opts: PageImagesOptions
): Promise<boolean> {
  const folder = await window.papertidy.files.chooseFolder('Save the page images in')
  if (!folder) return false
  const src = await currentBytes(host, docId)
  if (!src.ok) {
    toast.error('Couldn’t export the pages', { description: src.error.message })
    return false
  }
  const base = safeBase(docs.tab(docId)?.handle.name ?? 'document')
  const total = opts.pages.length
  const r = await withProgress('Exporting pages…', (signal, report) =>
    host.runJob(async (api): Promise<EngineResult<{ name: string; bytes: ArrayBuffer }[]>> => {
      const opened = await api.rasterOpen(src.value, docs.passwordOf(docId))
      if (!opened.ok) return opened
      const files: { name: string; bytes: ArrayBuffer }[] = []
      for (const [i, p] of opts.pages.entries()) {
        if (signal.aborted) return { ok: false, error: { code: 'CANCELLED', message: 'Cancelled.' } }
        report(`Exporting pages: ${i + 1} of ${total}…`)
        const img = await api.rasterPage(p, opts.format, { dpi: opts.dpi, quality: opts.quality })
        if (!img.ok) return img
        files.push({ name: pageImageName(base, p, opened.value, EXT[opts.format]), bytes: img.value })
      }
      return { ok: true, value: files }
    }, signal)
  )
  if (!r.ok) {
    if (r.error.code === 'CANCELLED') toast.message('Export cancelled. Nothing was saved.')
    else toast.error('Couldn’t export the pages', { description: r.error.message })
    return false
  }
  return writeAll(folder, r.value, r.value.length === 1 ? 'image' : 'images')
}

/** File > Export > Embedded Images…: the document's images into a folder, original format where possible. */
export async function exportEmbeddedImages(
  host: EngineHost,
  docs: DocumentController,
  docId: string
): Promise<boolean> {
  const folder = await window.papertidy.files.chooseFolder('Save the document’s images in')
  if (!folder) return false
  const src = await currentBytes(host, docId)
  if (!src.ok) {
    toast.error('Couldn’t extract the images', { description: src.error.message })
    return false
  }
  const r = await withProgress('Extracting images…', (signal, report) => {
    const progress = Comlink.proxy((done: number, total: number): void => {
      report(`Extracting images: page ${done} of ${total}…`)
    })
    return host.runJob((api) => api.extractImages(src.value, docs.passwordOf(docId), progress), signal)
  })
  if (!r.ok) {
    if (r.error.code === 'CANCELLED') toast.message('Cancelled. Nothing was saved.')
    else toast.error('Couldn’t extract the images', { description: r.error.message })
    return false
  }
  const { images, inline } = r.value
  if (images.length === 0) {
    toast.message(
      inline > 0
        ? 'This document’s only images are inside its page content, which PaperTidy can’t extract.'
        : 'This document has no images.'
    )
    return false
  }
  const base = safeBase(docs.tab(docId)?.handle.name ?? 'document')
  const names = extractedNames(base, images)
  return writeAll(
    folder,
    images.map((im, i) => ({ name: names[i] ?? `${base}-${i}.${im.ext}`, bytes: im.bytes })),
    images.length === 1 ? 'image' : 'images'
  )
}
