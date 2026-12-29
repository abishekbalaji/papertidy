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
import type { CommandBus } from '../../../state/commands'
import { useViews } from '../../view-store'
import { labelsFor, type LabelRange, type LabelStyle } from '@shared/pages/page-labels'
import { useLabels } from '../../labels-store'
import { X } from 'lucide-react'

const STYLE_NAMES: readonly [LabelStyle, string][] = [
  ['D', '1, 2, 3'],
  ['r', 'i, ii, iii'],
  ['R', 'I, II, III'],
  ['a', 'a, b, c'],
  ['A', 'A, B, C'],
  ['none', 'Prefix only']
]

interface LabelRow {
  readonly key: number
  readonly start: string
  readonly style: LabelStyle
  readonly prefix: string
  readonly first: string
}

let rowKey = 1

/**
 * Page Labels: numbering as printed, in ranges (front matter i, ii, iii,
 * then 1, 2, 3). Each range runs until the next. One undo step.
 */
export function LabelsDialog({
  docId,
  commands,
  onClose
}: {
  docId: string
  commands: CommandBus
  onClose: () => void
}): React.JSX.Element | null {
  // The form starts from the document's ranges: wait until they are loaded.
  const current = useLabels((s) => s.byDoc[docId]?.ranges)
  if (!current) return null
  return <LabelsForm docId={docId} current={current} commands={commands} onClose={onClose} />
}

function LabelsForm({
  docId,
  current,
  commands,
  onClose
}: {
  docId: string
  current: readonly LabelRange[]
  commands: CommandBus
  onClose: () => void
}): React.JSX.Element {
  const count = useViews((s) => s.views[docId]?.sizes.length ?? 0)
  const [rows, setRows] = useState<readonly LabelRow[]>(() => {
    const from =
      current.length > 0 && current[0]?.start === 0
        ? current
        : [{ start: 0, style: 'D' as const, prefix: '', first: 1 }, ...current]
    return from.map((r) => ({
      key: rowKey++,
      start: String(r.start + 1),
      style: r.style,
      prefix: r.prefix,
      first: String(r.first)
    }))
  })
  const ranges: LabelRange[] = rows.map((r) => ({
    start: Number(r.start) - 1,
    style: r.style,
    prefix: r.prefix,
    first: Number(r.first)
  }))
  const starts = ranges.map((r) => r.start)
  const error = ranges.some((r) => !Number.isInteger(r.start) || r.start < 0 || r.start >= count)
    ? `Ranges start on a page from 1 to ${count}.`
    : new Set(starts).size !== starts.length
      ? 'Two ranges start on the same page.'
      : ranges.some((r) => !Number.isInteger(r.first) || r.first < 1)
        ? 'Numbering starts at 1 or more.'
        : null
  const preview = error ? [] : labelsFor(ranges, count)
  const patch = (key: number, p: Partial<LabelRow>): void => {
    setRows((list) => list.map((r) => (r.key === key ? { ...r, ...p } : r)))
  }
  const plain =
    ranges.length === 1 && ranges[0]?.style === 'D' && ranges[0].prefix === '' && ranges[0].first === 1

  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open) onClose()
      }}
    >
      <DialogContent data-testid="labels-dialog" className="sm:max-w-xl">
        <DialogHeader>
          <DialogTitle>Page Labels</DialogTitle>
          <DialogDescription>
            How pages are numbered as printed, for example i, ii, iii for the front matter, then 1, 2, 3.
          </DialogDescription>
        </DialogHeader>
        <form
          className="flex flex-col gap-3 text-sm"
          onSubmit={(e) => {
            e.preventDefault()
            if (error) return
            onClose()
            void commands.run(docId, { kind: 'setPageLabels', ranges: plain ? [] : ranges })
          }}
        >
          <div className="grid grid-cols-[5rem_1fr_6rem_5rem_2rem] items-center gap-2 text-xs text-muted-foreground">
            <span>From page</span>
            <span>Style</span>
            <span>Prefix</span>
            <span>Start at</span>
            <span />
          </div>
          {rows.map((r, i) => (
            <div
              key={r.key}
              data-testid="label-range"
              className="grid grid-cols-[5rem_1fr_6rem_5rem_2rem] items-center gap-2"
            >
              <Input
                aria-label="From page"
                className="h-8"
                inputMode="numeric"
                disabled={i === 0}
                value={r.start}
                onChange={(e) => {
                  patch(r.key, { start: e.target.value })
                }}
              />
              <select
                aria-label="Style"
                className="h-8 rounded-md border bg-background px-2"
                value={r.style}
                onChange={(e) => {
                  patch(r.key, { style: e.target.value as LabelStyle })
                }}
              >
                {STYLE_NAMES.map(([v, name]) => (
                  <option key={v} value={v}>
                    {name}
                  </option>
                ))}
              </select>
              <Input
                aria-label="Prefix"
                className="h-8"
                maxLength={100}
                value={r.prefix}
                onChange={(e) => {
                  patch(r.key, { prefix: e.target.value })
                }}
              />
              <Input
                aria-label="Start at"
                className="h-8"
                inputMode="numeric"
                disabled={r.style === 'none'}
                value={r.first}
                onChange={(e) => {
                  patch(r.key, { first: e.target.value })
                }}
              />
              <Button
                type="button"
                variant="ghost"
                size="icon-sm"
                aria-label="Remove range"
                disabled={i === 0}
                onClick={() => {
                  setRows((list) => list.filter((x) => x.key !== r.key))
                }}
              >
                <X />
              </Button>
            </div>
          ))}
          <div>
            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={() => {
                const last = Math.max(...ranges.map((x) => (Number.isInteger(x.start) ? x.start : 0)))
                const next = Math.min(count, last + 2)
                setRows((list) => [
                  ...list,
                  { key: rowKey++, start: String(next), style: 'D', prefix: '', first: '1' }
                ])
              }}
            >
              Add Range
            </Button>
          </div>
          {error ? (
            <p className="text-destructive">{error}</p>
          ) : (
            <p className="text-muted-foreground" data-testid="labels-preview">
              {preview.slice(0, 12).join(', ')}
              {preview.length > 12 ? ', \u2026' : ''}
            </p>
          )}
          <DialogFooter>
            <Button type="button" variant="outline" onClick={onClose}>
              Cancel
            </Button>
            <Button type="submit" disabled={error !== null}>
              Save Labels
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  )
}
