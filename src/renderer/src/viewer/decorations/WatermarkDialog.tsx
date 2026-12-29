import { useEffect, useMemo, useState } from 'react'
import { ImagePlus } from 'lucide-react'
import { anchorCentre, ANCHORS, type Anchor, type WatermarkSpec } from '@shared/document/decorations'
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
import { styleFont, type PendingImage, type TextStyle } from '../content/content-store'
import { BUILT_IN_FAMILIES, loadSystemFonts, useFontFamilies } from '../content/font-source'
import { rgbCss, textCss } from '../content/text-css'
import { useViews } from '../view-store'
import { viewerDebug } from '../viewer-debug'
import { addWatermark, decorationDialog } from './decoration-actions'

const COLOURS: readonly { readonly name: string; readonly color: readonly [number, number, number] }[] = [
  { name: 'Red', color: [0.85, 0.1, 0.1] },
  { name: 'Grey', color: [0.5, 0.5, 0.5] },
  { name: 'Blue', color: [0.1, 0.2, 0.6] },
  { name: 'Black', color: [0, 0, 0] }
]

const ANCHOR_LABELS: Readonly<Record<Anchor, string>> = {
  'top-left': 'Top left',
  top: 'Top',
  'top-right': 'Top right',
  left: 'Left',
  center: 'Centre',
  right: 'Right',
  'bottom-left': 'Bottom left',
  bottom: 'Bottom',
  'bottom-right': 'Bottom right'
}

/** The widest line of preview text in the browser's version of the font, in points at `size`. */
function previewWidth(lines: readonly string[], css: ReturnType<typeof textCss>, size: number): number {
  const ctx = document.createElement('canvas').getContext('2d')
  if (!ctx) return Math.max(...lines.map((l) => l.length * size * 0.6))
  ctx.font = `${css.fontStyle} ${String(css.fontWeight)} ${String(size)}px ${css.fontFamily}`
  return Math.max(1, ...lines.map((l) => ctx.measureText(l).width))
}

/**
 * Document > Watermark > Add (M8): text or a picture, its look, where it
 * goes, how see-through, at what angle, on which pages, under or over the
 * content. The preview uses the same placement as the engine.
 */
