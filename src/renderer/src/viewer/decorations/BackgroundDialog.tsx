import { useEffect, useMemo, useState } from 'react'
import { ImagePlus } from 'lucide-react'
import { backgroundMatrix, type BackgroundSpec } from '@shared/document/decorations'
import { parseRanges } from '@shared/pages/page-ranges'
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
import { cn } from '@/lib/utils'
import type { EngineHost } from '../../engine-host/engine-host'
import type { CommandBus } from '../../state/commands'
import type { DocumentController } from '../../state/documents'
import { chooseImage } from '../content/actions'
import type { PendingImage } from '../content/content-store'
import { rgbCss } from '../content/text-css'
import { useViews } from '../view-store'
import { viewerDebug } from '../viewer-debug'
import { addBackground, decorationDialog } from './decoration-actions'

const SWATCHES: readonly { readonly name: string; readonly color: readonly [number, number, number] }[] = [
  { name: 'Cream', color: [1, 0.97, 0.88] },
  { name: 'Light grey', color: [0.93, 0.93, 0.93] },
  { name: 'Light blue', color: [0.88, 0.94, 1] },
  { name: 'Light green', color: [0.9, 0.97, 0.9] },
  { name: 'Light yellow', color: [1, 0.98, 0.75] }
]

const hex = (c: readonly number[]): string =>
  `#${c
    .map((v) =>
      Math.round(v * 255)
        .toString(16)
        .padStart(2, '0')
    )
    .join('')}`
const fromHex = (h: string): [number, number, number] => [
  parseInt(h.slice(1, 3), 16) / 255,
  parseInt(h.slice(3, 5), 16) / 255,
  parseInt(h.slice(5, 7), 16) / 255
]

/**
 * Document > Background > Add (M8): a colour or a picture under the page's
 * content, on the chosen pages. Pages that paint their own white background
 * will hide it.
 */
