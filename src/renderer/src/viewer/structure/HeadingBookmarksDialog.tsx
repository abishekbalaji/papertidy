import { useEffect, useState } from 'react'
import * as Comlink from 'comlink'
import { toast } from 'sonner'
import { Button } from '@/components/ui/button'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle
} from '@/components/ui/dialog'
import { Input } from '@/components/ui/input'
import type { CommandBus } from '../../state/commands'
import type { DocumentController } from '../../state/documents'
import { withProgress } from '../../state/progress'
import type { RenderService } from '../render-service'
import { ui } from '../ui-store'
import { views } from '../view-store'
import { headingsDialog, useHeadingsDialog } from './headings-store'

/**
 * Document > Bookmarks from Headings… (M16): headings found by size (M14's
 * rule), nested by level, replacing the bookmarks or added after them. One
 * undo step.
 */
export function HeadingBookmarksDialog(props: {
  render: RenderService
  docs: DocumentController
  commands: CommandBus
}): React.JSX.Element | null {
  const docId = useHeadingsDialog((s) => s.docId)
  if (!docId) return null
  return <HeadingsForm {...props} docId={docId} />
}

function HeadingsForm({
  render,
  docs,
  commands,
  docId
}: {
  render: RenderService
  docs: DocumentController
  commands: CommandBus
  docId: string
}): React.JSX.Element {
  const pages = views.get(docId)?.sizes.length ?? 1
  const [hasOutline, setHasOutline] = useState(false)
  const [mode, setMode] = useState<'replace' | 'append'>('replace')
  const [from, setFrom] = useState('1')
  const [to, setTo] = useState(String(pages))
  const [depth, setDepth] = useState<1 | 2 | 3>(3)
  useEffect(() => {
    void render.host.outline(docId).then((r) => {
      setHasOutline(r.ok && r.value.length > 0)
    })
  }, [docId, render])

  const a = Number(from)
  const b = Number(to)
  const rangeOk = Number.isInteger(a) && Number.isInteger(b) && a >= 1 && b >= a && b <= pages

  const run = async (): Promise<void> => {
    headingsDialog.close()
    const bytes = await render.host.currentBytes(docId)
    if (!bytes.ok) {
      toast.error('Couldn’t read the document', { description: bytes.error.message })
      return
    }
    const r = await withProgress('Finding headings…', (signal, report) =>
      render.host.runJob(
        (api) =>
          api.headingBookmarks(
            bytes.value.slice().buffer,
            docs.passwordOf(docId),
            { from: a - 1, to: b, depth },
            Comlink.proxy((done: number, total: number) => {
              report(`Finding headings… page ${done} of ${total}`)
            })
          ),
        signal
      )
    )
    if (!r.ok) {
      if (r.error.code !== 'CANCELLED')
        toast.error('Couldn’t find headings', { description: r.error.message })
      return
    }
    if (r.value.length === 0) {
      toast.message('No headings found', {
        description:
          'Headings are found by size: lines clearly larger than the body text. This document has none.'
      })
      return
    }
    const done = await commands.run(docId, {
      kind: 'setBookmarks',
      items: r.value,
      mode: hasOutline ? mode : 'append'
    })
    if (done.ok) ui.setSidebarTab('outline')
  }

  return (
    <Dialog
      open
      onOpenChange={(o) => {
        if (!o) headingsDialog.close()
      }}
    >
      <DialogContent data-testid="headings-dialog" className="max-w-md">
        <DialogHeader>
          <DialogTitle>Bookmarks from Headings</DialogTitle>
          <DialogDescription>
            Headings are lines clearly larger than the body text; up to three levels, nested.
          </DialogDescription>
        </DialogHeader>
        {hasOutline && (
          <fieldset className="flex flex-col gap-1 text-sm">
            {(['replace', 'append'] as const).map((m) => (
              <label key={m} className="flex items-center gap-2">
                <input
                  type="radio"
                  name="headings-mode"
                  data-testid={`headings-mode-${m}`}
                  checked={mode === m}
                  onChange={() => {
                    setMode(m)
                  }}
                />
                {m === 'replace' ? 'Replace the bookmarks' : 'Add after the bookmarks'}
              </label>
            ))}
          </fieldset>
        )}
        <div className="flex items-center gap-2 text-sm">
          Pages
          <Input
            aria-label="From page"
            data-testid="headings-from"
            className="w-20"
            value={from}
            onChange={(e) => {
              setFrom(e.target.value)
            }}
          />
          to
          <Input
            aria-label="To page"
            data-testid="headings-to"
            className="w-20"
            value={to}
            onChange={(e) => {
              setTo(e.target.value)
            }}
          />
          <span className="text-muted-foreground">of {pages}</span>
        </div>
        <label className="flex items-center gap-2 text-sm">
          Levels
          <select
            data-testid="headings-depth"
            className="h-9 rounded-md border bg-background px-2"
            value={depth}
            onChange={(e) => {
              setDepth(Number(e.target.value) as 1 | 2 | 3)
            }}
          >
            <option value={1}>1 (top headings only)</option>
            <option value={2}>2</option>
            <option value={3}>3</option>
          </select>
        </label>
        {!rangeOk && <p className="text-sm text-destructive">Pages must be between 1 and {pages}.</p>}
        <DialogFooter>
          <Button
            type="button"
            variant="outline"
            onClick={() => {
              headingsDialog.close()
            }}
          >
            Cancel
          </Button>
          <Button type="button" data-testid="headings-go" disabled={!rangeOk} onClick={() => void run()}>
            Add Bookmarks
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
