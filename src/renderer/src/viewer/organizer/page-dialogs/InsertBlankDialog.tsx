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
  fromPoints,
  matchPaper,
  paperSize,
  toPoints,
  type Orientation,
  type PaperName,
  type Unit
} from '@shared/pages/paper'
import type { CommandBus } from '../../../state/commands'
import { useViews } from '../../view-store'
import { insertBlankPages, targetPages } from '../actions'

export function InsertBlankDialog({
  docId,
  commands,
  onClose
}: {
  docId: string
  commands: CommandBus
  onClose: () => void
}): React.JSX.Element {
  const view = useViews((s) => s.views[docId])
  const count = view?.sizes.length ?? 0
  const pages = targetPages(docId)
  const ref = pages.at(-1) ?? 0
  const refSize = view?.sizes[ref] ?? { width: 612, height: 792 }
  const matched = matchPaper(refSize.width, refSize.height)
  const [paper, setPaper] = useState<PaperName | 'same' | 'custom'>('same')
  const [orientation, setOrientation] = useState<Orientation>(
    matched?.orientation ?? (refSize.width > refSize.height ? 'landscape' : 'portrait')
  )
  const [unit, setUnit] = useState<Unit>('mm')
  const [w, setW] = useState(String(Math.round(fromPoints(refSize.width, 'mm'))))
  const [h, setH] = useState(String(Math.round(fromPoints(refSize.height, 'mm'))))
  const [howMany, setHowMany] = useState('1')
  const [where, setWhere] = useState<'after' | 'before' | 'end' | 'start'>('after')

  const size =
    paper === 'same'
      ? refSize
      : paper === 'custom'
        ? { width: toPoints(Number(w), unit), height: toPoints(Number(h), unit) }
        : paperSize(paper, orientation)
  const n = Number(howMany)
  const fits = (v: number): boolean => Number.isFinite(v) && v >= 3 && v <= 14400
  const valid = Number.isInteger(n) && n >= 1 && n <= 1000 && fits(size.width) && fits(size.height)
  const at = where === 'start' ? 0 : where === 'end' ? count : where === 'before' ? ref : ref + 1

  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open) onClose()
      }}
    >
      <DialogContent data-testid="insert-blank-dialog">
        <DialogHeader>
          <DialogTitle>Insert Blank Pages</DialogTitle>
          <DialogDescription>
            Same as page {ref + 1}: {Math.round(fromPoints(refSize.width, 'mm'))} ×{' '}
            {Math.round(fromPoints(refSize.height, 'mm'))} mm
            {matched ? ` (${PAPER_SIZES[matched.name].label})` : ''}.
          </DialogDescription>
        </DialogHeader>
        <form
          className="flex flex-col gap-3 text-sm"
          onSubmit={(e) => {
            e.preventDefault()
            if (!valid) return
            onClose()
            void insertBlankPages(commands, docId, at, n, size.width, size.height)
          }}
        >
          <div className="flex items-center gap-2">
            <Label htmlFor="blank-size" className="w-20">
              Size
            </Label>
            <select
              id="blank-size"
              data-testid="blank-size"
              className="h-8 rounded-md border bg-background px-2"
              value={paper}
              onChange={(e) => {
                setPaper(e.target.value as typeof paper)
              }}
            >
              <option value="same">Same as page {ref + 1}</option>
              {PAPER_NAMES.map((p) => (
                <option key={p} value={p}>
                  {PAPER_SIZES[p].label}
                </option>
              ))}
              <option value="custom">Custom…</option>
            </select>
            {paper !== 'same' && paper !== 'custom' && (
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
          {paper === 'custom' && (
            <div className="flex items-center gap-2">
              <span className="w-20" />
              <Input
                aria-label="Width"
                className="w-20"
                value={w}
                onChange={(e) => {
                  setW(e.target.value)
                }}
              />
              ×
              <Input
                aria-label="Height"
                className="w-20"
                value={h}
                onChange={(e) => {
                  setH(e.target.value)
                }}
              />
              <select
                aria-label="Unit"
                className="h-8 rounded-md border bg-background px-2"
                value={unit}
                onChange={(e) => {
                  const u = e.target.value as Unit
                  // Keep the size, show it in the new unit.
                  setW(String(+fromPoints(toPoints(Number(w), unit), u).toFixed(2)))
                  setH(String(+fromPoints(toPoints(Number(h), unit), u).toFixed(2)))
                  setUnit(u)
                }}
              >
                <option value="mm">mm</option>
                <option value="in">in</option>
                <option value="pt">pt</option>
              </select>
            </div>
          )}
          <div className="flex items-center gap-2">
            <Label htmlFor="blank-count" className="w-20">
              Pages
            </Label>
            <Input
              id="blank-count"
              data-testid="blank-count"
              className="w-20"
              inputMode="numeric"
              value={howMany}
              onChange={(e) => {
                setHowMany(e.target.value)
              }}
            />
          </div>
          <div className="flex items-center gap-2">
            <Label htmlFor="blank-where" className="w-20">
              Where
            </Label>
            <select
              id="blank-where"
              data-testid="blank-where"
              className="h-8 rounded-md border bg-background px-2"
              value={where}
              onChange={(e) => {
                setWhere(e.target.value as typeof where)
              }}
            >
              <option value="after">After page {ref + 1}</option>
              <option value="before">Before page {ref + 1}</option>
              <option value="start">At the start</option>
              <option value="end">At the end</option>
            </select>
          </div>
          <DialogFooter>
            <Button type="button" variant="outline" onClick={onClose}>
              Cancel
            </Button>
            <Button type="submit" disabled={!valid}>
              Insert
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  )
}
