import { create } from 'zustand'
import { toast } from 'sonner'
import {
  pageTextCharacters,
  type BackgroundSpec,
  type DecorationKind,
  type PageTextSpec,
  type WatermarkSpec
} from '@shared/document/decorations'
import type { EngineHost } from '../../engine-host/engine-host'
import type { CommandBus } from '../../state/commands'
import type { DocumentController } from '../../state/documents'
import { fontBytes } from '../content/font-source'
import { views } from '../view-store'

/** Which decoration dialog is open (M8), for which document. */
export type DecorationDialog = 'watermark' | 'headerFooter' | 'pageNumbers' | 'background' | 'bates'

export const useDecorationDialog = create<{
  readonly open: { readonly kind: DecorationDialog; readonly docId: string } | null
}>(() => ({ open: null }))

export const decorationDialog = {
  open(kind: DecorationDialog, docId: string): void {
    useDecorationDialog.setState({ open: { kind, docId } })
  },
  close(): void {
    useDecorationDialog.setState({ open: null })
  }
}

/** Each kind: singular and plural for messages, and the undo label of removing them. */
const NAMES: Readonly<Record<DecorationKind, readonly [string, string, string]>> = {
  Watermark: ['watermark', 'watermarks', 'Remove Watermarks'],
  HeaderFooter: ['header and footer', 'headers and footers', 'Remove Headers & Footers'],
  Bates: ['Bates number', 'Bates numbers', 'Remove Bates Numbers'],
  Background: ['background', 'backgrounds', 'Remove Backgrounds']
}

/**
 * Adds a watermark (destructive step, D-023: progress, Cancel, Ctrl+Z
 * restores). Resolves to true when it was added.
 */
export async function addWatermark(
  host: EngineHost,
  docs: DocumentController,
  commands: CommandBus,
  docId: string,
  spec: WatermarkSpec,
  image: Uint8Array | undefined
): Promise<boolean> {
  let fb: Uint8Array | undefined
  if (spec.content.kind === 'text') {
    try {
      fb = await fontBytes(spec.content.font)
    } catch {
      toast.error('Couldn’t load that font')
      return false
    }
    const missing = await host.missingGlyphs(docId, spec.content.text, spec.content.font, fb)
    if (missing.ok && missing.value.length > 0) {
      toast.error(`This font can’t show ${missing.value.slice(0, 6).join(' ')}`, {
        description: 'Choose another font, such as Noto Sans.'
      })
      return false
    }
  }
  let pages = 0
  const r = await commands.runDestructive(docId, 'Add Watermark', async (bytes, signal) => {
    const out = await host.runJob(
      (api) => api.addWatermark(bytes, docs.passwordOf(docId), spec, fb, image),
      signal
    )
    if (!out.ok) return out
    pages = out.value.pages
    return { ok: true, value: out.value.bytes }
  })
  if (r.ok)
    toast.success(`Watermark added to ${pages === 1 ? '1 page' : `${pages} pages`}. Undo takes it out.`)
  return r.ok
}

/**
 * Headers and footers, page numbers (HeaderFooter) or Bates numbers on the
 * chosen pages, as a destructive step. Text the font can't show is refused
 * first. Resolves to true when added.
 */
export async function addPageText(
  host: EngineHost,
  docs: DocumentController,
  commands: CommandBus,
  docId: string,
  kind: 'HeaderFooter' | 'Bates',
  spec: PageTextSpec,
  label: string
): Promise<boolean> {
  let fb: Uint8Array | undefined
  try {
    fb = await fontBytes(spec.look.font)
  } catch {
    toast.error('Couldn’t load that font')
    return false
  }
  const pageCount = views.get(docId)?.sizes.length ?? 1
  const missing = await host.missingGlyphs(docId, pageTextCharacters(spec, pageCount), spec.look.font, fb)
  if (missing.ok && missing.value.length > 0) {
    toast.error(`This font can’t show ${missing.value.slice(0, 6).join(' ')}`, {
      description: 'Choose another font, such as Noto Sans.'
    })
    return false
  }
  let pages = 0
  const r = await commands.runDestructive(docId, label, async (bytes, signal) => {
    const out = await host.runJob(
      (api) => api.addPageText(bytes, docs.passwordOf(docId), kind, spec, fb),
      signal
    )
    if (!out.ok) return out
    pages = out.value.pages
    return { ok: true, value: out.value.bytes }
  })
  if (r.ok)
    toast.success(`${label.replace(/^Add /, '')} added to ${pages === 1 ? '1 page' : `${pages} pages`}.`)
  return r.ok
}

/** A colour or picture under the chosen pages' content (destructive step). */
export async function addBackground(
  host: EngineHost,
  docs: DocumentController,
  commands: CommandBus,
  docId: string,
  spec: BackgroundSpec,
  image: Uint8Array | undefined
): Promise<boolean> {
  let pages = 0
  const r = await commands.runDestructive(docId, 'Add Background', async (bytes, signal) => {
    const out = await host.runJob(
      (api) => api.addBackground(bytes, docs.passwordOf(docId), spec, image),
      signal
    )
    if (!out.ok) return out
    pages = out.value.pages
    return { ok: true, value: out.value.bytes }
  })
  if (r.ok) toast.success(`Background added to ${pages === 1 ? '1 page' : `${pages} pages`}.`)
  return r.ok
}

/** Takes PaperTidy's decorations of one kind out of every page (destructive step). */
export async function removeDecorations(
  host: EngineHost,
  docs: DocumentController,
  commands: CommandBus,
  docId: string,
  kind: DecorationKind
): Promise<void> {
  const [one, many, label] = NAMES[kind]
  let pages = 0
  const r = await commands.runDestructive(docId, label, async (bytes, signal) => {
    const out = await host.runJob((api) => api.removeDecorations(bytes, docs.passwordOf(docId), kind), signal)
    if (!out.ok) return out
    pages = out.value.pages
    return { ok: true, value: out.value.bytes }
  })
  if (!r.ok) return
  toast.success(
    pages === 0
      ? `There was no PaperTidy ${one} to remove.`
      : `Removed PaperTidy’s ${many} from ${pages === 1 ? '1 page' : `${pages} pages`}.`
  )
}
