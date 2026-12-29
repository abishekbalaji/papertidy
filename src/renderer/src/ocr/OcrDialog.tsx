import { useEffect, useState } from 'react'
import { toast } from 'sonner'
import { CircleAlert, CircleCheck } from 'lucide-react'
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
import { BUNDLED_LANGUAGES, MAX_OCR_LANGUAGES } from '@shared/text/ocr'
import { formatRanges, parseRanges } from '@shared/pages/page-ranges'
import type { CommandBus } from '../state/commands'
import type { DocumentController } from '../state/documents'
import type { EngineHost } from '../engine-host/engine-host'
import { useSettings } from '../state/settings'
import { views } from '../viewer/view-store'
import {
  DEFAULT_OCR_OPTIONS,
  isLowConfidence,
  ocrDialogs,
  runOcr,
  useOcrDialogs,
  type OcrOptions,
  type OcrSummary
} from './run-ocr'

type PagesChoice = 'withoutText' | 'all' | 'range'

export interface OcrLanguage {
  readonly code: string
  readonly name: string
}

/**
 * The bundled languages and those added in Preferences; null until the
 * list for the current `refresh` value has loaded (a change reloads it).
 */
export function useOcrLanguages(refresh = 0): [readonly OcrLanguage[] | null, () => void] {
  const [loaded, setLoaded] = useState<{ key: string; list: readonly OcrLanguage[] } | null>(null)
  const [seq, setSeq] = useState(0)
  const key = `${refresh}|${seq}`
  useEffect(() => {
    let live = true
    void window.papertidy.ocr
      .listModels()
      .catch(() => [])
      .then((list) => {
        if (live) setLoaded({ key, list: list.map((m) => ({ code: m.code, name: m.code })) })
      })
    return () => {
      live = false
    }
  }, [key])
  return [
    loaded?.key === key ? [...BUNDLED_LANGUAGES, ...loaded.list] : null,
    () => {
      setSeq((n) => n + 1)
    }
  ]
}

