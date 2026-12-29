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
import { parseRanges } from '@shared/pages/page-ranges'
import type { DocumentController } from '../../state/documents'
import type { EngineHost } from '../../engine-host/engine-host'
import { views } from '../view-store'
import { exportImagesDialog, exportPageImages, useExportImages, type ImageFormat } from './export-images'

const FORMATS: readonly (readonly [ImageFormat, string])[] = [
  ['png', 'PNG (sharp, larger)'],
  ['jpeg', 'JPEG (photos, smaller)'],
  ['webp', 'WebP (smallest)']
]
const DPIS = [72, 96, 150, 300, 600] as const

/** File > Export > Pages as Images…. */
function ExportImagesDialog({
  docId,
  host,
  docs
}: {
  docId: string
  host: EngineHost
  docs: DocumentController
}): React.JSX.Element {
  const count = views.get(docId)?.sizes.length ?? 0
  const [format, setFormat] = useState<ImageFormat>('png')
  const [dpi, setDpi] = useState(150)
  const [quality, setQuality] = useState(85)
  const [all, setAll] = useState(true)
  const [range, setRange] = useState('')
  const parsed = all ? null : parseRanges(range, count)
  const problem = parsed && !parsed.ok ? parsed.message : null
  const pages = all
    ? Array.from({ length: count }, (_, i) => i)
    : parsed?.ok
      ? [...new Set(parsed.value)]
      : []
  return (
    <Dialog
      open
      onOpenChange={(o) => {
        if (!o) exportImagesDialog.close()
      }}
    >
      <DialogContent data-testid="export-images-dialog" className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>Export Pages as Images</DialogTitle>
          <DialogDescription>One image file per page, into a folder you choose.</DialogDescription>
        </DialogHeader>
        <fieldset className="flex flex-col gap-1">
          <legend className="mb-1 text-sm font-medium">Format</legend>
          {FORMATS.map(([f, label]) => (
            <label key={f} className="flex items-center gap-2 text-sm">
              <input
                type="radio"
                name="export-images-format"
                data-testid={`export-images-${f}`}
                checked={format === f}
                onChange={() => {
                  setFormat(f)
                }}
              />
              {label}
            </label>
          ))}
        </fieldset>
        <label className="flex items-center gap-2 text-sm">
          <span className="w-24">Resolution</span>
          <select
            data-testid="export-images-dpi"
            className="h-8 rounded-md border bg-background px-2 text-sm"
            value={dpi}
            onChange={(e) => {
              setDpi(Number(e.target.value))
            }}
          >
            {DPIS.map((d) => (
              <option key={d} value={d}>
                {d} dpi
              </option>
            ))}
          </select>
        </label>
        {format !== 'png' && (
          <label className="flex items-center gap-2 text-sm">
            <span className="w-24">Quality</span>
            <input
              type="range"
              min={10}
              max={100}
              data-testid="export-images-quality"
              value={quality}
              onChange={(e) => {
                setQuality(Number(e.target.value))
              }}
            />
            <span className="w-8 tabular-nums">{quality}</span>
          </label>
        )}
        <fieldset className="flex flex-col gap-1">
          <legend className="mb-1 text-sm font-medium">Pages</legend>
          <label className="flex items-center gap-2 text-sm">
            <input
              type="radio"
              name="export-images-pages"
              data-testid="export-images-all"
              checked={all}
              onChange={() => {
                setAll(true)
              }}
            />
            All ({count})
          </label>
          <label className="flex items-center gap-2 text-sm">
            <input
              type="radio"
              name="export-images-pages"
              data-testid="export-images-some"
              checked={!all}
              onChange={() => {
                setAll(false)
              }}
            />
            Pages:
            <Input
              data-testid="export-images-range"
              className="h-7 w-40"
              placeholder="e.g. 1-3, 5"
              value={range}
              onFocus={() => {
                setAll(false)
              }}
              onChange={(e) => {
                setRange(e.target.value)
              }}
            />
          </label>
        </fieldset>
        {problem && (
          <p className="text-sm text-destructive" data-testid="export-images-problem">
            {problem}
          </p>
        )}
        <DialogFooter>
          <Button
            variant="outline"
            onClick={() => {
              exportImagesDialog.close()
            }}
          >
            Cancel
          </Button>
          <Button
            data-testid="export-images-go"
            disabled={problem !== null || pages.length === 0}
            onClick={() => {
              exportImagesDialog.close()
              void exportPageImages(host, docs, docId, { format, dpi, quality, pages })
            }}
          >
            Export…
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}

export function ExportImagesDialogs({
  host,
  docs
}: {
  host: EngineHost
  docs: DocumentController
}): React.JSX.Element | null {
  const docId = useExportImages((s) => s.docId)
  return docId ? <ExportImagesDialog key={docId} docId={docId} host={host} docs={docs} /> : null
}
