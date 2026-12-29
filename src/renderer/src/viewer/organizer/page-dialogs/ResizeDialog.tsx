import { useState } from 'react'
import { Button } from '@/components/ui/button'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle
} from '@/components/ui/dialog'
import { Label } from '@/components/ui/label'
import { PAPER_NAMES, PAPER_SIZES, paperSize, type Orientation, type PaperName } from '@shared/pages/paper'
import type { CommandBus } from '../../../state/commands'
import { useViews } from '../../view-store'
import { usePageScope } from './page-scope'

type Fit = 'match' | Orientation

/** Resize Pages: to a standard paper size, content scaled to fit and centred. */
export function ResizeDialog({
  docId,
  commands,
  onClose
}: {
  docId: string
  commands: CommandBus
  onClose: () => void
}): React.JSX.Element {
  const sizes = useViews((s) => s.views[docId]?.sizes ?? [])
  const [paper, setPaper] = useState<PaperName>('A4')
  const [fit, setFit] = useState<Fit>('match')
  const { pages, picker } = usePageScope(docId)
  const items = pages.ok
    ? pages.value.map((page) => {
        const s = sizes[page] ?? { width: 612, height: 792 }
        const o: Orientation = fit === 'match' ? (s.width > s.height ? 'landscape' : 'portrait') : fit
        return { page, ...paperSize(paper, o) }
      })
    : []
  const error = !pages.ok ? pages.message : items.length === 0 ? 'There are no such pages.' : null
  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open) onClose()
      }}
    >
      <DialogContent data-testid="resize-dialog">
        <DialogHeader>
          <DialogTitle>Resize Pages</DialogTitle>
          <DialogDescription>
            Each page becomes the new size; its content is scaled to fit and centred, with its comments.
          </DialogDescription>
        </DialogHeader>
        <form
          className="flex flex-col gap-3 text-sm"
          onSubmit={(e) => {
            e.preventDefault()
            if (error) return
            onClose()
            void commands.run(docId, { kind: 'resizePages', items })
          }}
        >
          <div className="flex items-center gap-2">
            <Label htmlFor="resize-paper" className="w-20">
              Size
            </Label>
            <select
              id="resize-paper"
              data-testid="resize-paper"
              className="h-8 rounded-md border bg-background px-2"
              value={paper}
              onChange={(e) => {
                setPaper(e.target.value as PaperName)
              }}
            >
              {PAPER_NAMES.map((p) => (
                <option key={p} value={p}>
                  {PAPER_SIZES[p].label}
                </option>
              ))}
            </select>
            <select
              aria-label="Orientation"
              data-testid="resize-fit"
              className="h-8 rounded-md border bg-background px-2"
              value={fit}
              onChange={(e) => {
                setFit(e.target.value as Fit)
              }}
            >
              <option value="match">As each page is</option>
              <option value="portrait">Portrait</option>
              <option value="landscape">Landscape</option>
            </select>
          </div>
          {picker}
          {error && <p className="text-destructive">{error}</p>}
          <DialogFooter>
            <Button type="button" variant="outline" onClick={onClose}>
              Cancel
            </Button>
            <Button type="submit" disabled={error !== null}>
              Resize
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  )
}