/** Document > Recognize Text (OCR)… (M11). */
function OcrDialog({
  docId,
  initialPages,
  host,
  docs,
  commands,
  languages
}: {
  docId: string
  initialPages: OcrOptions['pages'] | undefined
  host: EngineHost
  docs: DocumentController
  commands: CommandBus
  languages: readonly OcrLanguage[]
}): React.JSX.Element {
  const count = views.get(docId)?.sizes.length ?? 0
  const defaults = useSettings((s) => s.settings?.ocrLanguages) ?? DEFAULT_OCR_OPTIONS.languages
  const [choice, setChoice] = useState<PagesChoice>(
    Array.isArray(initialPages) ? 'range' : ((initialPages as PagesChoice | undefined) ?? 'withoutText')
  )
  const [range, setRange] = useState(
    Array.isArray(initialPages) ? formatRanges(initialPages as readonly number[]) : ''
  )
  const [opts, setOpts] = useState<Omit<OcrOptions, 'pages'>>(() => {
    // The default languages that are still there (an imported one may have been removed).
    const usable = defaults.filter((c) => languages.some((l) => l.code === c))
    return { ...DEFAULT_OCR_OPTIONS, languages: usable.length > 0 ? usable : ['eng'] }
  })
  const parsed = choice === 'range' ? parseRanges(range, count) : null
  const problem =
    parsed && !parsed.ok
      ? parsed.message
      : opts.languages.length === 0
        ? 'Choose at least one language.'
        : opts.languages.length > MAX_OCR_LANGUAGES
          ? `Choose at most ${MAX_OCR_LANGUAGES} languages.`
          : null
  const run = async (): Promise<void> => {
    const pages: OcrOptions['pages'] = choice === 'range' ? (parsed?.ok ? parsed.value : []) : choice
    ocrDialogs.close()
    if (!(await runOcr(host, docs, commands, docId, { ...opts, pages }))) return
    const done = useOcrDialogs.getState().summary
    if (!done) return
    // Pages that need a second look open the report; otherwise it's a click away.
    if (done.pages.some(isLowConfidence)) ocrDialogs.showSummary()
    else {
      const n = done.pages.filter((p) => p.words > 0).length
      toast.success(`Text recognized on ${n} ${n === 1 ? 'page' : 'pages'}.`, {
        action: {
          label: 'Report',
          onClick: () => {
            ocrDialogs.showSummary()
          }
        }
      })
    }
  }
  const toggleLanguage = (code: string, on: boolean): void => {
    setOpts((o) => ({
      ...o,
      languages: on ? [...o.languages, code] : o.languages.filter((c) => c !== code)
    }))
  }
  const check = (
    key: 'force' | 'deskew' | 'autoRotate' | 'contrast',
    label: string,
    hint: string
  ): React.JSX.Element => (
    <label className="flex items-start gap-2 text-sm">
      <input
        type="checkbox"
        className="mt-1"
        data-testid={`ocr-${key}`}
        checked={opts[key]}
        onChange={(e) => {
          setOpts((o) => ({ ...o, [key]: e.target.checked }))
        }}
      />
      <span>
        {label}
        <span className="block text-xs text-muted-foreground">{hint}</span>
      </span>
    </label>
  )
  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open) ocrDialogs.close()
      }}
    >
      <DialogContent data-testid="ocr-dialog" className="max-h-[90vh] overflow-y-auto sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>Recognize Text (OCR)</DialogTitle>
          <DialogDescription>
            Adds invisible, searchable text over scanned pages. The pages look the same.
          </DialogDescription>
        </DialogHeader>
        <fieldset className="flex flex-col gap-1">
          <legend className="mb-1 text-sm font-medium">Pages</legend>
          {(
            [
              ['withoutText', 'Pages without text'],
              ['all', `All pages (${count})`],
              ['range', 'Pages:']
            ] as const
          ).map(([v, label]) => (
            <label key={v} className="flex items-center gap-2 text-sm">
              <input
                type="radio"
                name="ocr-pages"
                data-testid={`ocr-pages-${v}`}
                checked={choice === v}
                onChange={() => {
                  setChoice(v)
                }}
              />
              {label}
              {v === 'range' && (
                <Input
                  data-testid="ocr-range"
                  className="h-7 w-40"
                  placeholder="e.g. 1-3, 5"
                  value={range}
                  onFocus={() => {
                    setChoice('range')
                  }}
                  onChange={(e) => {
                    setRange(e.target.value)
                  }}
                />
              )}
            </label>
          ))}
        </fieldset>
        <fieldset className="flex flex-col gap-1">
          <legend className="mb-1 text-sm font-medium">Languages</legend>
          <div className="grid grid-cols-2 gap-1">
            {languages.map((l) => (
              <label key={l.code} className="flex items-center gap-2 text-sm">
                <input
                  type="checkbox"
                  data-testid={`ocr-lang-${l.code}`}
                  checked={opts.languages.includes(l.code)}
                  onChange={(e) => {
                    toggleLanguage(l.code, e.target.checked)
                  }}
                />
                {l.name}
              </label>
            ))}
          </div>
          <p className="text-xs text-muted-foreground">
            More languages can be added in Preferences. Each language chosen makes recognition slower.
          </p>
        </fieldset>
        <fieldset className="flex flex-col gap-1.5">
          <legend className="mb-1 text-sm font-medium">Options</legend>
          {check('deskew', 'Straighten tilted pages', 'Words are placed at the tilt of the scan.')}
          {check(
            'autoRotate',
            'Detect sideways and upside-down pages',
            'Pages recognized poorly are tried at the other three turns.'
          )}
          {check('contrast', 'Boost contrast', 'Helps with faint or grey scans.')}
          {check(
            'force',
            'Force redo',
            'Also recognize pages that have text: invisible text layers (from PaperTidy or another program) are replaced. Visible text stays.'
          )}
        </fieldset>
        {problem && (
          <p className="text-sm text-destructive" data-testid="ocr-problem">
            {problem}
          </p>
        )}
        <p className="rounded-md bg-muted p-2 text-xs text-muted-foreground">
          You can undo this until you save.
        </p>
        <DialogFooter>
          <Button
            variant="outline"
            onClick={() => {
              ocrDialogs.close()
            }}
          >
            Cancel
          </Button>
          <Button data-testid="ocr-go" disabled={problem !== null || count === 0} onClick={() => void run()}>
            Recognize
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}

const TURNED: Record<0 | 90 | 180 | 270, string> = {
  0: '',
  90: 'turned a quarter right',
  180: 'upside down',
  270: 'turned a quarter left'
}

