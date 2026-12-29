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
import { movePages, targetPages } from '../actions'
import { pagesText } from './page-scope'

export function MoveDialog({
  docId,
  commands,
  onClose
}: {
  docId: string
  commands: CommandBus
  onClose: () => void
}): React.JSX.Element {
  const count = useViews((s) => s.views[docId]?.sizes.length ?? 0)
  const pages = targetPages(docId)
  const [where, setWhere] = useState<'start' | 'end' | 'before' | 'after'>('before')
  const [page, setPage] = useState(String(Math.min(count, (pages[0] ?? 0) + 1)))
  const n = Number(page)
  const valid = where === 'start' || where === 'end' || (Number.isInteger(n) && n >= 1 && n <= count)
  const to = where === 'start' ? 0 : where === 'end' ? count : where === 'before' ? n - 1 : n

  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open) onClose()
      }}
    >
      <DialogContent data-testid="move-pages-dialog">
        <DialogHeader>
          <DialogTitle>Move Pages</DialogTitle>
          <DialogDescription>Move {pagesText(pages)} to a new position.</DialogDescription>
        </DialogHeader>
        <form
          className="flex flex-col gap-3"
          onSubmit={(e) => {
            e.preventDefault()
            if (!valid) return
            onClose()
            void movePages(commands, docId, to)
          }}
        >
          {(['start', 'end'] as const).map((w) => (
            <label key={w} className="flex items-center gap-2 text-sm">
              <input
                type="radio"
                name="move-where"
                checked={where === w}
                onChange={() => {
                  setWhere(w)
                }}
              />
              {w === 'start' ? 'To the start' : 'To the end'}
            </label>
          ))}
          <div className="flex items-center gap-2 text-sm">
            {(['before', 'after'] as const).map((w) => (
              <label key={w} className="flex items-center gap-2">
                <input
                  type="radio"
                  name="move-where"
                  checked={where === w}
                  onChange={() => {
                    setWhere(w)
                  }}
                />
                {w === 'before' ? 'Before page' : 'After page'}
              </label>
            ))}
            <Input
              aria-label="Page number"
              data-testid="move-page-number"
              className="w-20"
              inputMode="numeric"
              value={page}
              onFocus={() => {
                if (where !== 'before' && where !== 'after') setWhere('before')
              }}
              onChange={(e) => {
                setPage(e.target.value)
              }}
            />
            <span className="text-muted-foreground">of {count}</span>
          </div>
          <DialogFooter>
            <Button type="button" variant="outline" onClick={onClose}>
              Cancel
            </Button>
            <Button type="submit" disabled={!valid}>
              Move
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  )
}
