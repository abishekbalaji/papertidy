import { useEffect, useState } from 'react'
import { CircleCheck, Info } from 'lucide-react'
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
import {
  DEFAULT_OPTIMIZE_SETTINGS,
  DPI_RANGE,
  IMAGE_SKIP_LABELS,
  PRESET_LABELS,
  QUALITY_RANGE,
  SIZE_CATEGORIES,
  SIZE_LABELS,
  formatSize,
  imageSettingsProblem,
  optionsFor,
  type ImageSkip,
  type OptimizeReport,
  type OptimizeSettings,
  type PresetName,
  type SizeBreakdown
} from '@shared/convert/optimize'
import type { CommandBus } from '../../state/commands'
import type { DocumentController } from '../../state/documents'
import type { SaveController } from '../../state/save'
import { useSettings } from '../../state/settings'
import type { RenderService } from '../render-service'
import { optimizeDialogs, optimizeInput, runOptimize, useOptimizeDialogs } from './optimize'

const COLORS: Readonly<Record<(typeof SIZE_CATEGORIES)[number], string>> = {
  images: 'bg-sky-500',
  fonts: 'bg-violet-500',
  content: 'bg-emerald-500',
  metadata: 'bg-amber-500',
  other: 'bg-neutral-400'
}

const PRESET_HINTS: Readonly<Record<PresetName | 'custom', string>> = {
  lossless: 'Removes waste and compresses better. Pages look exactly the same.',
  high: 'Images above 450 dpi are brought down to 300 dpi; JPEG quality 85.',
  balanced: 'Images above 225 dpi are brought down to 150 dpi; JPEG quality 75. Good for reading on screen.',
  smallest: 'Images above 150 dpi are brought down to 100 dpi; JPEG quality 55. For email and the web.',
  custom: 'Choose the resolution and JPEG quality yourself.'
}

const pct = (part: number, whole: number): string =>
  whole > 0 ? `${Math.round((100 * part) / whole)} %` : '0 %'