/** The confidence report after a run: per page, with the ones worth checking flagged. */
function ReportDialog({ summary }: { summary: OcrSummary }): React.JSX.Element {
  const low = summary.pages.filter(isLowConfidence)
  const mean =
    summary.pages.length === 0
      ? 0
      : Math.round(summary.pages.reduce((s, p) => s + p.confidence, 0) / summary.pages.length)
  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open) ocrDialogs.closeSummary()
      }}
    >
      <DialogContent data-testid="ocr-report" className="max-h-[90vh] overflow-y-auto sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>Text Recognition Report</DialogTitle>
          <DialogDescription>
            {summary.pages.length} {summary.pages.length === 1 ? 'page' : 'pages'} recognized, {mean}%
            confidence on average.
            {summary.skipped > 0 &&
              ` ${summary.skipped} ${summary.skipped === 1 ? 'page that already had' : 'pages that already had'} text ${summary.skipped === 1 ? 'was' : 'were'} skipped.`}
          </DialogDescription>
        </DialogHeader>
        {low.length > 0 && (
          <p
            className="flex items-start gap-2 text-sm text-amber-700 dark:text-amber-400"
            data-testid="ocr-report-low"
          >
            <CircleAlert className="mt-0.5 size-4 shrink-0" />
            {low.length === 1 ? 'One page' : `${low.length} pages`} may have recognition mistakes. Check
            {low.length === 1 ? ' it' : ' them'}, or try again with Force redo and Boost contrast.
          </p>
        )}
        <table className="w-full text-sm">
          <thead>
            <tr className="text-left text-xs text-muted-foreground">
              <th className="py-1 font-normal">Page</th>
              <th className="py-1 font-normal">Confidence</th>
              <th className="py-1 font-normal">Words</th>
              <th className="py-1" />
            </tr>
          </thead>
          <tbody>
            {summary.pages.map((p) => {
              const flagged = isLowConfidence(p)
              return (
                <tr
                  key={p.page}
                  data-testid="ocr-report-row"
                  data-low={flagged}
                  className={flagged ? 'text-amber-700 dark:text-amber-400' : ''}
                >
                  <td className="py-1">
                    <span className="flex items-center gap-1.5">
                      {flagged ? (
                        <CircleAlert className="size-3.5" />
                      ) : (
                        <CircleCheck className="size-3.5 text-emerald-600" />
                      )}
                      {p.page + 1}
                      {p.quarter !== 0 && (
                        <span className="text-xs text-muted-foreground">({TURNED[p.quarter]})</span>
                      )}
                    </span>
                  </td>
                  <td className="py-1">{p.words === 0 ? 'No text found' : `${p.confidence}%`}</td>
                  <td className="py-1">{p.words}</td>
                  <td className="py-1 text-right">
                    <Button
                      variant="ghost"
                      size="sm"
                      data-testid={`ocr-report-go-${p.page}`}
                      onClick={() => {
                        views.jumpTo(summary.docId, p.page)
                        ocrDialogs.closeSummary()
                      }}
                    >
                      Go to page
                    </Button>
                  </td>
                </tr>
              )
            })}
          </tbody>
        </table>
        <DialogFooter>
          <Button
            data-testid="ocr-report-close"
            onClick={() => {
              ocrDialogs.closeSummary()
            }}
          >
            Done
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}

/** The OCR dialog and the report, when open. */
export function OcrDialogs({
  host,
  docs,
  commands
}: {
  host: EngineHost
  docs: DocumentController
  commands: CommandBus
}): React.JSX.Element | null {
  const dialog = useOcrDialogs((s) => s.dialog)
  const summary = useOcrDialogs((s) => s.summary)
  const showing = useOcrDialogs((s) => s.showSummary)
  // Reloaded each time the dialog opens: a language may have been added since.
  const [languages] = useOcrLanguages(useOcrDialogs((s) => s.opened))
  return (
    <>
      {dialog && languages && (
        <OcrDialog
          key={dialog.docId}
          docId={dialog.docId}
          initialPages={dialog.pages}
          host={host}
          docs={docs}
          commands={commands}
          languages={languages}
        />
      )}
      {summary && showing && <ReportDialog summary={summary} />}
    </>
  )
}
