import { useState } from 'react'
import { FileX, SquareDashed, ScanText, X, type LucideIcon } from 'lucide-react'
import { parseRanges } from '@shared/pages/page-ranges'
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
import { cn } from '@/lib/utils'
import type { CommandBus } from '../../state/commands'
import type { RenderService } from '../render-service'
import { useViews, views } from '../view-store'
import { redact, useRedact, type RedactTool } from './redact-store'

const TOOLS: readonly {
  readonly id: RedactTool
  readonly label: string
  readonly hint: string
  readonly icon: LucideIcon
}[] = [
  { id: 'text', label: 'Mark text', hint: 'Select text to mark it', icon: ScanText },
  { id: 'area', label: 'Mark area', hint: 'Drag a box to mark an area', icon: SquareDashed }
]

/** Mark whole pages: the current one, or ranges. */
function MarkPagesDialog({ docId, commands }: { docId: string; commands: CommandBus }): React.JSX.Element {
  const view = useViews((s) => s.views[docId])
  const count = view?.sizes.length ?? 0
  const current = (view?.page ?? 0) + 1
  const [which, setWhich] = useState<'current' | 'ranges'>('current')
  const [ranges, setRanges] = useState('')
  const [error, setError] = useState<string | null>(null)
  const close = (): void => {
    redact.markPages(null)
  }
  const mark = async (): Promise<void> => {
    const v = views.get(docId)
    if (!v) return
    let pages: number[]
    if (which === 'current') pages = [v.page]
    else {
      const r = parseRanges(ranges, count)
      if (!r.ok) {
        setError(r.message)
        return
      }
      pages = [...new Set(r.value)].sort((a, b) => a - b)
    }
    close()
    await commands.run(docId, {
      kind: 'addRedactions',
      items: pages.map((page) => {
        const size = v.sizes[page] ?? { width: 0, height: 0 }
        return { page, rect: [0, 0, size.width, size.height] as const }
      })
    })
  }
  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open) close()
      }}
    >
      <DialogContent data-testid="mark-pages-dialog">
        <DialogHeader>
          <DialogTitle>Mark Pages for Redaction</DialogTitle>
          <DialogDescription>Everything on these pages is removed when you apply.</DialogDescription>
        </DialogHeader>
        <form
          className="flex flex-col gap-3"
          onSubmit={(e) => {
            e.preventDefault()
            void mark()
          }}
        >
          <label className="flex items-center gap-2 text-sm">
            <input
              type="radio"
              name="which"
              checked={which === 'current'}
              onChange={() => {
                setWhich('current')
              }}
            />
            This page ({current})
          </label>
          <label className="flex items-center gap-2 text-sm">
            <input
              type="radio"
              name="which"
              data-testid="mark-pages-ranges-choice"
              checked={which === 'ranges'}
              onChange={() => {
                setWhich('ranges')
              }}
            />
            Pages
            <Input
              data-testid="mark-pages-ranges"
              className="h-8 flex-1"
              placeholder={`e.g. 1-3, 5 (of ${count})`}
              value={ranges}
              onFocus={() => {
                setWhich('ranges')
              }}
              onChange={(e) => {
                setRanges(e.target.value)
                setError(null)
              }}
            />
          </label>
          {error && (
            <p className="text-sm text-destructive" role="alert" data-testid="mark-pages-error">
              {error}
            </p>
          )}
          <DialogFooter>
            <Button type="button" variant="outline" onClick={close}>
              Cancel
            </Button>
            <Button type="submit" data-testid="mark-pages-ok">
              Mark
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  )
}

/**
 * View > Redact (M10): mark text, areas or pages. Marks show as outlined
 * boxes and can be selected, deleted and undone like any annotation;
 * nothing is removed until they are applied.
 */
export function RedactToolbar({
  docId,
  commands,
  children
}: {
  docId: string
  render: RenderService
  commands: CommandBus
  /** More actions (search, review, apply), from later parts of the module. */
  children?: React.ReactNode
}): React.JSX.Element | null {
  const on = useRedact((s) => s.on)
  const tool = useRedact((s) => s.tool)
  const dialog = useRedact((s) => s.pagesDialog)
  if (!on) return null
  return (
    <div
      role="toolbar"
      aria-label="Redact"
      data-testid="redact-toolbar"
      className="flex h-10 shrink-0 items-center gap-1 border-b bg-red-50/60 px-2 text-sm dark:bg-red-950/30"
    >
      <span className="mr-1 font-medium text-red-700 dark:text-red-400">Redact</span>
      {TOOLS.map((t) => (
        <Button
          key={t.id}
          variant="ghost"
          size="sm"
          title={t.hint}
          aria-pressed={tool === t.id}
          data-testid={`redact-tool-${t.id}`}
          className={cn(tool === t.id && 'bg-background shadow-sm')}
          onClick={() => {
            redact.setTool(t.id)
          }}
        >
          <t.icon />
          {t.label}
        </Button>
      ))}
      <Button
        variant="ghost"
        size="sm"
        data-testid="redact-mark-pages"
        onClick={() => {
          redact.markPages(docId)
        }}
      >
        <FileX />
        Mark pages…
      </Button>
      <div className="mx-1 h-5 w-px bg-border" />
      {children}
      <span className="ml-auto text-xs text-muted-foreground">
        Marks remove nothing until you apply them.
      </span>
      <Button
        variant="ghost"
        size="icon"
        className="size-7"
        aria-label="Close Redact"
        onClick={() => {
          redact.close()
        }}
      >
        <X />
      </Button>
      {dialog === docId && <MarkPagesDialog docId={docId} commands={commands} />}
    </div>
  )
}
