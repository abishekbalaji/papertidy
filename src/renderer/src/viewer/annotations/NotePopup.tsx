import { useEffect, useRef, useState } from 'react'
import { Trash2, X } from 'lucide-react'
import type { AnnotInfo } from '@shared/engine-types'
import { isReply } from '@shared/annotations/annot-geometry'
import { Button } from '@/components/ui/button'
import type { CommandBus } from '../../state/commands'
import { annotationAuthor } from '../../state/settings'
import { annotSelection } from './annotation-store'

const when = new Intl.DateTimeFormat(undefined, { dateStyle: 'medium', timeStyle: 'short' })

/**
 * PaperTidy's pop-up for a selected note (M4): its text (editable), the replies
 * in its thread with their review states, and a box to reply. Changes are
 * commands, so they undo like everything else. Keyed by the note's id and
 * text, so it starts over when either changes (undo, another app's edit).
 */
export function NotePopup({
  docId,
  note,
  annots,
  at,
  autoFocus,
  commands
}: {
  docId: string
  note: AnnotInfo
  annots: readonly AnnotInfo[]
  /** Pixel box of the note icon on the page. */
  at: readonly [number, number, number, number]
  autoFocus: boolean
  commands: CommandBus
}): React.JSX.Element {
  const [text, setText] = useState(note.contents)
  const [reply, setReply] = useState('')
  const editor = useRef<HTMLTextAreaElement>(null)
  useEffect(() => {
    if (autoFocus) editor.current?.focus()
  }, [autoFocus, note.id])

  const replies = annots
    .filter((a) => isReply(a) && a.inReplyTo === note.id)
    .sort((a, b) => (a.created ?? 0) - (b.created ?? 0))
  const canEdit = note.editable

  const commitText = (): void => {
    if (!canEdit || text === note.contents) return
    void commands.run(docId, { kind: 'setAnnotationContents', page: note.page, id: note.id, contents: text })
  }
  const sendReply = (): void => {
    const contents = reply.trim()
    if (!contents) return
    setReply('')
    void commands.run(docId, {
      kind: 'addReply',
      page: note.page,
      parentId: note.id,
      contents,
      author: annotationAuthor()
    })
  }

  return (
    <div
      data-testid="note-popup"
      data-popup
      role="dialog"
      aria-label="Note"
      className="absolute z-30 flex w-72 flex-col gap-2 rounded-md border bg-popover p-3 text-sm text-popover-foreground shadow-lg"
      style={{ left: at[2] + 8, top: at[1] }}
      onPointerDown={(e) => {
        // Clicks in here are not page clicks (text selection, tools).
        e.stopPropagation()
      }}
    >
      <div className="flex items-start justify-between gap-2">
        <div className="min-w-0">
          <div className="truncate font-medium">{note.author || 'Note'}</div>
          {note.modified !== null && (
            <div className="text-xs text-muted-foreground">{when.format(note.modified)}</div>
          )}
        </div>
        <Button
          variant="ghost"
          size="icon-sm"
          aria-label="Close note"
          onClick={() => {
            commitText()
            annotSelection.clear()
          }}
        >
          <X />
        </Button>
      </div>
      <textarea
        ref={editor}
        data-testid="note-text"
        aria-label="Note text"
        className="min-h-20 resize-y rounded border bg-background p-2 text-sm outline-none focus:ring-2 focus:ring-ring disabled:opacity-70"
        value={text}
        disabled={!canEdit}
        placeholder={canEdit ? 'Write a note…' : ''}
        onChange={(e) => {
          setText(e.target.value)
        }}
        onBlur={commitText}
        onKeyDown={(e) => {
          if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) {
            e.preventDefault()
            commitText()
          }
        }}
      />
      {replies.length > 0 && (
        <ul className="flex max-h-48 flex-col gap-2 overflow-y-auto border-t pt-2" aria-label="Replies">
          {replies.map((r) => (
            <li key={r.id} data-testid="note-reply" className="group flex items-start gap-2">
              <div className="min-w-0 flex-1">
                <div className="text-xs">
                  <span className="font-medium">{r.author || 'Reply'}</span>
                  {r.modified !== null && (
                    <span className="text-muted-foreground"> · {when.format(r.modified)}</span>
                  )}
                </div>
                {r.state ? (
                  <div className="text-xs text-muted-foreground" data-testid="note-reply-state">
                    Status: {r.state}
                  </div>
                ) : (
                  <div className="whitespace-pre-wrap">{r.contents}</div>
                )}
              </div>
              {r.deletable && (
                <Button
                  variant="ghost"
                  size="icon-sm"
                  aria-label="Delete reply"
                  className="opacity-0 group-hover:opacity-100 focus:opacity-100"
                  onClick={() => {
                    void commands.run(docId, { kind: 'deleteAnnotations', page: r.page, ids: [r.id] })
                  }}
                >
                  <Trash2 />
                </Button>
              )}
            </li>
          ))}
        </ul>
      )}
      {!note.locked && (
        <div className="flex gap-2 border-t pt-2">
          <textarea
            data-testid="note-reply-text"
            aria-label="Reply"
            className="min-h-9 flex-1 resize-none rounded border bg-background p-1.5 text-sm outline-none focus:ring-2 focus:ring-ring"
            rows={1}
            value={reply}
            placeholder="Reply…"
            onChange={(e) => {
              setReply(e.target.value)
            }}
            onKeyDown={(e) => {
              if (e.key === 'Enter' && !e.shiftKey) {
                e.preventDefault()
                sendReply()
              }
            }}
          />
          <Button size="sm" onClick={sendReply} disabled={!reply.trim()}>
            Reply
          </Button>
        </div>
      )}
    </div>
  )
}
