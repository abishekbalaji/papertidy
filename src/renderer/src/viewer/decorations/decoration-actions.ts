import { create } from 'zustand'
import { toast } from 'sonner'
import type { DecorationKind, WatermarkSpec } from '@shared/decorations'
import type { EngineHost } from '../../engine-host/engine-host'
import type { CommandBus } from '../../state/commands'
import type { DocumentController } from '../../state/documents'
import { fontBytes } from '../content/font-source'

/** Which decoration dialog is open (M8), for which document. */
export type DecorationDialog = 'watermark' | 'headerFooter' | 'background' | 'bates'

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

const NAMES: Readonly<Record<DecorationKind, readonly [string, string]>> = {
  Watermark: ['watermark', 'watermarks'],
  HeaderFooter: ['header and footer', 'headers and footers'],
  Bates: ['Bates number', 'Bates numbers'],
  Background: ['background', 'backgrounds']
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

/** Takes Folio's decorations of one kind out of every page (destructive step). */
export async function removeDecorations(
  host: EngineHost,
  docs: DocumentController,
  commands: CommandBus,
  docId: string,
  kind: DecorationKind
): Promise<void> {
  const [one, many] = NAMES[kind]
  let pages = 0
  const r = await commands.runDestructive(
    docId,
    `Remove ${many.replace(/^\w/, (c) => c.toUpperCase())}`,
    async (bytes, signal) => {
      const out = await host.runJob(
        (api) => api.removeDecorations(bytes, docs.passwordOf(docId), kind),
        signal
      )
      if (!out.ok) return out
      pages = out.value.pages
      return { ok: true, value: out.value.bytes }
    }
  )
  if (!r.ok) return
  toast.success(
    pages === 0
      ? `There was no Folio ${one} to remove.`
      : `Removed Folio’s ${many} from ${pages === 1 ? '1 page' : `${pages} pages`}.`
  )
}
