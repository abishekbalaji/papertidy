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
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { useViews } from '../../view-store'
import { targetPages } from '../actions'
import type { EngineHost } from '../../../engine-host/engine-host'
import { formatRanges, parseRanges } from '@shared/pages/page-ranges'
import type { DocumentController } from '../../../state/documents'
import { extractPages } from '../assemble-actions'

/** Extract Pages: which pages go into a new document (the selection, or the current page, to start with). */
export function ExtractDialog({
  docId,
  host,
  docs,
  onClose
}: {
  docId: string
  host: EngineHost
  docs: DocumentController
  onClose: () => void
}): React.JSX.Element {
  const count = useViews((s) => s.views[docId]?.sizes.length ?? 0)
  const [ranges, setRanges] = useState(() => formatRanges([...targetPages(docId)].sort((a, b) => a - b)))
  const parsed = parseRanges(ranges, count)
  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open) onClose()
      }}
    >
      <DialogContent data-testid="extract-dialog">
        <DialogHeader>
          <DialogTitle>Extract Pages</DialogTitle>
          <DialogDescription>The pages go into a new document. This one doesn’t change.</DialogDescription>
        </DialogHeader>
        <form
          className="flex flex-col gap-3 text-sm"
          onSubmit={(e) => {
            e.preventDefault()
            if (!parsed.ok) return
            onClose()
            void extractPages(host, docs, docId, parsed.value)
          }}
        >
          <div className="flex flex-col gap-1.5">
            <Label htmlFor="extract-pages">Pages</Label>
            <Input
              id="extract-pages"
              data-testid="extract-pages"
              autoFocus
              placeholder="For example 1-3, 5, 8-"
              value={ranges}
              onChange={(e) => {
                setRanges(e.target.value)
              }}
            />
            {!parsed.ok && <p className="text-destructive">{parsed.message}</p>}
          </div>
          <DialogFooter>
            <Button type="button" variant="outline" onClick={onClose}>
              Cancel
            </Button>
            <Button type="submit" disabled={!parsed.ok}>
              Extract
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  )
}
