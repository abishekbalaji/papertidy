import { toast } from 'sonner'
import type { EditCommand, TextBoxSpec } from '@shared/engine-types'
import type { CommandBus } from '../../state/commands'
import type { RenderService } from '../render-service'
import { contentEdit, specOf, type PendingImage, type TextEditing } from './content-store'
import { fontBytes } from './font-source'

/**
 * Writes a text box (new or edited) into the page. Text the font can't show
 * is refused with a message, and the editor stays open. An emptied box is
 * removed. Resolves to true when the editor can close.
 */
export async function commitText(
  render: RenderService,
  commands: CommandBus,
  e: TextEditing
): Promise<boolean> {
  if (e.text.trim() === '') {
    if (e.id !== null) await commands.run(e.docId, { kind: 'deleteContent', page: e.page, ids: [e.id] })
    return true
  }
  const spec = specOf(e.text, e.style)
  return writeText(
    render,
    commands,
    e.docId,
    e.page,
    spec,
    e.id === null ? { at: e } : { id: e.id, width: e.width }
  )
}

/** A text box's new settings (style from the toolbar, or a new width), written at once. */
export async function writeText(
  render: RenderService,
  commands: CommandBus,
  docId: string,
  page: number,
  spec: TextBoxSpec,
  where:
    | { readonly at: { readonly x: number; readonly y: number; readonly width: number } }
    | { readonly id: number; readonly width?: number }
): Promise<boolean> {
  let bytes: Uint8Array | undefined
  try {
    bytes = await fontBytes(spec.font)
  } catch {
    toast.error('Couldn’t load that font', { description: 'Choose another one.' })
    return false
  }
  const missing = await render.host.missingGlyphs(docId, spec.text, spec.font, bytes)
  if (missing.ok && missing.value.length > 0) {
    toast.error(`This font can’t show ${missing.value.slice(0, 6).join(' ')}`, {
      description: 'Choose another font, such as Noto Sans, or one installed on this computer.'
    })
    return false
  }
  const fb = bytes ? { fontBytes: bytes } : {}
  const cmd: EditCommand =
    'at' in where
      ? { kind: 'addTextBox', page, at: { x: where.at.x, y: where.at.y, width: where.at.width }, spec, ...fb }
      : {
          kind: 'editTextBox',
          page,
          id: where.id,
          spec,
          ...(where.width !== undefined ? { width: where.width } : {}),
          ...fb
        }
  const r = await commands.runEdit(docId, cmd)
  if (!r.ok) return false
  const id = r.value.created[0]
  if (id !== undefined) contentEdit.select(docId, page, id)
  return true
}

/** Asks for a PNG or JPEG; resolves to it with its size in pixels, or null. */
export async function chooseImage(): Promise<PendingImage | null> {
  const r = await window.folio.content.pickImage()
  if (!r) return null
  if (!r.ok) {
    toast.error('Couldn’t use that image', { description: r.message })
    return null
  }
  try {
    const bm = await createImageBitmap(new Blob([r.bytes]))
    const out = { bytes: new Uint8Array(r.bytes), width: bm.width, height: bm.height }
    bm.close()
    return out
  } catch {
    toast.error('Couldn’t use that image', { description: 'It is damaged or not a PNG or JPEG.' })
    return null
  }
}

/** Replaces the selected image with one the user picks (fitted in the same box). */
export async function replaceSelectedImage(commands: CommandBus): Promise<void> {
  const sel = contentEdit.get().selected
  if (!sel) return
  const img = await chooseImage()
  if (!img) return
  const r = await commands.runEdit(sel.docId, {
    kind: 'replaceImage',
    page: sel.page,
    id: sel.id,
    image: img.bytes
  })
  const id = r.ok ? r.value.created[0] : undefined
  if (id !== undefined) contentEdit.select(sel.docId, sel.page, id, 'image')
}

export async function deleteSelectedContent(commands: CommandBus): Promise<boolean> {
  const sel = contentEdit.get().selected
  if (!sel) return false
  contentEdit.clear()
  await commands.run(
    sel.docId,
    sel.kind === 'link'
      ? { kind: 'deleteLinks', page: sel.page, ids: [sel.id] }
      : { kind: 'deleteContent', page: sel.page, ids: [sel.id] }
  )
  return true
}
