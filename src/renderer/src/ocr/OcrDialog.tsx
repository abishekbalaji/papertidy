import { useState } from 'react'
import { toast } from 'sonner'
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
import { BUNDLED_LANGUAGES } from '@shared/ocr'
import { formatRanges, parseRanges } from '@shared/page-ranges'
import type { CommandBus } from '../state/commands'
import type { DocumentController } from '../state/documents'
import type { EngineHost } from '../engine-host/engine-host'
import { views } from '../viewer/view-store'
import { DEFAULT_OCR_OPTIONS, ocrDialogs, runOcr, useOcrDialogs, type OcrOptions } from './run-ocr'

type PagesChoice = 'withoutText' | 'all' | 'range'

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
  languages: readonly { readonly code: string; readonly name: string }[]
}): React.JSX.Element {
  const count = views.get(docId)?.sizes.length ?? 0
  const [choice, setChoice] = useState<PagesChoice>(
    Array.isArray(initialPages) ? 'range' : ((initialPages as PagesChoice | undefined) ?? 'withoutText')
  )
  const [range, setRange] = useState(
    Array.isArray(initialPages) ? formatRanges(initialPages as readonly number[]) : ''
  )
  const [opts, setOpts] = useState<Omit<OcrOptions, 'pages'>>(DEFAULT_OCR_OPTIONS)
  const parsed = choice === 'range' ? parseRanges(range, count) : null
  const problem =
    parsed && !parsed.ok
      ? parsed.message
      : opts.languages.length === 0
        ? 'Choose at least one language.'
        : null
  const run = async (): Promise<void> => {
    const pages: OcrOptions['pages'] = choice === 'range' ? (parsed?.ok ? parsed.value : []) : choice
    ocrDialogs.close()
    const ok = await runOcr(host, docs, commands, docId, { ...opts, pages })
    const done = useOcrDialogs.getState().summary
    if (ok && done) {
      const n = done.pages.filter((p) => p.words > 0).length
      toast.success(`Text recognized on ${n} ${n === 1 ? 'page' : 'pages'}.`)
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
            'Also recognize pages that have text: invisible text layers (from Folio or another program) are replaced. Visible text stays.'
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

/** The OCR dialog, when open. */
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
  if (!dialog) return null
  return (
    <OcrDialog
      key={dialog.docId}
      docId={dialog.docId}
      initialPages={dialog.pages}
      host={host}
      docs={docs}
      commands={commands}
      languages={BUNDLED_LANGUAGES}
    />
  )
}
