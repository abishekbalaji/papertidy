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
import { fromPoints, toPoints, type Unit } from '@shared/pages/paper'
import type { CommandBus } from '../../../state/commands'
import { useViews } from '../../view-store'
import { targetPages } from '../actions'
import { useOrganizer } from '../../core/organizer-store'
import type { EngineHost } from '../../../engine-host/engine-host'
import { parseRanges, type RangeResult } from '@shared/pages/page-ranges'
import type { DocumentController } from '../../../state/documents'
import { cropToContent, cropToMargins, marginBoxes, removeCrop, type Margins } from '../crop-actions'
import { cropMode } from '../crop-tool'
import type { DrawnCrop } from '../../core/organizer-store'
import { toast } from 'sonner'

type CropScope = 'pages' | 'all' | 'even' | 'odd' | 'range'

/**
 * Crop Pages: margins (top, right, bottom, left, as the page is shown) for
 * some pages; or remove white margins; or remove the crop. A box drawn on
 * a page arrives here as that page's margins.
 */
export function CropDialog({
  docId,
  drawn,
  commands,
  host,
  docs,
  onClose
}: {
  docId: string
  drawn: DrawnCrop | null
  commands: CommandBus
  host: EngineHost
  docs: DocumentController
  onClose: () => void
}): React.JSX.Element {
  const sizes = useViews((s) => s.views[docId]?.sizes ?? [])
  const organizing = useOrganizer((s) => s.open[docId] === true)
  const count = sizes.length
  const chosen = drawn ? [drawn.page] : [...targetPages(docId)].sort((a, b) => a - b)
  const first = chosen[0] ?? 0
  const start = ((): Margins => {
    const s = sizes[first]
    if (!drawn || !s) return { top: 0, right: 0, bottom: 0, left: 0 }
    const [x0, y0, x1, y1] = drawn.rect
    return { top: y0, right: s.width - x1, bottom: s.height - y1, left: x0 }
  })()
  const [unit, setUnit] = useState<Unit>('mm')
  const show = (pt: number): string => String(+fromPoints(Math.max(0, pt), 'mm').toFixed(1))
  const [m, setM] = useState({
    top: show(start.top),
    right: show(start.right),
    bottom: show(start.bottom),
    left: show(start.left)
  })
  const [scope, setScope] = useState<CropScope>('pages')
  const [ranges, setRanges] = useState('')

  const pages = ((): RangeResult<number[]> => {
    const all = Array.from({ length: count }, (_, i) => i)
    switch (scope) {
      case 'pages':
        return { ok: true, value: chosen }
      case 'all':
        return { ok: true, value: all }
      case 'even':
        return { ok: true, value: all.filter((p) => p % 2 === 1) }
      case 'odd':
        return { ok: true, value: all.filter((p) => p % 2 === 0) }
      case 'range':
        return parseRanges(ranges, count)
    }
  })()
  const margins: Margins = {
    top: toPoints(Number(m.top), unit),
    right: toPoints(Number(m.right), unit),
    bottom: toPoints(Number(m.bottom), unit),
    left: toPoints(Number(m.left), unit)
  }
  const numbers = Object.values(margins).every((v) => Number.isFinite(v) && v >= 0)
  const fits = pages.ok && numbers ? marginBoxes(docId, pages.value, margins) : null
  const error = !pages.ok
    ? pages.message
    : pages.value.length === 0
      ? 'There are no such pages.'
      : !numbers
        ? 'Margins are numbers, 0 or more.'
        : fits && !fits.ok
          ? `The margins leave nothing of page ${fits.page + 1}.`
          : null
  const target = pages.ok ? pages.value : []
  const which = chosen.length === 1 ? `Page ${first + 1}` : `The ${chosen.length} selected pages`

  const field = (key: keyof typeof m, label: string): React.JSX.Element => (
    <label className="flex items-center gap-2">
      <span className="w-14">{label}</span>
      <Input
        aria-label={`${label} margin`}
        data-testid={`crop-${key}`}
        className="h-8 w-20"
        inputMode="decimal"
        value={m[key]}
        onChange={(e) => {
          setM({ ...m, [key]: e.target.value })
        }}
      />
    </label>
  )

  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open) onClose()
      }}
    >
      <DialogContent data-testid="crop-dialog">
        <DialogHeader>
          <DialogTitle>Crop Pages</DialogTitle>
          <DialogDescription>
            Cropping hides the margins; nothing is removed from the file. Remove Crop shows them again.
          </DialogDescription>
        </DialogHeader>
        <form
          className="flex flex-col gap-3 text-sm"
          onSubmit={(e) => {
            e.preventDefault()
            if (error) return
            onClose()
            void cropToMargins(commands, docId, target, margins)
          }}
        >
          <div className="grid grid-cols-2 gap-2">
            {field('top', 'Top')}
            {field('bottom', 'Bottom')}
            {field('left', 'Left')}
            {field('right', 'Right')}
          </div>
          <label className="flex items-center gap-2">
            <span className="w-14">Unit</span>
            <select
              aria-label="Unit"
              className="h-8 rounded-md border bg-background px-2"
              value={unit}
              onChange={(e) => {
                const u = e.target.value as Unit
                const conv = (v: string): string =>
                  String(+fromPoints(toPoints(Number(v), unit), u).toFixed(2))
                setM({ top: conv(m.top), right: conv(m.right), bottom: conv(m.bottom), left: conv(m.left) })
                setUnit(u)
              }}
            >
              <option value="mm">mm</option>
              <option value="in">in</option>
              <option value="pt">pt</option>
            </select>
          </label>
          <div className="flex items-center gap-2">
            <Label htmlFor="crop-scope" className="w-14">
              Pages
            </Label>
            <select
              id="crop-scope"
              data-testid="crop-scope"
              className="h-8 rounded-md border bg-background px-2"
              value={scope}
              onChange={(e) => {
                setScope(e.target.value as CropScope)
              }}
            >
              <option value="pages">{which}</option>
              <option value="all">All pages</option>
              <option value="odd">Odd pages</option>
              <option value="even">Even pages</option>
              <option value="range">Pages…</option>
            </select>
            {scope === 'range' && (
              <Input
                aria-label="Page ranges"
                data-testid="crop-ranges"
                className="h-8 flex-1"
                placeholder="1-3, 5"
                value={ranges}
                onChange={(e) => {
                  setRanges(e.target.value)
                }}
              />
            )}
          </div>
          {error && <p className="text-destructive">{error}</p>}
          <div className="flex flex-wrap gap-2">
            {!organizing && (
              <Button
                type="button"
                variant="outline"
                size="sm"
                onClick={() => {
                  onClose()
                  cropMode.start(docId)
                  toast.message('Drag a box on a page to crop it. Esc cancels.', { id: 'crop-mode' })
                }}
              >
                Draw on the Page
              </Button>
            )}
            <Button
              type="button"
              variant="outline"
              size="sm"
              disabled={target.length === 0}
              onClick={() => {
                onClose()
                void cropToContent(host, docs, commands, docId, target, toPoints(2, 'mm'))
              }}
            >
              Remove White Margins
            </Button>
            <Button
              type="button"
              variant="outline"
              size="sm"
              disabled={target.length === 0}
              onClick={() => {
                onClose()
                void removeCrop(commands, docId, target)
              }}
            >
              Remove Crop
            </Button>
          </div>
          <DialogFooter>
            <Button type="button" variant="outline" onClick={onClose}>
              Cancel
            </Button>
            <Button type="submit" disabled={error !== null}>
              Crop
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  )
}
