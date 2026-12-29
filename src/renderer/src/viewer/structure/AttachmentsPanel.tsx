import { useEffect, useState } from 'react'
import { ExternalLink, FileDown, Paperclip, Trash2 } from 'lucide-react'
import { toast } from 'sonner'
import { Button } from '@/components/ui/button'
import type { AttachmentInfo } from '@shared/document/structure'
import type { CommandBus } from '../../state/commands'
import type { DocumentController } from '../../state/documents'
import { useLabels } from '../labels-store'
import type { RenderService } from '../render-service'
import { navigation } from '../view-actions'
import { useViews } from '../view-store'
import {
  attachFiles,
  chooseAttachments,
  openAttachment,
  removeAttachment,
  saveAttachment,
  sizeText
} from './attachment-actions'

/**
 * Attachments (M16): files attached to the document and file attachment
 * annotations on pages. Open, save, add (or drop files here) and remove.
 */
export function AttachmentsPanel({
  docId,
  render,
  commands,
  docs
}: {
  docId: string
  render: RenderService
  commands: CommandBus
  docs: DocumentController
}): React.JSX.Element {
  const [list, setList] = useState<readonly AttachmentInfo[] | null>(null)
  const [over, setOver] = useState(false)
  // Any change can add or remove one (an annotation attachment, an undo).
  const version = useViews((s) => s.views[docId]?.version ?? 0)
  const labels = useLabels((s) => {
    const l = s.byDoc[docId]
    return l?.custom ? l.labels : null
  })
  useEffect(() => {
    let live = true
    void render.host.attachments(docId).then((r) => {
      if (live) setList(r.ok ? r.value : [])
    })
    return () => {
      live = false
    }
  }, [docId, render, version])

  const host = render.host
  return (
    <div
      className="flex h-full flex-col"
      data-testid="attachments-panel"
      data-over={over || undefined}
      onDragOver={(e) => {
        if (!e.dataTransfer.types.includes('Files')) return
        e.preventDefault()
        e.stopPropagation()
        setOver(true)
      }}
      onDragLeave={() => {
        setOver(false)
      }}
      onDrop={(e) => {
        if (!e.dataTransfer.types.includes('Files')) return
        // Dropped here, files are attached rather than opened.
        e.preventDefault()
        e.stopPropagation()
        setOver(false)
        void (async () => {
          const picked = []
          for (const f of Array.from(e.dataTransfer.files)) {
            const p = await window.papertidy.files.grantDroppedAttachment(f)
            if (p) picked.push(p)
            else
              toast.error(`Can’t attach “${f.name}”`, {
                description: 'Only files (not folders) can be attached.'
              })
          }
          if (picked.length) await attachFiles(commands, docId, picked)
        })()
      }}
    >
      <div className="flex shrink-0 items-center gap-1 border-b px-1 py-1">
        <Button
          variant="ghost"
          size="sm"
          data-testid="attachment-add"
          onClick={() => void chooseAttachments(commands, docId)}
        >
          <Paperclip /> Add…
        </Button>
      </div>
      {list === null ? (
        <p className="p-3 text-sm text-muted-foreground">Loading…</p>
      ) : list.length === 0 ? (
        <p className="p-3 text-sm text-muted-foreground">No attachments. Add files, or drop them here.</p>
      ) : (
        <ul className="min-h-0 flex-1 overflow-y-auto p-1 text-sm" data-testid="attachment-list">
          {list.map((a) => {
            const key = a.ref.kind === 'document' ? `d:${a.ref.key}` : `a:${a.ref.page}:${a.ref.id}`
            return (
              <li
                key={key}
                data-testid="attachment"
                data-name={a.name}
                className="flex flex-col gap-0.5 rounded px-2 py-1.5 hover:bg-accent/60"
                onDoubleClick={() => void openAttachment(host, docs, docId, a)}
              >
                <div className="flex items-center gap-1">
                  <span className="min-w-0 flex-1 truncate font-medium" title={a.name}>
                    {a.name}
                  </span>
                  <Button
                    variant="ghost"
                    size="icon"
                    className="size-7"
                    aria-label={`Open ${a.name}`}
                    data-testid="attachment-open"
                    disabled={!a.embedded}
                    onClick={() => void openAttachment(host, docs, docId, a)}
                  >
                    <ExternalLink />
                  </Button>
                  <Button
                    variant="ghost"
                    size="icon"
                    className="size-7"
                    aria-label={`Save ${a.name}`}
                    data-testid="attachment-save"
                    disabled={!a.embedded}
                    onClick={() => void saveAttachment(host, docId, a)}
                  >
                    <FileDown />
                  </Button>
                  <Button
                    variant="ghost"
                    size="icon"
                    className="size-7"
                    aria-label={`Remove ${a.name}`}
                    data-testid="attachment-remove"
                    onClick={() => void removeAttachment(commands, docId, a)}
                  >
                    <Trash2 />
                  </Button>
                </div>
                <div className="flex gap-2 text-xs text-muted-foreground">
                  <span>{sizeText(a.size)}</span>
                  {a.page !== null ? (
                    <button
                      type="button"
                      className="underline-offset-2 hover:underline"
                      onClick={() => {
                        if (a.page !== null) navigation.goTo(docId, a.page)
                      }}
                    >
                      On page {labels?.[a.page] ?? a.page + 1}
                    </button>
                  ) : (
                    <span>Attached to the document</span>
                  )}
                  {a.modified && <span>{new Date(a.modified).toLocaleDateString()}</span>}
                </div>
                {a.description && <p className="text-xs text-muted-foreground">{a.description}</p>}
                {!a.embedded && (
                  <p className="text-xs text-muted-foreground">A link to a file outside the PDF.</p>
                )}
              </li>
            )
          })}
        </ul>
      )}
    </div>
  )
}
