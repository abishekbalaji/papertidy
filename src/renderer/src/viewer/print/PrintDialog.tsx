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
import { parseRanges } from '@shared/pages/page-ranges'
import {
  DEFAULT_PRINT,
  MAX_COPIES,
  PRINT_PAPERS,
  defaultPaper,
  placePage,
  sheetSize,
  type PrintOptions,
  type PrintPaper
} from '@shared/pages/print'
import { useDocuments, type DocumentController } from '../../state/documents'
import type { RenderService } from '../render-service'
import { ThumbCanvas } from '../Thumbnails'
import { pageVersion, useViews, views } from '../view-store'
import { printDialog, runPrint, usePrintDialog } from './run-print'

type Printer = { readonly name: string; readonly displayName: string; readonly isDefault: boolean }
type Which = 'all' | 'current' | 'range'

/** File > Print… (Ctrl+P, M17): PaperTidy's options; then the chosen printer, or the system's dialog. */
export function PrintDialog({
  render,
  docs
}: {
  render: RenderService
  docs: DocumentController
}): React.JSX.Element | null {
  const docId = usePrintDialog((s) => s.docId)
  if (!docId) return null
  return <PrintForm render={render} docs={docs} docId={docId} />
}

function PrintForm({
  render,
  docs,
  docId
}: {
  render: RenderService
  docs: DocumentController
  docId: string
}): React.JSX.Element {
  const view = useViews((s) => s.views[docId])
  const tab = useDocuments((s) => s.tabs.find((t) => t.id === docId))
  const permissions = tab?.status.kind === 'ready' ? tab.status.info.permissions : null
  const count = view?.sizes.length ?? 0
  const [o, setO] = useState<PrintOptions>(() => {
    const last = usePrintDialog.getState().last
    if (last) return last
    const first = views.get(docId)?.sizes[0] ?? null
    return { ...DEFAULT_PRINT, paper: defaultPaper(first, navigator.language) }
  })
  const [printers, setPrinters] = useState<readonly Printer[] | null>(null)
  const [which, setWhich] = useState<Which>('all')
  const [range, setRange] = useState('')
  const [percent, setPercent] = useState(String(o.scale.mode === 'custom' ? o.scale.percent : 100))
  useEffect(() => {
    void window.papertidy.print.printers().then((list) => {
      setPrinters(list)
      // Keep the remembered printer if it's still there, else the default.
      setO((x) =>
        list.some((p) => p.name === x.printer)
          ? x
          : { ...x, printer: (list.find((p) => p.isDefault) ?? list[0])?.name ?? '' }
      )
    })
  }, [])

  const set = (patch: Partial<PrintOptions>): void => {
    setO((x) => ({ ...x, ...patch }))
  }
  const parsed = which === 'range' ? parseRanges(range, count) : null
  const pages: readonly number[] =
    which === 'all'
      ? Array.from({ length: count }, (_, i) => i)
      : which === 'current'
        ? [view?.page ?? 0]
        : parsed?.ok
          ? parsed.value
          : []
  const pct = Number(percent)
  const pctOk = o.scale.mode !== 'custom' || (Number.isInteger(pct) && pct >= 10 && pct <= 400)
  const allowed = permissions?.print !== false
  const lowRes = allowed && permissions?.['print-hq'] === false
  const ready = allowed && pages.length > 0 && pctOk && count > 0

  const go = (system: boolean): void => {
    const final: PrintOptions = {
      ...o,
      ...(o.scale.mode === 'custom' ? { scale: { mode: 'custom', percent: pct } } : {})
    }
    printDialog.remember(final)
    printDialog.close()
    void runPrint(render, docs, docId, final, pages, system)
  }

  const label = 'flex items-center gap-2 text-sm'
  const select = 'h-8 rounded-md border bg-background px-2 text-sm'
  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open) printDialog.close()
      }}
    >
      <DialogContent data-testid="print-dialog" className="max-w-2xl">
        <DialogHeader>
          <DialogTitle>Print</DialogTitle>
          <DialogDescription>{tab?.handle.name ?? ''}</DialogDescription>
        </DialogHeader>
        <div className="grid grid-cols-[1fr_auto] gap-6">
          <div className="flex flex-col gap-3">
            <label className={label}>
              <span className="w-20">Printer</span>
              <select
                data-testid="print-printer"
                className={`${select} min-w-0 flex-1`}
                value={o.printer}
                disabled={!printers || printers.length === 0}
                onChange={(e) => {
                  set({ printer: e.target.value })
                }}
              >
                {printers === null && <option value="">Looking for printers…</option>}
                {printers?.length === 0 && <option value="">No printers found</option>}
                {printers?.map((p) => (
                  <option key={p.name} value={p.name}>
                    {p.displayName}
                    {p.isDefault ? ' (default)' : ''}
                  </option>
                ))}
              </select>
            </label>
            <div className={label}>
              <span className="w-20">Copies</span>
              <Input
                type="number"
                min={1}
                max={MAX_COPIES}
                className="h-8 w-20"
                aria-label="Copies"
                data-testid="print-copies"
                value={o.copies}
                onChange={(e) => {
                  set({ copies: Math.min(MAX_COPIES, Math.max(1, Math.round(Number(e.target.value) || 1))) })
                }}
              />
              <label className="flex items-center gap-1">
                <input
                  type="checkbox"
                  data-testid="print-collate"
                  checked={o.collate}
                  onChange={(e) => {
                    set({ collate: e.target.checked })
                  }}
                />
                Collate
              </label>
            </div>
            <fieldset className="flex flex-col gap-1 text-sm">
              <legend className="mb-1">Pages</legend>
              {(['all', 'current', 'range'] as const).map((w) => (
                <label key={w} className="flex items-center gap-2">
                  <input
                    type="radio"
                    name="print-pages"
                    data-testid={`print-pages-${w}`}
                    checked={which === w}
                    onChange={() => {
                      setWhich(w)
                    }}
                  />
                  {w === 'all'
                    ? `All (${count})`
                    : w === 'current'
                      ? `Current page (${(view?.page ?? 0) + 1})`
                      : 'Pages'}
                  {w === 'range' && (
                    <Input
                      className="h-7 w-40"
                      placeholder="e.g. 1-3, 5"
                      data-testid="print-range"
                      value={range}
                      onFocus={() => {
                        setWhich('range')
                      }}
                      onChange={(e) => {
                        setRange(e.target.value)
                      }}
                    />
                  )}
                </label>
              ))}
              {parsed && !parsed.ok && range.trim() !== '' && (
                <p className="text-xs text-destructive" data-testid="print-range-problem">
                  {parsed.message}
                </p>
              )}
            </fieldset>
            <div className={label}>
              <span className="w-20">Paper</span>
              <select
                className={select}
                aria-label="Paper"
                data-testid="print-paper"
                value={o.paper}
                onChange={(e) => {
                  set({ paper: e.target.value as PrintPaper })
                }}
              >
                {PRINT_PAPERS.map((p) => (
                  <option key={p} value={p}>
                    {p}
                  </option>
                ))}
              </select>
              <select
                className={select}
                data-testid="print-orientation"
                aria-label="Orientation"
                value={o.landscape ? 'landscape' : 'portrait'}
                onChange={(e) => {
                  set({ landscape: e.target.value === 'landscape' })
                }}
              >
                <option value="portrait">Portrait</option>
                <option value="landscape">Landscape</option>
              </select>
            </div>
            <div className={label}>
              <span className="w-20">Size</span>
              <select
                className={select}
                aria-label="Size"
                data-testid="print-scale"
                value={o.scale.mode}
                onChange={(e) => {
                  const m = e.target.value
                  set({
                    scale:
                      m === 'custom'
                        ? { mode: 'custom', percent: pct || 100 }
                        : { mode: m === 'actual' ? 'actual' : 'fit' }
                  })
                }}
              >
                <option value="fit">Fit to paper</option>
                <option value="actual">Actual size</option>
                <option value="custom">Custom</option>
              </select>
              {o.scale.mode === 'custom' && (
                <>
                  <Input
                    type="number"
                    className="h-8 w-20"
                    data-testid="print-percent"
                    aria-label="Percent"
                    value={percent}
                    onChange={(e) => {
                      setPercent(e.target.value)
                    }}
                  />
                  %
                </>
              )}
            </div>
            <div className="grid grid-cols-2 gap-1 text-sm">
              {(
                [
                  ['autoRotate', 'Auto-rotate pages'],
                  ['center', 'Center on the paper'],
                  ['annotations', 'Comments and markup'],
                  ['forms', 'Form fields'],
                  ['grayscale', 'Grayscale'],
                  ['asImage', 'Print as image']
                ] as const
              ).map(([k, text]) => (
                <label key={k} className="flex items-center gap-2">
                  <input
                    type="checkbox"
                    data-testid={`print-${k}`}
                    checked={o[k]}
                    disabled={k === 'asImage' && lowRes}
                    onChange={(e) => {
                      set({ [k]: e.target.checked })
                    }}
                  />
                  {text}
                </label>
              ))}
            </div>
            {o.asImage && !lowRes && (
              <label className={label}>
                <span className="w-20">Resolution</span>
                <select
                  className={select}
                  data-testid="print-dpi"
                  value={o.dpi}
                  onChange={(e) => {
                    set({ dpi: e.target.value === '600' ? 600 : 300 })
                  }}
                >
                  <option value="300">300 dpi</option>
                  <option value="600">600 dpi</option>
                </select>
                <span className="text-xs text-muted-foreground">
                  For printers that struggle with complex pages.
                </span>
              </label>
            )}
            {!allowed && (
              <p className="text-sm text-destructive" data-testid="print-not-allowed">
                This document’s security settings don’t allow printing. Unlock it with its permissions
                password (Document &gt; Security…) to print.
              </p>
            )}
            {lowRes && (
              <p className="text-sm text-muted-foreground" data-testid="print-low-res">
                This document allows only low-resolution printing: pages print as 150 dpi pictures.
              </p>
            )}
          </div>
          <SheetPreview render={render} docId={docId} options={o} page={pages[0] ?? null} pct={pct} />
        </div>
        <DialogFooter className="sm:justify-between">
          <Button
            type="button"
            variant="ghost"
            data-testid="print-system"
            disabled={!ready}
            title="Choose printer settings in the system’s dialog (use the same paper as here)"
            onClick={() => {
              go(true)
            }}
          >
            System Dialog…
          </Button>
          <div className="flex gap-2">
            <Button
              type="button"
              variant="outline"
              onClick={() => {
                printDialog.close()
              }}
            >
              Cancel
            </Button>
            <Button
              type="button"
              data-testid="print-go"
              disabled={!ready || !printers || printers.length === 0}
              onClick={() => {
                go(false)
              }}
            >
              Print {pages.length > 0 ? `${pages.length} ${pages.length === 1 ? 'page' : 'pages'}` : ''}
            </Button>
          </div>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}

