import { toast } from 'sonner'
import type { EditCommand, TextBoxSpec, TextLineInfo } from '@shared/engine-types'
import { fontCandidates, missingInPlace, type FontMatch } from '@shared/text/font-match'
import type { CommandBus } from '../../state/commands'
import type { RenderService } from '../render-service'
import { contentEdit, specOf, type LineEditing, type PendingImage, type TextEditing } from './content-store'
import { fontBytes, useFontFamilies } from './font-source'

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
  const r = await window.papertidy.content.pickImage()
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

/** Edit Text (X1): the line keeps its own font for `text`. */
export function editsInPlace(info: TextLineInfo, text: string): boolean {
  return info.inPlace !== null && missingInPlace(info.inPlace.chars, text).length === 0
}

/** The closest font for replacing a line (before checking it can show the text). */
export function closestFont(info: TextLineInfo, text: string): FontMatch | undefined {
  return fontCandidates(info, useFontFamilies.getState().system ?? [], text)[0]
}

/**
 * The first candidate font that can show `text`, with its file (none for
 * the standard 14); null when none can.
 */
export async function replacementFont(
  render: RenderService,
  docId: string,
  info: TextLineInfo,
  text: string
): Promise<{ match: FontMatch; bytes: Uint8Array | undefined } | null> {
  for (const match of fontCandidates(info, useFontFamilies.getState().system ?? [], text)) {
    let bytes: Uint8Array | undefined
    try {
      bytes = await fontBytes(match.font)
    } catch {
      continue
    }
    const missing = await render.host.missingGlyphs(docId, text, match.font, bytes)
    if (missing.ok && missing.value.length === 0) return { match, bytes }
  }
  return null
}

/**
 * Writes an edited line (X1): in place, or replaced in the closest font
 * (then marked for the session). Resolves to true when the editor can close.
 */
export async function commitLine(
  render: RenderService,
  commands: CommandBus,
  e: LineEditing
): Promise<boolean> {
  if (e.text === e.info.text) return true
  const font = await replacementFont(render, e.docId, e.info, e.text)
  if (!font) {
    toast.error('No font PaperTidy has can show this text', {
      description: 'Remove the characters it can’t show.'
    })
    return false
  }
  const r = await commands.runEdit(e.docId, {
    kind: 'replaceTextLine',
    page: e.page,
    line: { bbox: e.info.bbox, text: e.info.text },
    text: e.text,
    fallback: font.match.font,
    ...(font.bytes ? { fontBytes: font.bytes } : {})
  })
  if (!r.ok) return r.error.code !== 'TEXT_NOT_FOUND' ? false : true
  const id = r.value.created[0]
  if (id !== undefined)
    contentEdit.markReplaced(
      e.docId,
      id,
      `Replaced text, set in ${font.match.family.name} (the closest font to ${e.info.font.name})`
    )
  return true
}