/** A bar of the categories' shares, with a legend. */
function Breakdown({ b, testId }: { b: SizeBreakdown; testId: string }): React.JSX.Element {
  return (
    <div className="flex flex-col gap-2" data-testid={testId}>
      <div className="flex h-3 w-full overflow-hidden rounded-full bg-muted">
        {SIZE_CATEGORIES.map((c) =>
          b.bytes[c] > 0 ? (
            <div
              key={c}
              className={COLORS[c]}
              style={{ width: `${(100 * b.bytes[c]) / Math.max(1, b.total)}%` }}
            />
          ) : null
        )}
      </div>
      <table className="w-full text-sm">
        <tbody>
          {SIZE_CATEGORIES.map((c) => (
            <tr key={c} data-testid={`${testId}-${c}`}>
              <td className="py-0.5">
                <span className={`mr-2 inline-block size-2.5 rounded-sm ${COLORS[c]}`} />
                {SIZE_LABELS[c]}
                {c === 'images' && b.images > 0 && (
                  <span className="text-muted-foreground"> ({b.images})</span>
                )}
                {c === 'fonts' && b.fonts > 0 && <span className="text-muted-foreground"> ({b.fonts})</span>}
              </td>
              <td className="py-0.5 text-right tabular-nums">{formatSize(b.bytes[c])}</td>
              <td className="w-14 py-0.5 text-right text-muted-foreground tabular-nums">
                {pct(b.bytes[c], b.total)}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  )
}

function NumberField({
  id,
  label,
  value,
  onChange,
  suffix
}: {
  id: string
  label: string
  value: number
  onChange: (n: number) => void
  suffix: string
}): React.JSX.Element {
  return (
    <label className="flex items-center gap-2 text-sm" htmlFor={id}>
      <span className="w-44">{label}</span>
      <Input
        id={id}
        data-testid={id}
        type="number"
        className="h-7 w-24"
        value={Number.isNaN(value) ? '' : value}
        onChange={(e) => {
          onChange(e.target.value === '' ? NaN : Number(e.target.value))
        }}
      />
      <span className="text-muted-foreground">{suffix}</span>
    </label>
  )
}

/** Document > Optimize File Size… (M12). */
function OptimizeDialog({
  docId,
  render,
  docs,
  commands
}: {
  docId: string
  render: RenderService
  docs: DocumentController
  commands: CommandBus
}): React.JSX.Element {
  const saved = useSettings((s) => s.settings?.optimize) ?? DEFAULT_OPTIMIZE_SETTINGS
  const [choice, setChoice] = useState<OptimizeSettings>(saved)
  const [breakdown, setBreakdown] = useState<SizeBreakdown | null | 'failed'>(null)
  useEffect(() => {
    // A holder: the linter can't see the cleanup change a plain variable.
    const state = { live: true }
    void (async () => {
      const current = await render.host.save(docId, 'full')
      if (!current.ok) {
        if (state.live) setBreakdown('failed')
        return
      }
      const bytes = optimizeInput(docs, docId, current.value.bytes.buffer as ArrayBuffer)
      const r = await render.host.runJob((api) => api.analyzeSize(bytes, docs.passwordOf(docId)))
      if (state.live) setBreakdown(r.ok ? r.value : 'failed')
    })()
    return () => {
      state.live = false
    }
  }, [render, docs, docId])
  const problem = choice.preset === 'custom' ? imageSettingsProblem(choice.custom) : null
  const setCustom = (patch: Partial<OptimizeSettings['custom']>): void => {
    setChoice((c) => ({ ...c, custom: { ...c.custom, ...patch } }))
  }
  const run = async (): Promise<void> => {
    optimizeDialogs.close()
    await window.papertidy.settings.update({ optimize: choice })
    await runOptimize(render.host, docs, commands, docId, optionsFor(choice))
  }
  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open) optimizeDialogs.close()
      }}
    >
      <DialogContent data-testid="optimize-dialog" className="max-h-[90vh] overflow-y-auto sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>Optimize File Size</DialogTitle>
          <DialogDescription>
            {breakdown && breakdown !== 'failed'
              ? `The document is ${formatSize(breakdown.total)}.`
              : 'Makes the file smaller. You can undo this until you save.'}
          </DialogDescription>
        </DialogHeader>
        {breakdown === null && (
          <p className="text-sm text-muted-foreground" data-testid="optimize-analyzing">
            Looking at what the file is made of…
          </p>
        )}
        {breakdown === 'failed' && (
          <p className="text-sm text-muted-foreground">
            PaperTidy couldn’t measure what the file is made of.
          </p>
        )}
        {breakdown && breakdown !== 'failed' && <Breakdown b={breakdown} testId="optimize-breakdown" />}
        <fieldset className="flex flex-col gap-1.5">
          <legend className="mb-1 text-sm font-medium">Quality</legend>
          {(['lossless', 'high', 'balanced', 'smallest', 'custom'] as const).map((p) => (
            <label key={p} className="flex items-start gap-2 text-sm">
              <input
                type="radio"
                name="optimize-preset"
                className="mt-1"
                data-testid={`optimize-preset-${p}`}
                checked={choice.preset === p}
                onChange={() => {
                  setChoice((c) => ({ ...c, preset: p }))
                }}
              />
              <span>
                {PRESET_LABELS[p]}
                <span className="block text-xs text-muted-foreground">{PRESET_HINTS[p]}</span>
              </span>
            </label>
          ))}
        </fieldset>
        {choice.preset === 'custom' && (
          <div className="flex flex-col gap-1.5 pl-6">
            <NumberField
              id="optimize-above"
              label="Downsample images above"
              value={choice.custom.downsampleAbove}
              suffix="dpi"
              onChange={(n) => {
                setCustom({ downsampleAbove: n })
              }}
            />
            <NumberField
              id="optimize-target"
              label="To"
              value={choice.custom.targetDpi}
              suffix={`dpi (${DPI_RANGE[0]}–${DPI_RANGE[1]})`}
              onChange={(n) => {
                setCustom({ targetDpi: n })
              }}
            />
            <NumberField
              id="optimize-quality"
              label="JPEG quality"
              value={choice.custom.jpegQuality}
              suffix={`(${QUALITY_RANGE[0]}–${QUALITY_RANGE[1]})`}
              onChange={(n) => {
                setCustom({ jpegQuality: n })
              }}
            />
          </div>
        )}
        <label className="flex items-start gap-2 text-sm">
          <input
            type="checkbox"
            className="mt-1"
            data-testid="optimize-grayscale"
            checked={choice.grayscale}
            onChange={(e) => {
              const grayscale = e.target.checked
              setChoice((c) => ({ ...c, grayscale }))
            }}
          />
          <span>
            Convert to grayscale
            <span className="block text-xs text-muted-foreground">
              Images, text and shapes become grey. Shadings, patterns, spot colours and comments keep their
              colour.
            </span>
          </span>
        </label>
        {problem && (
          <p className="text-sm text-destructive" data-testid="optimize-problem">
            {problem}
          </p>
        )}
        <p className="rounded-md bg-muted p-2 text-xs text-muted-foreground">
          You can undo this until you save. Saving suggests a new file (“name_optimized.pdf”); the original is
          never replaced unless you choose it. PaperTidy never makes a file larger.
        </p>
        <DialogFooter>
          <Button
            variant="outline"
            onClick={() => {
              optimizeDialogs.close()
            }}
          >
            Cancel
          </Button>
          <Button data-testid="optimize-go" disabled={problem !== null} onClick={() => void run()}>
            Optimize
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}