/** The first sheet as it will print: the paper, and the page placed on it. */
function SheetPreview({
  render,
  docId,
  options,
  page,
  pct
}: {
  render: RenderService
  docId: string
  options: PrintOptions
  page: number | null
  pct: number
}): React.JSX.Element {
  const size = useViews((s) => (page === null ? undefined : s.views[docId]?.sizes[page]))
  const sheet = sheetSize(options)
  const k = 200 / Math.max(sheet.width, sheet.height)
  const scale =
    options.scale.mode === 'custom' ? { mode: 'custom' as const, percent: pct || 100 } : options.scale
  const at = size ? placePage(size, sheet, { ...options, scale }) : null
  const [w, h] = at?.rotate ? [size?.height ?? 0, size?.width ?? 0] : [size?.width ?? 0, size?.height ?? 0]
  const v = useViews((st) => st.views[docId])
  const version = v && page !== null ? pageVersion(v, page) : 1
  const thumbScale = (at?.scale ?? 1) * k * window.devicePixelRatio
  const [tick, setTick] = useState(0)
  // Ask for the page at the preview's size, and redraw when it arrives.
  useEffect(() => {
    if (page === null) return
    render.scheduler.setWanted(
      docId,
      [{ docId, version, page, scale: thumbScale, rotation: 0, priority: 0 }],
      'print'
    )
    return () => {
      render.scheduler.setWanted(docId, [], 'print')
    }
  }, [render, docId, version, page, thumbScale])
  useEffect(
    () =>
      render.on((e) => {
        if ('key' in e && e.key.docId === docId) setTick((n) => n + 1)
      }),
    [render, docId]
  )
  return (
    <div className="flex flex-col items-center gap-2" aria-label="Preview of the first sheet">
      <div
        data-testid="print-preview"
        className="relative overflow-hidden border bg-white shadow-sm"
        style={{ width: sheet.width * k, height: sheet.height * k }}
      >
        {at && size && page !== null && (
          <div
            data-testid="print-preview-page"
            data-rotate={at.rotate}
            className="absolute"
            style={{ left: at.x * k, top: at.y * k, width: w * at.scale * k, height: h * at.scale * k }}
          >
            <div
              style={{
                width: size.width * at.scale * k,
                height: size.height * at.scale * k,
                transformOrigin: '0 0',
                transform: at.rotate ? `translateX(${w * at.scale * k}px) rotate(90deg)` : undefined
              }}
              className={options.grayscale ? 'grayscale' : undefined}
            >
              <ThumbCanvas
                render={render}
                docId={docId}
                version={version}
                page={page}
                rotation={0}
                scale={thumbScale}
                width={size.width * at.scale * k}
                height={size.height * at.scale * k}
                tick={tick}
                current={false}
              />
            </div>
          </div>
        )}
      </div>
      <span className="text-xs text-muted-foreground">
        {options.paper} {options.landscape ? 'landscape' : 'portrait'}
      </span>
    </div>
  )
}