export function BackgroundDialog({
  docId,
  host,
  docs,
  commands
}: {
  docId: string
  host: EngineHost
  docs: DocumentController
  commands: CommandBus
}): React.JSX.Element {
  const pageCount = useViews((s) => s.views[docId]?.sizes.length ?? 1)
  const previewPage = viewerDebug(docId)?.page ?? 0
  const pageSize = useViews((s) => s.views[docId]?.sizes[previewPage]) ?? { width: 612, height: 792 }
  const [kind, setKind] = useState<'color' | 'image'>('color')
  const [color, setColor] = useState<readonly [number, number, number]>(SWATCHES[0]?.color ?? [1, 1, 1])
  const [image, setImage] = useState<PendingImage | null>(null)
  const [mode, setMode] = useState<'stretch' | 'fit'>('fit')
  const [opacity, setOpacity] = useState(100)
  const [range, setRange] = useState('')
  const [replace, setReplace] = useState(true)
  const pages = parseRanges(range, pageCount)
  const imageUrl = useMemo(
    () => (image ? URL.createObjectURL(new Blob([image.bytes as Uint8Array<ArrayBuffer>])) : null),
    [image]
  )
  useEffect(
    () => () => {
      if (imageUrl) URL.revokeObjectURL(imageUrl)
    },
    [imageUrl]
  )
  const hasContent = kind === 'color' || image !== null

  const save = async (): Promise<void> => {
    if (!pages.ok || !hasContent) return
    const spec: BackgroundSpec = {
      content: kind === 'color' ? { kind: 'color', color } : { kind: 'image', mode },
      opacity: opacity / 100,
      pages: range.trim() === '' ? null : pages.value,
      replace
    }
    decorationDialog.close()
    await addBackground(host, docs, commands, docId, spec, kind === 'image' ? image?.bytes : undefined)
  }

  const m = backgroundMatrix(
    pageSize,
    kind === 'image' ? mode : 'stretch',
    image ? image.width / image.height : 1
  )
  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open) decorationDialog.close()
      }}
    >
      <DialogContent data-testid="background-dialog" className="sm:max-w-2xl">
        <DialogHeader>
          <DialogTitle>Add a background</DialogTitle>
          <DialogDescription>
            Under the page’s content. Pages that paint their own white background will cover it.
          </DialogDescription>
        </DialogHeader>
        <div className="grid grid-cols-[1fr_170px] gap-6 text-sm">
          <div className="flex flex-col gap-3">
            <div className="flex gap-4" role="radiogroup" aria-label="Background">
              {(['color', 'image'] as const).map((k) => (
                <label key={k} className="flex items-center gap-1.5">
                  <input
                    type="radio"
                    name="bg-kind"
                    data-testid={`bg-kind-${k}`}
                    checked={kind === k}
                    onChange={() => {
                      setKind(k)
                    }}
                  />
                  {k === 'color' ? 'Colour' : 'Picture'}
                </label>
              ))}
            </div>
            {kind === 'color' ? (
              <div className="flex items-center gap-2">
                {SWATCHES.map((s) => (
                  <button
                    key={s.name}
                    type="button"
                    aria-label={s.name}
                    title={s.name}
                    data-testid={`bg-swatch-${s.name.toLowerCase().replace(' ', '-')}`}
                    className={cn(
                      'size-7 rounded border border-black/20',
                      hex(s.color) === hex(color) && 'ring-2 ring-ring ring-offset-1'
                    )}
                    style={{ background: rgbCss(s.color) }}
                    onClick={() => {
                      setColor(s.color)
                    }}
                  />
                ))}
                <input
                  type="color"
                  aria-label="Other colour"
                  data-testid="bg-color"
                  className="h-7 w-10 cursor-pointer"
                  value={hex(color)}
                  onChange={(e) => {
                    setColor(fromHex(e.target.value))
                  }}
                />
              </div>
            ) : (
              <div className="flex flex-wrap items-center gap-3">
                <Button
                  variant="outline"
                  size="sm"
                  data-testid="bg-pick-image"
                  onClick={() =>
                    void chooseImage().then((img) => {
                      if (img) setImage(img)
                    })
                  }
                >
                  <ImagePlus /> {image ? 'Choose another…' : 'Choose a picture…'}
                </Button>
                {(['fit', 'stretch'] as const).map((md) => (
                  <label key={md} className="flex items-center gap-1.5">
                    <input
                      type="radio"
                      name="bg-mode"
                      checked={mode === md}
                      onChange={() => {
                        setMode(md)
                      }}
                    />
                    {md === 'fit' ? 'Fit, keep proportions' : 'Fill the page'}
                  </label>
                ))}
              </div>
            )}
            <div className="flex items-center gap-2">
              <Label htmlFor="bg-opacity">Opacity</Label>
              <input
                id="bg-opacity"
                type="range"
                min={5}
                max={100}
                value={opacity}
                onChange={(e) => {
                  setOpacity(Number(e.target.value))
                }}
              />
              <span className="w-10 text-xs tabular-nums">{opacity}%</span>
            </div>
            <div className="flex items-center gap-2">
              <Label htmlFor="bg-pages">Pages</Label>
              <Input
                id="bg-pages"
                data-testid="bg-pages"
                placeholder="All"
                className="h-8 w-40"
                value={range}
                onChange={(e) => {
                  setRange(e.target.value)
                }}
              />
              {!pages.ok && <span className="text-xs text-destructive">{pages.message}</span>}
            </div>
            <label className="flex items-center gap-2">
              <input
                type="checkbox"
                checked={replace}
                onChange={(e) => {
                  setReplace(e.target.checked)
                }}
              />
              Replace PaperTidy’s earlier backgrounds
            </label>
          </div>
          <svg
            data-testid="bg-preview"
            viewBox={`0 0 ${pageSize.width} ${pageSize.height}`}
            className="w-full rounded border bg-white shadow-sm"
            aria-label="Preview"
          >
            <g opacity={opacity / 100}>
              {kind === 'color' ? (
                <rect width={pageSize.width} height={pageSize.height} fill={rgbCss(color)} />
              ) : imageUrl ? (
                <image
                  href={imageUrl}
                  x={m[4]}
                  y={m[5] + m[3]}
                  width={m[0]}
                  height={-m[3]}
                  preserveAspectRatio="none"
                />
              ) : null}
            </g>
          </svg>
        </div>
        <DialogFooter>
          <Button
            variant="outline"
            onClick={() => {
              decorationDialog.close()
            }}
          >
            Cancel
          </Button>
          <Button data-testid="bg-save" disabled={!pages.ok || !hasContent} onClick={() => void save()}>
            Add background
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