export function WatermarkDialog({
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
  const system = useFontFamilies((s) => s.system)
  const pageCount = useViews((s) => s.views[docId]?.sizes.length ?? 1)
  const previewPage = viewerDebug(docId)?.page ?? 0
  const pageSize = useViews((s) => s.views[docId]?.sizes[previewPage]) ?? { width: 612, height: 792 }
  const [kind, setKind] = useState<'text' | 'image'>('text')
  const [text, setText] = useState('DRAFT')
  const [style, setStyle] = useState<TextStyle>({
    family: 'Helvetica',
    bold: true,
    italic: false,
    size: 72,
    color: [0.85, 0.1, 0.1],
    align: 'center'
  })
  const [image, setImage] = useState<PendingImage | null>(null)
  const [scale, setScale] = useState(50)
  const [opacity, setOpacity] = useState(30)
  const [rotation, setRotation] = useState(45)
  const [anchor, setAnchor] = useState<Anchor>('center')
  const [dx, setDx] = useState('0')
  const [dy, setDy] = useState('0')
  const [behind, setBehind] = useState(true)
  const [range, setRange] = useState('')
  const [replace, setReplace] = useState(true)
  const [busy, setBusy] = useState(false)
  useEffect(() => {
    void loadSystemFonts()
  }, [])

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

  // The preview: the watermark's box on the page, as the engine will place it.
  const font = textCss(style, styleFont(style))
  let w = 100
  let h = 100
  if (kind === 'text') {
    const lines = text.split('\n')
    w = previewWidth(lines, font, style.size)
    h = lines.length * 1.2 * style.size
  } else if (image) h = (100 * image.height) / image.width
  const s = kind === 'image' ? ((scale / 100) * pageSize.width) / w : 1
  const offset: [number, number] = [Number(dx) || 0, Number(dy) || 0]
  const [cx, cy] = anchorCentre(pageSize, w, h, s, rotation, anchor, offset)
  const hasContent = kind === 'text' ? text.trim() !== '' : image !== null
  const ready = pages.ok && hasContent

  const save = async (): Promise<void> => {
    if (!pages.ok || !hasContent) return
    setBusy(true)
    const spec: WatermarkSpec = {
      content:
        kind === 'text'
          ? { kind: 'text', text: text.trim(), font: styleFont(style), size: style.size, color: style.color }
          : { kind: 'image', scale: scale / 100 },
      opacity: opacity / 100,
      rotation,
      anchor,
      offset,
      behind,
      pages: range.trim() === '' ? null : pages.value,
      replace
    }
    decorationDialog.close()
    await addWatermark(host, docs, commands, docId, spec, kind === 'image' ? image?.bytes : undefined)
    setBusy(false)
  }

  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open) decorationDialog.close()
      }}
    >
      <DialogContent data-testid="watermark-dialog" className="sm:max-w-3xl">
        <DialogHeader>
          <DialogTitle>Add a watermark</DialogTitle>
          <DialogDescription>
            PaperTidy marks it as a watermark, so it can be taken out again (Document &gt; Watermark &gt;
            Remove).
          </DialogDescription>
        </DialogHeader>
        <div className="grid grid-cols-[1fr_220px] gap-6 text-sm">
          <div className="flex flex-col gap-3">
            <div className="flex gap-4" role="radiogroup" aria-label="Watermark">
              {(['text', 'image'] as const).map((k) => (
                <label key={k} className="flex items-center gap-1.5">
                  <input
                    type="radio"
                    name="wm-kind"
                    data-testid={`wm-kind-${k}`}
                    checked={kind === k}
                    onChange={() => {
                      setKind(k)
                    }}
                  />
                  {k === 'text' ? 'Text' : 'Picture'}
                </label>
              ))}
            </div>
            {kind === 'text' ? (
              <>
                <textarea
                  aria-label="Watermark text"
                  data-testid="wm-text"
                  rows={2}
                  className="rounded-md border bg-background px-2 py-1"
                  value={text}
                  onChange={(e) => {
                    setText(e.target.value)
                  }}
                />
                <div className="flex flex-wrap items-center gap-2">
                  <select
                    aria-label="Font"
                    data-testid="wm-font"
                    className="h-8 rounded border bg-background px-1 text-xs"
                    value={style.family}
                    onChange={(e) => {
                      setStyle({ ...style, family: e.target.value })
                    }}
                  >
                    {[...BUILT_IN_FAMILIES, ...(system ?? [])].map((f) => (
                      <option key={`${f.source}:${f.name}`} value={f.name}>
                        {f.name}
                      </option>
                    ))}
                  </select>
                  <label className="flex items-center gap-1 text-xs">
                    <input
                      type="checkbox"
                      checked={style.bold}
                      onChange={(e) => {
                        setStyle({ ...style, bold: e.target.checked })
                      }}
                    />
                    Bold
                  </label>
                  <Input
                    aria-label="Size"
                    data-testid="wm-size"
                    inputMode="numeric"
                    className="h-8 w-16"
                    value={style.size}
                    onChange={(e) => {
                      const v = Number(e.target.value)
                      if (Number.isFinite(v) && v > 0 && v <= 500) setStyle({ ...style, size: v })
                    }}
                  />
                  <span className="text-xs text-muted-foreground">pt</span>
                  {COLOURS.map((c) => (
                    <button
                      key={c.name}
                      type="button"
                      aria-label={c.name}
                      aria-pressed={style.color === c.color}
                      className={cn(
                        'size-5 rounded-full border border-black/20',
                        style.color === c.color && 'ring-2 ring-ring ring-offset-1'
                      )}
                      style={{ background: rgbCss(c.color) }}
                      onClick={() => {
                        setStyle({ ...style, color: c.color })
                      }}
                    />
                  ))}
                </div>
              </>
            ) : (
              <div className="flex items-center gap-2">
                <Button
                  variant="outline"
                  size="sm"
                  data-testid="wm-pick-image"
                  onClick={() =>
                    void chooseImage().then((img) => {
                      if (img) setImage(img)
                    })
                  }
                >
                  <ImagePlus /> {image ? 'Choose another…' : 'Choose a picture…'}
                </Button>
                <Label className="ml-2">Width</Label>
                <input
                  type="range"
                  aria-label="Width (% of the page)"
                  min={5}
                  max={100}
                  value={scale}
                  onChange={(e) => {
                    setScale(Number(e.target.value))
                  }}
                />
                <span className="text-xs tabular-nums">{scale}%</span>
              </div>
            )}
            <div className="grid grid-cols-[auto_1fr_auto] items-center gap-x-2 gap-y-2">
              <Label htmlFor="wm-opacity">Opacity</Label>
              <input
                id="wm-opacity"
                data-testid="wm-opacity"
                type="range"
                min={5}
                max={100}
                value={opacity}
                onChange={(e) => {
                  setOpacity(Number(e.target.value))
                }}
              />
              <span className="w-10 text-xs tabular-nums">{opacity}%</span>
              <Label htmlFor="wm-rotation">Angle</Label>
              <input
                id="wm-rotation"
                data-testid="wm-rotation"
                type="range"
                min={-90}
                max={90}
                step={5}
                value={rotation}
                onChange={(e) => {
                  setRotation(Number(e.target.value))
                }}
              />
              <span className="w-10 text-xs tabular-nums">{rotation}°</span>
            </div>
            <div className="flex items-start gap-4">
              <div className="grid grid-cols-3 gap-1" role="radiogroup" aria-label="Position">
                {ANCHORS.map((a) => (
                  <button
                    key={a}
                    type="button"
                    role="radio"
                    aria-checked={anchor === a}
                    aria-label={ANCHOR_LABELS[a]}
                    title={ANCHOR_LABELS[a]}
                    data-testid={`wm-anchor-${a}`}
                    className={cn(
                      'size-6 rounded border',
                      anchor === a ? 'border-primary bg-primary/20' : 'bg-background'
                    )}
                    onClick={() => {
                      setAnchor(a)
                    }}
                  />
                ))}
              </div>
              <div className="flex flex-col gap-1">
                <Label className="text-xs">Move (pt): right, down</Label>
                <div className="flex gap-1">
                  <Input
                    aria-label="Move right"
                    className="h-8 w-16"
                    value={dx}
                    onChange={(e) => {
                      setDx(e.target.value)
                    }}
                  />
                  <Input
                    aria-label="Move down"
                    className="h-8 w-16"
                    value={dy}
                    onChange={(e) => {
                      setDy(e.target.value)
                    }}
                  />
                </div>
              </div>
            </div>
            <div className="flex gap-4">
              {([true, false] as const).map((b) => (
                <label key={String(b)} className="flex items-center gap-1.5">
                  <input
                    type="radio"
                    name="wm-layer"
                    data-testid={b ? 'wm-behind' : 'wm-above'}
                    checked={behind === b}
                    onChange={() => {
                      setBehind(b)
                    }}
                  />
                  {b ? 'Behind the page’s content' : 'Over the page’s content'}
                </label>
              ))}
            </div>
            <div className="flex items-center gap-2">
              <Label htmlFor="wm-pages">Pages</Label>
              <Input
                id="wm-pages"
                data-testid="wm-pages"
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
                data-testid="wm-replace"
                checked={replace}
                onChange={(e) => {
                  setReplace(e.target.checked)
                }}
              />
              Replace PaperTidy’s earlier watermarks
            </label>
          </div>
          <div className="flex flex-col items-center gap-1">
            <svg
              data-testid="wm-preview"
              viewBox={`0 0 ${pageSize.width} ${pageSize.height}`}
              className="w-full rounded border bg-white shadow-sm"
              aria-label="Preview"
            >
              <g
                transform={`translate(${cx} ${cy}) rotate(${-rotation}) scale(${s})`}
                opacity={opacity / 100}
              >
                {kind === 'text' ? (
                  <text
                    textAnchor="middle"
                    dominantBaseline="central"
                    fontSize={style.size}
                    fontFamily={font.fontFamily}
                    fontWeight={font.fontWeight}
                    fontStyle={font.fontStyle}
                    fill={rgbCss(style.color)}
                  >
                    {text.split('\n').map((l, i, all) => (
                      <tspan
                        key={i}
                        x={0}
                        dy={i === 0 ? -((all.length - 1) * 1.2 * style.size) / 2 : 1.2 * style.size}
                      >
                        {l}
                      </tspan>
                    ))}
                  </text>
                ) : imageUrl ? (
                  <image
                    href={imageUrl}
                    x={-w / 2}
                    y={-h / 2}
                    width={w}
                    height={h}
                    preserveAspectRatio="none"
                  />
                ) : null}
              </g>
            </svg>
            <span className="text-xs text-muted-foreground">Page {previewPage + 1}</span>
          </div>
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
          <Button data-testid="wm-save" disabled={!ready || busy} onClick={() => void save()}>
            Add watermark
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
