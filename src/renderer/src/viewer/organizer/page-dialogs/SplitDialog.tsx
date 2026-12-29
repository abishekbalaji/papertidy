import { useEffect, useState } from 'react'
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
import { useViews } from '../../view-store'
import type { EngineHost } from '../../../engine-host/engine-host'
import type { SplitPlan } from '@shared/engine-types'
import { parseRangeGroups } from '@shared/pages/page-ranges'
import type { DocumentController } from '../../../state/documents'
import { splitDocument } from '../assemble-actions'

type SplitMode = 'ranges' | 'every' | 'bookmarks' | 'size'

/** Split Document: by ranges, every N pages, top-level bookmarks or file size, into a folder. */
export function SplitDialog({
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
  const [mode, setMode] = useState<SplitMode>('every')
  const [ranges, setRanges] = useState('')
  const [every, setEvery] = useState('1')
  const [megabytes, setMegabytes] = useState('10')
  const [bookmarks, setBookmarks] = useState<number | null>(null)
  useEffect(() => {
    let live = true
    void host.outline(docId).then((r) => {
      if (live) setBookmarks(r.ok ? r.value.length : 0)
    })
    return () => {
      live = false
    }
  }, [host, docId])

  const groups = mode === 'ranges' ? parseRangeGroups(ranges, count) : null
  const n = Number(every)
  const mb = Number(megabytes)
  let error: string | null = null
  let plan: SplitPlan | null = null
  let files: string | null = null
  if (mode === 'ranges') {
    if (!ranges.trim()) error = 'Type the ranges, one file each: for example 1-3, 4-10, 11-.'
    else if (groups && !groups.ok) error = groups.message
    else if (groups?.ok) {
      plan = { mode: 'ranges', groups: groups.value }
      files = `${groups.value.length} ${groups.value.length === 1 ? 'file' : 'files'}`
    }
  } else if (mode === 'every') {
    if (!Number.isInteger(n) || n < 1) error = 'Type a whole number of pages.'
    else {
      plan = { mode: 'every', pages: n }
      const k = Math.ceil(count / n)
      files = `${k} ${k === 1 ? 'file' : 'files'}`
    }
  } else if (mode === 'bookmarks') {
    if (bookmarks === 0) error = 'This document has no bookmarks.'
    else plan = { mode: 'bookmarks' }
  } else if (!Number.isFinite(mb) || mb <= 0 || mb > 100_000) error = 'Type a size in MB.'
  else plan = { mode: 'size', maxBytes: Math.floor(mb * 1024 * 1024) }

  const option = (m: SplitMode, label: string, extra?: React.ReactNode): React.JSX.Element => (
    <div className="flex items-center gap-2">
      <label className="flex items-center gap-2">
        <input
          type="radio"
          name="split-mode"
          data-testid={`split-mode-${m}`}
          checked={mode === m}
          onChange={() => {
            setMode(m)
          }}
        />
        {label}
      </label>
      {extra}
    </div>
  )

  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open) onClose()
      }}
    >
      <DialogContent data-testid="split-dialog">
        <DialogHeader>
          <DialogTitle>Split Document</DialogTitle>
          <DialogDescription>
            New files go into a folder you choose. This document doesn’t change.
          </DialogDescription>
        </DialogHeader>
        <form
          className="flex flex-col gap-3 text-sm"
          onSubmit={(e) => {
            e.preventDefault()
            if (!plan) return
            onClose()
            void splitDocument(host, docs, docId, plan)
          }}
        >
          {option(
            'every',
            'Every',
            <>
              <Input
                aria-label="Pages per file"
                data-testid="split-every-pages"
                className="w-16"
                inputMode="numeric"
                value={every}
                onFocus={() => {
                  setMode('every')
                }}
                onChange={(e) => {
                  setEvery(e.target.value)
                }}
              />
              pages
            </>
          )}
          {option(
            'ranges',
            'By ranges',
            <Input
              aria-label="Ranges"
              data-testid="split-ranges"
              className="flex-1"
              placeholder="1-3, 4-10, 11-"
              value={ranges}
              onFocus={() => {
                setMode('ranges')
              }}
              onChange={(e) => {
                setRanges(e.target.value)
              }}
            />
          )}
          {option(
            'bookmarks',
            bookmarks ? `At each top-level bookmark (${bookmarks})` : 'At each top-level bookmark'
          )}
          {option(
            'size',
            'At most',
            <>
              <Input
                aria-label="Size in MB"
                data-testid="split-size"
                className="w-20"
                inputMode="decimal"
                value={megabytes}
                onFocus={() => {
                  setMode('size')
                }}
                onChange={(e) => {
                  setMegabytes(e.target.value)
                }}
              />
              MB per file
            </>
          )}
          <p className={error ? 'text-destructive' : 'text-muted-foreground'} data-testid="split-summary">
            {error ?? (files ? `Makes ${files}.` : ' ')}
          </p>
          <DialogFooter>
            <Button type="button" variant="outline" onClick={onClose}>
              Cancel
            </Button>
            <Button type="submit" disabled={!plan}>
              Split…
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  )
}
