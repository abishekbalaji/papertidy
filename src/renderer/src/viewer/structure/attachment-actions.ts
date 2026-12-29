import { toast } from 'sonner'
import { confirm } from '@/components/confirm'
import { LARGE_ATTACHMENT, mayOpen, type AttachmentInfo } from '@shared/document/structure'
import type { FileHandle } from '@shared/ipc'
import type { EngineHost } from '../../engine-host/engine-host'
import type { CommandBus } from '../../state/commands'
import type { DocumentController } from '../../state/documents'
import { ui } from '../ui-store'

const MIME: Readonly<Record<string, string>> = {
  pdf: 'application/pdf',
  txt: 'text/plain',
  md: 'text/markdown',
  csv: 'text/csv',
  htm: 'text/html',
  html: 'text/html',
  xml: 'application/xml',
  json: 'application/json',
  png: 'image/png',
  jpg: 'image/jpeg',
  jpeg: 'image/jpeg',
  gif: 'image/gif',
  webp: 'image/webp',
  svg: 'image/svg+xml',
  tif: 'image/tiff',
  tiff: 'image/tiff',
  zip: 'application/zip',
  doc: 'application/msword',
  docx: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  xls: 'application/vnd.ms-excel',
  xlsx: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  ppt: 'application/vnd.ms-powerpoint',
  pptx: 'application/vnd.openxmlformats-officedocument.presentationml.presentation',
  odt: 'application/vnd.oasis.opendocument.text',
  ods: 'application/vnd.oasis.opendocument.spreadsheet'
}

export function mimeFor(name: string): string {
  const dot = name.lastIndexOf('.')
  return (dot > 0 && MIME[name.slice(dot + 1).toLowerCase()]) || 'application/octet-stream'
}

export function sizeText(n: number | null): string {
  if (n === null) return ''
  if (n < 1024) return `${n} B`
  if (n < 1024 * 1024) return `${Math.round(n / 102.4) / 10} KB`
  return `${Math.round(n / 104857.6) / 10} MB`
}

type Picked = { readonly handle: FileHandle; readonly size: number; readonly modified: number }

/** Attaches files to the document, one undo step each; a file over 100 MB asks first. */
export async function attachFiles(
  commands: CommandBus,
  docId: string,
  files: readonly Picked[]
): Promise<void> {
  for (const f of files) {
    if (
      f.size > LARGE_ATTACHMENT &&
      !(await confirm(
        `Attach a ${sizeText(f.size)} file?`,
        `“${f.handle.name}” is large: the PDF grows by about as much, and saving takes longer.`,
        'Attach'
      ))
    )
      continue
    let bytes: ArrayBuffer
    try {
      bytes = await window.papertidy.files.read(f.handle.id)
    } catch (err) {
      toast.error(`Couldn’t read “${f.handle.name}”`, {
        description: err instanceof Error ? err.message : String(err)
      })
      continue
    }
    await commands.run(docId, {
      kind: 'addAttachment',
      name: f.handle.name,
      mime: mimeFor(f.handle.name),
      bytes: new Uint8Array(bytes),
      modified: f.modified,
      at: Date.now()
    })
  }
  ui.setSidebarTab('attachments')
}

/** Document > Add Attachment… */
export async function chooseAttachments(commands: CommandBus, docId: string): Promise<void> {
  const files = await window.papertidy.files.chooseAttachments('Attach Files')
  if (files.length > 0) await attachFiles(commands, docId, files)
}

async function bytesOf(host: EngineHost, docId: string, a: AttachmentInfo): Promise<Uint8Array | null> {
  const r = await host.attachmentBytes(docId, a.ref)
  if (r.ok) return r.value
  toast.error(`Couldn’t read “${a.name}”`, { description: r.error.message })
  return null
}

export async function saveAttachment(host: EngineHost, docId: string, a: AttachmentInfo): Promise<void> {
  const bytes = await bytesOf(host, docId, a)
  if (!bytes) return
  const target = await window.papertidy.files.chooseAttachmentPath(a.name)
  if (!target) return
  const r = await window.papertidy.files.writeBytesTo(target.id, bytes.slice().buffer)
  if (r.ok) toast.success(`Saved “${target.name}”`)
  else toast.error('Couldn’t save the attachment', { description: r.message })
}

/**
 * Open (answer 2): a PDF opens in PaperTidy as a new tab; other files open with
 * their default app from a temporary copy, after asking; programs and
 * scripts never open (they can be saved).
 */
export async function openAttachment(
  host: EngineHost,
  docs: DocumentController,
  docId: string,
  a: AttachmentInfo
): Promise<void> {
  const isPdf = a.name.toLowerCase().endsWith('.pdf') || a.mime === 'application/pdf'
  if (!isPdf && !mayOpen(a.name)) {
    toast.error(`PaperTidy doesn’t open “${a.name}”`, {
      description:
        'PaperTidy only opens documents, pictures, audio and video: other files can harm your computer. Save it instead, if you trust it.',
      action: { label: 'Save…', onClick: () => void saveAttachment(host, docId, a) }
    })
    return
  }
  const bytes = await bytesOf(host, docId, a)
  if (!bytes) return
  if (isPdf) {
    await docs.openNew(a.name, bytes.slice().buffer)
    return
  }
  if (
    !(await confirm(
      `Open “${a.name}”?`,
      'It opens in the app your computer uses for this kind of file. Files inside documents can be harmful: open it only if you trust where the document came from.',
      'Open'
    ))
  )
    return
  const r = await window.papertidy.files.openAttachment(a.name, bytes.slice().buffer)
  if (!r.ok) toast.error(`Couldn’t open “${a.name}”`, { description: r.message })
}

export async function removeAttachment(
  commands: CommandBus,
  docId: string,
  a: AttachmentInfo
): Promise<void> {
  if (a.ref.kind === 'document') await commands.run(docId, { kind: 'removeAttachment', key: a.ref.key })
  else await commands.run(docId, { kind: 'deleteAnnotations', page: a.ref.page, ids: [a.ref.id] })
}
