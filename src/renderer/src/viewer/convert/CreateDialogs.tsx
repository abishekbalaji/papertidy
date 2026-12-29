import { useState } from 'react'
import { ArrowDown, ArrowUp, ImageOff, X } from 'lucide-react'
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
import { MAX_BLANK_PAGES, PAPER_LABELS, type ImagePageOptions, type PaperName } from '@shared/convert/convert'
import type { DocumentController } from '../../state/documents'
import type { EngineHost } from '../../engine-host/engine-host'
import {
  chooseImages,
  createDialogs,
  imageItem,
  imagesToPdf,
  newDocument,
  useCreateDialogs,
  type ImageItem
} from './create'

const PAPERS = Object.keys(PAPER_LABELS) as PaperName[]

/** File > New Document…: blank pages. */
function NewDocumentDialog({
  host,
  docs
}: {
  host: EngineHost
  docs: DocumentController
}): React.JSX.Element {
  const [size, setSize] = useState<PaperName>('a4')
  const [landscape, setLandscape] = useState(false)
  const [count, setCount] = useState('1')
  const n = Number(count)
  const ok = Number.isInteger(n) && n >= 1 && n <= MAX_BLANK_PAGES
  return (
    <Dialog
      open
      onOpenChange={(o) => {
        if (!o) createDialogs.closeNewDocument()
      }}
    >
      <DialogContent data-testid="new-document-dialog" className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>New Document</DialogTitle>
          <DialogDescription>Blank pages in a new, unsaved document.</DialogDescription>
        </DialogHeader>
        <form
          className="flex flex-col gap-3"
          onSubmit={(e) => {
            e.preventDefault()
            createDialogs.closeNewDocument()
            void newDocument(host, docs, size, landscape, n)
          }}
        >
          <label className="flex items-center gap-2 text-sm">
            <span className="w-24">Page size</span>
            <select
              data-testid="new-document-size"
              className="h-8 rounded-md border bg-background px-2 text-sm"
              value={size}
              onChange={(e) => {
                setSize(e.target.value as PaperName)
              }}
            >
              {PAPERS.map((p) => (
                <option key={p} value={p}>
                  {PAPER_LABELS[p]}
                </option>
              ))}
            </select>
          </label>
          <fieldset className="flex items-center gap-4 text-sm">
            <span className="w-24">Orientation</span>
            {(['portrait', 'landscape'] as const).map((o) => (
              <label key={o} className="flex items-center gap-1.5">
                <input
                  type="radio"
                  name="new-document-orientation"
                  data-testid={`new-document-${o}`}
                  checked={landscape === (o === 'landscape')}
                  onChange={() => {
                    setLandscape(o === 'landscape')
                  }}
                />
                {o === 'portrait' ? 'Portrait' : 'Landscape'}
              </label>
            ))}
          </fieldset>
          <label className="flex items-center gap-2 text-sm">
            <span className="w-24">Pages</span>
            <Input
              data-testid="new-document-count"
              type="number"
              min={1}
              max={MAX_BLANK_PAGES}
              className="h-8 w-24"
              value={count}
              onChange={(e) => {
                setCount(e.target.value)
              }}
            />
          </label>
          {!ok && <p className="text-sm text-destructive">Choose 1 to {MAX_BLANK_PAGES} pages.</p>}
          <DialogFooter>
            <Button
              type="button"
              variant="outline"
              onClick={() => {
                createDialogs.closeNewDocument()
              }}
            >
              Cancel
            </Button>
            <Button type="submit" data-testid="new-document-create" disabled={!ok}>
              Create
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  )
}

const MARGINS: readonly (readonly [number, string])[] = [
  [0, 'None'],
  [18, 'Small (¼ in)'],
  [36, 'Normal (½ in)'],
  [72, 'Wide (1 in)']
]

function Thumb({ item }: { item: ImageItem }): React.JSX.Element {
  // TIFF and JPEG 2000 don't show in Chromium: a placeholder stands in.
  const [broken, setBroken] = useState(false)
  return broken ? (
    <div className="grid size-12 shrink-0 place-items-center rounded border bg-muted">
      <ImageOff className="size-5 text-muted-foreground" />
    </div>
  ) : (
    <img
      src={item.url}
      alt=""
      className="size-12 shrink-0 rounded border object-contain"
      onError={() => {
        setBroken(true)
      }}
    />
  )
}

