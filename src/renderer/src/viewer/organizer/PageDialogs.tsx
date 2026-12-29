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
import type { CommandBus } from '../../state/commands'
import { useViews } from '../view-store'
import { insertBlankPages, insertSourcePages, movePages, targetPages } from './actions'
import { organizer, useOrganizer, type PendingSource } from '../core/organizer-store'
import type { EngineHost } from '../../engine-host/engine-host'
import type { SplitPlan } from '@shared/engine-types'
import { formatRanges, parseRangeGroups, parseRanges, type RangeResult } from '@shared/pages/page-ranges'
import type { DocumentController } from '../../state/documents'
import { extractPages, nUp, splitDocument } from './assemble-actions'
import { cropToContent, cropToMargins, marginBoxes, removeCrop, type Margins } from './crop-actions'
import { cropMode } from './crop-tool'
import type { DrawnCrop } from '../core/organizer-store'
import { labelsFor, type LabelRange, type LabelStyle } from '@shared/pages/page-labels'
import { useLabels } from '../labels-store'
import { X } from 'lucide-react'
import { toast } from 'sonner'

/** The open page dialog, if any (Document menu or organizer toolbar). */
export function PageDialogs({
  commands,
  host,
  docs
}: {
  commands: CommandBus
  host: EngineHost
  docs: DocumentController
}): React.JSX.Element | null {
  const dialog = useOrganizer((s) => s.dialog)
  if (!dialog) return null
  const close = (): void => {
    organizer.closeDialog()
  }
  if (dialog.kind === 'crop')
    return (
      <CropDialog
        docId={dialog.docId}
        drawn={dialog.drawn}
        commands={commands}
        host={host}
        docs={docs}
        onClose={close}
      />
    )
  if (dialog.kind === 'labels')
    return <LabelsDialog docId={dialog.docId} commands={commands} onClose={close} />
  if (dialog.kind === 'resize')
    return <ResizeDialog docId={dialog.docId} commands={commands} onClose={close} />
  if (dialog.kind === 'nup') return <NUpDialog docId={dialog.docId} host={host} docs={docs} onClose={close} />
  if (dialog.kind === 'extract')
    return <ExtractDialog docId={dialog.docId} host={host} docs={docs} onClose={close} />
  if (dialog.kind === 'split')
    return <SplitDialog docId={dialog.docId} host={host} docs={docs} onClose={close} />
  if (dialog.kind === 'insertFile')
    return (
      <InsertFileDialog
        key={dialog.source.name}
        docId={dialog.docId}
        source={dialog.source}
        commands={commands}
        host={host}
        onClose={close}
      />
    )
  return dialog.kind === 'move' ? (
    <MoveDialog docId={dialog.docId} commands={commands} onClose={close} />
  ) : (
    <InsertBlankDialog docId={dialog.docId} commands={commands} onClose={close} />
  )
}

const pagesText = (pages: readonly number[]): string =>
  pages.length === 1 ? `page ${(pages[0] ?? 0) + 1}` : `${pages.length} pages`

function MoveDialog({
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

function InsertBlankDialog({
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

/** Insert Pages from File: which pages of the chosen PDF, and where (first its password, if locked). */
function InsertFileDialog({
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

/** Extract Pages: which pages go into a new document (the selection, or the current page, to start with). */
function ExtractDialog({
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

type SplitMode = 'ranges' | 'every' | 'bookmarks' | 'size'

/** Split Document: by ranges, every N pages, top-level bookmarks or file size, into a folder. */
function SplitDialog({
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

type CropScope = 'pages' | 'all' | 'even' | 'odd' | 'range'

/**
 * Crop Pages: margins (top, right, bottom, left, as the page is shown) for
 * some pages; or remove white margins; or remove the crop. A box drawn on
 * a page arrives here as that page's margins.
 */
function CropDialog({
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

type PageScope = 'pages' | 'all' | 'range'

/** The pages a dialog applies to: the current/selected ones, all, or typed ranges. */
function usePageScope(docId: string): {
  readonly scope: PageScope
  readonly setScope: (s: PageScope) => void
  readonly ranges: string
  readonly setRanges: (r: string) => void
  readonly pages: RangeResult<number[]>
  readonly picker: React.JSX.Element
} {
  const count = useViews((s) => s.views[docId]?.sizes.length ?? 0)
  const [chosen] = useState(() => [...targetPages(docId)].sort((a, b) => a - b))
  const [scope, setScope] = useState<PageScope>('pages')
  const [ranges, setRanges] = useState('')
  const pages: RangeResult<number[]> =
    scope === 'pages'
      ? { ok: true, value: chosen }
      : scope === 'all'
        ? { ok: true, value: Array.from({ length: count }, (_, i) => i) }
        : parseRanges(ranges, count)
  const picker = (
    <div className="flex items-center gap-2">
      <Label htmlFor="scope" className="w-20">
        Pages
      </Label>
      <select
        id="scope"
        data-testid="page-scope"
        className="h-8 rounded-md border bg-background px-2"
        value={scope}
        onChange={(e) => {
          setScope(e.target.value as PageScope)
        }}
      >
        <option value="pages">
          {chosen.length === 1 ? `Page ${(chosen[0] ?? 0) + 1}` : `The ${chosen.length} selected pages`}
        </option>
        <option value="all">All pages</option>
        <option value="range">Pages…</option>
      </select>
      {scope === 'range' && (
        <Input
          aria-label="Page ranges"
          data-testid="scope-ranges"
          className="h-8 flex-1"
          placeholder="1-3, 5"
          value={ranges}
          onChange={(e) => {
            setRanges(e.target.value)
          }}
        />
      )}
    </div>
  )
  return { scope, setScope, ranges, setRanges, pages, picker }
}

type Fit = 'match' | Orientation

/** Resize Pages: to a standard paper size, content scaled to fit and centred. */
function ResizeDialog({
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

/** N-up: 2 or 4 pages on each sheet, in a new document. */
function NUpDialog({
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
function LabelsDialog({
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
