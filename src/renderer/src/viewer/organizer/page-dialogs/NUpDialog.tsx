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
import {
  PAPER_NAMES,
  PAPER_SIZES,
  paperSize,
  toPoints,
  type Orientation,
  type PaperName
} from '@shared/pages/paper'
import type { EngineHost } from '../../../engine-host/engine-host'
import type { DocumentController } from '../../../state/documents'
import { nUp } from '../assemble-actions'

/** N-up: 2 or 4 pages on each sheet, in a new document. */
export function NUpDialog({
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
  const [perSheet, setPerSheet] = useState<2 | 4>(2)
  const [paper, setPaper] = useState<PaperName | 'auto'>('auto')
  const [orientation, setOrientation] = useState<Orientation>('landscape')
  const [order, setOrder] = useState<'across' | 'down'>('across')
  const [margin, setMargin] = useState('6')
  const [borders, setBorders] = useState(false)
  const mm = Number(margin)
  const error = !Number.isFinite(mm) || mm < 0 || mm > 50 ? 'The margin is a number of mm, 0 to 50.' : null
  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open) onClose()
      }}
    >
      <DialogContent data-testid="nup-dialog">
        <DialogHeader>
          <DialogTitle>Pages per Sheet</DialogTitle>
          <DialogDescription>
            Makes a new document for printing several pages on each sheet. Comments are printed on the pages;
            links and form fields don’t carry over.
          </DialogDescription>
        </DialogHeader>
        <form
          className="flex flex-col gap-3 text-sm"
          onSubmit={(e) => {
            e.preventDefault()
            if (error) return
            onClose()
            void nUp(host, docs, docId, {
              perSheet,
              sheet: paper === 'auto' ? null : paperSize(paper, orientation),
              order,
              margin: toPoints(mm, 'mm'),
              borders
            })
          }}
        >
          <div className="flex items-center gap-4">
            {([2, 4] as const).map((n) => (
              <label key={n} className="flex items-center gap-2">
                <input
                  type="radio"
                  name="nup-count"
                  data-testid={`nup-${n}`}
                  checked={perSheet === n}
                  onChange={() => {
                    setPerSheet(n)
                  }}
                />
                {n} pages per sheet
              </label>
            ))}
          </div>
          <div className="flex items-center gap-2">
            <Label htmlFor="nup-paper" className="w-20">
              Sheet
            </Label>
            <select
              id="nup-paper"
              data-testid="nup-paper"
              className="h-8 rounded-md border bg-background px-2"
              value={paper}
              onChange={(e) => {
                setPaper(e.target.value as PaperName | 'auto')
              }}
            >
              <option value="auto">Fits the pages</option>
              {PAPER_NAMES.map((p) => (
                <option key={p} value={p}>
                  {PAPER_SIZES[p].label}
                </option>
              ))}
            </select>
            {paper !== 'auto' && (
              <select
                aria-label="Orientation"
                className="h-8 rounded-md border bg-background px-2"
                value={orientation}
                onChange={(e) => {
                  setOrientation(e.target.value as Orientation)
                }}
              >
                <option value="portrait">Portrait</option>
                <option value="landscape">Landscape</option>
              </select>
            )}
          </div>
          <div className="flex items-center gap-2">
            <Label htmlFor="nup-order" className="w-20">
              Order
            </Label>
            <select
              id="nup-order"
              className="h-8 rounded-md border bg-background px-2"
              value={order}
              onChange={(e) => {
                setOrder(e.target.value as 'across' | 'down')
              }}
            >
              <option value="across">Across, then down</option>
              <option value="down">Down, then across</option>
            </select>
          </div>
          <div className="flex items-center gap-2">
            <Label htmlFor="nup-margin" className="w-20">
              Margin
            </Label>
            <Input
              id="nup-margin"
              className="h-8 w-20"
              inputMode="decimal"
              value={margin}
              onChange={(e) => {
                setMargin(e.target.value)
              }}
            />
            mm
          </div>
          <label className="flex items-center gap-2">
            <input
              type="checkbox"
              checked={borders}
              onChange={(e) => {
                setBorders(e.target.checked)
              }}
            />
            Draw a border around each page
          </label>
          {error && <p className="text-destructive">{error}</p>}
          <DialogFooter>
            <Button type="button" variant="outline" onClick={onClose}>
              Cancel
            </Button>
            <Button type="submit" disabled={error !== null}>
              Make Sheets
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  )
}