/** File > Create PDF from Images…: one page per image, in this order. */
function ImagesDialog({
  items,
  host,
  docs
}: {
  items: readonly ImageItem[]
  host: EngineHost
  docs: DocumentController
}): React.JSX.Element {
  const [size, setSize] = useState<ImagePageOptions['size']>('fit')
  const [margin, setMargin] = useState(0)
  const [autoOrient, setAutoOrient] = useState(true)
  const [busy, setBusy] = useState(false)
  const move = (i: number, by: number): void => {
    const next = [...items]
    const [it] = next.splice(i, 1)
    if (it) next.splice(i + by, 0, it)
    createDialogs.setImages(next)
  }
  return (
    <Dialog
      open
      onOpenChange={(o) => {
        if (!o && !busy) createDialogs.setImages(null)
      }}
    >
      <DialogContent data-testid="images-dialog" className="max-h-[90vh] overflow-y-auto sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>Create PDF from Images</DialogTitle>
          <DialogDescription>
            One page per image, in this order. Drop more images here to add them.
          </DialogDescription>
        </DialogHeader>
        <ol
          className="flex max-h-72 flex-col gap-1 overflow-y-auto rounded-md border p-1"
          data-testid="images-list"
          onDragOver={(e) => {
            e.preventDefault()
          }}
          onDrop={(e) => {
            e.preventDefault()
            const files = Array.from(e.dataTransfer.files)
            void Promise.all(files.map(async (f) => imageItem(f.name, await f.arrayBuffer()))).then(
              (more) => {
                createDialogs.setImages([...items, ...more])
              }
            )
          }}
        >
          {items.map((it, i) => (
            <li
              key={it.key}
              className="flex items-center gap-2 rounded p-1 hover:bg-muted"
              data-testid="images-item"
            >
              <Thumb item={it} />
              <span className="flex-1 truncate text-sm">{it.name}</span>
              <Button
                variant="ghost"
                size="icon"
                aria-label="Move up"
                data-testid={`images-up-${i}`}
                disabled={i === 0}
                onClick={() => {
                  move(i, -1)
                }}
              >
                <ArrowUp className="size-4" />
              </Button>
              <Button
                variant="ghost"
                size="icon"
                aria-label="Move down"
                disabled={i === items.length - 1}
                onClick={() => {
                  move(i, 1)
                }}
              >
                <ArrowDown className="size-4" />
              </Button>
              <Button
                variant="ghost"
                size="icon"
                aria-label="Remove"
                data-testid={`images-remove-${i}`}
                onClick={() => {
                  createDialogs.setImages(items.filter((x) => x !== it))
                }}
              >
                <X className="size-4" />
              </Button>
            </li>
          ))}
        </ol>
        <div>
          <Button
            variant="outline"
            size="sm"
            data-testid="images-add"
            onClick={() => {
              void chooseImages(true)
            }}
          >
            Add Images…
          </Button>
        </div>
        <div className="grid grid-cols-[7rem_1fr] items-center gap-2 text-sm">
          <span>Page size</span>
          <select
            data-testid="images-size"
            className="h-8 rounded-md border bg-background px-2 text-sm"
            value={typeof size === 'string' ? size : 'fit'}
            onChange={(e) => {
              setSize(e.target.value as ImagePageOptions['size'])
            }}
          >
            <option value="fit">Each image’s own size</option>
            {PAPERS.map((p) => (
              <option key={p} value={p}>
                {PAPER_LABELS[p]}
              </option>
            ))}
          </select>
          <span>Margins</span>
          <select
            data-testid="images-margin"
            className="h-8 rounded-md border bg-background px-2 text-sm"
            value={margin}
            onChange={(e) => {
              setMargin(Number(e.target.value))
            }}
          >
            {MARGINS.map(([v, label]) => (
              <option key={v} value={v}>
                {label}
              </option>
            ))}
          </select>
        </div>
        {size !== 'fit' && (
          <label className="flex items-center gap-2 text-sm">
            <input
              type="checkbox"
              data-testid="images-auto-orient"
              checked={autoOrient}
              onChange={(e) => {
                setAutoOrient(e.target.checked)
              }}
            />
            Landscape pages for landscape images
          </label>
        )}
        <DialogFooter>
          <Button
            variant="outline"
            disabled={busy}
            onClick={() => {
              createDialogs.setImages(null)
            }}
          >
            Cancel
          </Button>
          <Button
            data-testid="images-create"
            disabled={busy || items.length === 0}
            onClick={() => {
              setBusy(true)
              void imagesToPdf(host, docs, items, { size, margin, autoOrient }).then((ok) => {
                setBusy(false)
                if (ok) createDialogs.setImages(null)
              })
            }}
          >
            Create PDF
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}

export function CreateDialogs({
  host,
  docs
}: {
  host: EngineHost
  docs: DocumentController
}): React.JSX.Element {
  const { newDocument: showNew, images } = useCreateDialogs()
  return (
    <>
      {showNew && <NewDocumentDialog host={host} docs={docs} />}
      {images && <ImagesDialog items={images} host={host} docs={docs} />}
    </>
  )
}
