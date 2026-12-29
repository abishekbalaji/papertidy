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
import type { CommandBus } from '../../../state/commands'
import { useViews } from '../../view-store'
import { insertSourcePages, targetPages } from '../actions'
import { type PendingSource } from '../../core/organizer-store'
import type { EngineHost } from '../../../engine-host/engine-host'
import { parseRanges } from '@shared/pages/page-ranges'

/** Insert Pages from File: which pages of the chosen PDF, and where (first its password, if locked). */
export function InsertFileDialog({
  docId,
  source,
  commands,
  host,
  onClose
}: {
  docId: string
  source: PendingSource
  commands: CommandBus
  host: EngineHost
  onClose: () => void
}): React.JSX.Element {
  const count = useViews((s) => s.views[docId]?.sizes.length ?? 0)
  const ref = targetPages(docId).at(-1) ?? 0
  const [pageCount, setPageCount] = useState(source.pageCount)
  const [password, setPassword] = useState('')
  const [passwordError, setPasswordError] = useState<string | null>(null)
  const [ranges, setRanges] = useState('')
  const [where, setWhere] = useState<'drop' | 'after' | 'before' | 'start' | 'end'>(
    source.at === null ? 'after' : 'drop'
  )
  const parsed = pageCount === null ? null : parseRanges(ranges, pageCount)
  const at =
    where === 'drop'
      ? (source.at ?? count)
      : where === 'start'
        ? 0
        : where === 'end'
          ? count
          : where === 'before'
            ? ref
            : ref + 1

  const unlock = async (): Promise<void> => {
    const r = await host.probe(docId, source.bytes, password)
    if (r.ok) {
      setPageCount(r.value.pageCount)
      setPasswordError(null)
    } else setPasswordError(r.error.message)
  }

  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open) onClose()
      }}
    >
      <DialogContent data-testid="insert-file-dialog">
        <DialogHeader>
          <DialogTitle>Insert Pages</DialogTitle>
          <DialogDescription>
            From “{source.name}”
            {pageCount !== null ? ` (${pageCount} ${pageCount === 1 ? 'page' : 'pages'})` : ''}.
          </DialogDescription>
        </DialogHeader>
        {pageCount === null ? (
          <form
            className="flex flex-col gap-3 text-sm"
            onSubmit={(e) => {
              e.preventDefault()
              void unlock()
            }}
          >
            <Label htmlFor="source-password">This file is password protected.</Label>
            <Input
              id="source-password"
              data-testid="source-password"
              type="password"
              autoFocus
              value={password}
              onChange={(e) => {
                setPassword(e.target.value)
              }}
            />
            {passwordError && <p className="text-destructive">{passwordError}</p>}
            <DialogFooter>
              <Button type="button" variant="outline" onClick={onClose}>
                Cancel
              </Button>
              <Button type="submit" disabled={password === ''}>
                Unlock
              </Button>
            </DialogFooter>
          </form>
        ) : (
          <form
            className="flex flex-col gap-3 text-sm"
            onSubmit={(e) => {
              e.preventDefault()
              if (!parsed?.ok) return
              onClose()
              void insertSourcePages(commands, docId, source, parsed.value, at, password || undefined)
            }}
          >
            <div className="flex flex-col gap-1.5">
              <Label htmlFor="source-pages">Pages</Label>
              <Input
                id="source-pages"
                data-testid="source-pages"
                placeholder="All pages, or for example 1-3, 5, 8-"
                value={ranges}
                onChange={(e) => {
                  setRanges(e.target.value)
                }}
              />
              {parsed && !parsed.ok && <p className="text-destructive">{parsed.message}</p>}
            </div>
            <div className="flex items-center gap-2">
              <Label htmlFor="source-where" className="w-20">
                Where
              </Label>
              <select
                id="source-where"
                data-testid="source-where"
                className="h-8 rounded-md border bg-background px-2"
                value={where}
                onChange={(e) => {
                  setWhere(e.target.value as typeof where)
                }}
              >
                {source.at !== null && <option value="drop">Where it was dropped</option>}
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
              <Button type="submit" disabled={!parsed?.ok}>
                Insert
              </Button>
            </DialogFooter>
          </form>
        )}
      </DialogContent>
    </Dialog>
  )
}