/** Before and after, what changed, and Save As. */
function ReportDialog({
  docId,
  report,
  saves
}: {
  docId: string
  report: OptimizeReport
  saves: SaveController
}): React.JSX.Element {
  const { before, after, images } = report
  const saved = before.total - after.total
  const skipped = Object.entries(images.skipped) as [ImageSkip, number][]
  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open) optimizeDialogs.closeReport()
      }}
    >
      <DialogContent data-testid="optimize-report" className="max-h-[90vh] overflow-y-auto sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>
            {report.smaller ? 'File Size Reduced' : 'Already as Small as PaperTidy Can Make It'}
          </DialogTitle>
          <DialogDescription data-testid="optimize-report-summary">
            {report.smaller
              ? `${formatSize(before.total)} → ${formatSize(after.total)}: ${pct(saved, before.total)} smaller.`
              : `The result would have been ${formatSize(after.total)}, not smaller than ${formatSize(before.total)}. Nothing was changed.`}
          </DialogDescription>
        </DialogHeader>
        <table className="w-full text-sm" data-testid="optimize-report-table">
          <thead>
            <tr className="text-left text-xs text-muted-foreground">
              <th className="py-1 font-normal" />
              <th className="py-1 text-right font-normal">Before</th>
              <th className="py-1 text-right font-normal">After</th>
            </tr>
          </thead>
          <tbody>
            {SIZE_CATEGORIES.map((c) => (
              <tr key={c}>
                <td className="py-0.5">
                  <span className={`mr-2 inline-block size-2.5 rounded-sm ${COLORS[c]}`} />
                  {SIZE_LABELS[c]}
                </td>
                <td className="py-0.5 text-right tabular-nums">{formatSize(before.bytes[c])}</td>
                <td className="py-0.5 text-right tabular-nums">{formatSize(after.bytes[c])}</td>
              </tr>
            ))}
            <tr className="font-medium">
              <td className="py-0.5">Total</td>
              <td className="py-0.5 text-right tabular-nums">{formatSize(before.total)}</td>
              <td className="py-0.5 text-right tabular-nums">{formatSize(after.total)}</td>
            </tr>
          </tbody>
        </table>
        <ul className="flex flex-col gap-1 text-sm" data-testid="optimize-report-details">
          {images.downsampled > 0 && (
            <li className="flex gap-2">
              <CircleCheck className="mt-0.5 size-4 shrink-0 text-emerald-600" />
              {images.downsampled} {images.downsampled === 1 ? 'image' : 'images'} brought down to a lower
              resolution
            </li>
          )}
          {images.recompressed > 0 && (
            <li className="flex gap-2">
              <CircleCheck className="mt-0.5 size-4 shrink-0 text-emerald-600" />
              {images.recompressed} {images.recompressed === 1 ? 'image' : 'images'} compressed as JPEG
            </li>
          )}
          {images.grayed > 0 && (
            <li className="flex gap-2">
              <CircleCheck className="mt-0.5 size-4 shrink-0 text-emerald-600" />
              {images.grayed} {images.grayed === 1 ? 'image' : 'images'} converted to grayscale
            </li>
          )}
          {report.colors.changed > 0 && (
            <li className="flex gap-2">
              <CircleCheck className="mt-0.5 size-4 shrink-0 text-emerald-600" />
              {report.colors.changed} {report.colors.changed === 1 ? 'colour' : 'colours'} in page content
              made grey
            </li>
          )}
          {report.resourcesRemoved > 0 && (
            <li className="flex gap-2">
              <CircleCheck className="mt-0.5 size-4 shrink-0 text-emerald-600" />
              {report.resourcesRemoved} unused {report.resourcesRemoved === 1 ? 'resource' : 'resources'}{' '}
              removed (fonts, images or settings no page uses)
            </li>
          )}
          {skipped.map(([why, n]) => (
            <li
              key={why}
              className="flex gap-2 text-muted-foreground"
              data-testid={`optimize-skipped-${why}`}
            >
              <Info className="mt-0.5 size-4 shrink-0" />
              Left as they were: {n} {IMAGE_SKIP_LABELS[why]}
            </li>
          ))}
          {report.colors.kept > 0 && (
            <li className="flex gap-2 text-muted-foreground">
              <Info className="mt-0.5 size-4 shrink-0" />
              {report.colors.kept} shadings, patterns or spot colours kept their colour
            </li>
          )}
        </ul>
        <DialogFooter>
          <Button
            variant={report.smaller ? 'outline' : 'default'}
            data-testid="optimize-report-close"
            onClick={() => {
              optimizeDialogs.closeReport()
            }}
          >
            Done
          </Button>
          {report.smaller && (
            <Button
              data-testid="optimize-report-save"
              onClick={() => {
                optimizeDialogs.closeReport()
                void saves.saveAs(docId, 'saveOptimized')
              }}
            >
              Save As…
            </Button>
          )}
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}

/** The Optimize dialog and its report, when open. */
export function OptimizeDialogs({
  render,
  docs,
  commands,
  saves
}: {
  render: RenderService
  docs: DocumentController
  commands: CommandBus
  saves: SaveController
}): React.JSX.Element | null {
  const dialog = useOptimizeDialogs((s) => s.dialog)
  const report = useOptimizeDialogs((s) => s.report)
  return (
    <>
      {dialog && (
        <OptimizeDialog key={dialog} docId={dialog} render={render} docs={docs} commands={commands} />
      )}
      {report && <ReportDialog docId={report.docId} report={report.report} saves={saves} />}
    </>
  )
}
