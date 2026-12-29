import { useEffect, useState } from 'react'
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
import type { RedactionReport, SanitizeOptions } from '@shared/redaction/redaction'
import type { CommandBus } from '../../state/commands'
import type { DocumentController } from '../../state/documents'
import type { SaveController } from '../../state/save'
import type { RenderService } from '../render-service'
import { redactDialogs, runRedaction, useRedactDialogs } from './apply'
import { redact, useRedact } from './redact-store'

const SANITIZE: readonly {
  readonly key: keyof SanitizeOptions
  readonly label: string
  readonly hint: string
}[] = [
  {
    key: 'metadata',
    label: 'Document properties and metadata',
    hint: 'Title, author, XMP, and private application data.'
  },
  { key: 'attachments', label: 'Attached files', hint: 'Files embedded in the document.' },
  {
    key: 'scripts',
    label: 'Scripts and actions',
    hint: 'JavaScript, and actions that open files or send data. Links to pages and web addresses stay.'
  },
  {
    key: 'comments',
    label: 'Comments and markup',
    hint: 'Notes, highlights, drawings (links and form fields stay).'
  },
  { key: 'hiddenLayers', label: 'Hidden layers', hint: 'Layers that are switched off, with their content.' },
  {
    key: 'hiddenText',
    label: 'Hidden text',
    hint: 'Text a reader can’t see: invisible, white on white, covered or off the page. This also removes the searchable text of scanned (OCR) documents.'
  }
]

const DEFAULTS: Record<'apply' | 'sanitize', SanitizeOptions> = {
  apply: {
    metadata: true,
    attachments: false,
    scripts: false,
    comments: false,
    hiddenLayers: false,
    hiddenText: false
  },
  sanitize: {
    metadata: true,
    attachments: true,
    scripts: true,
    comments: false,
    hiddenLayers: true,
    hiddenText: false
  }
}

function Radio<T extends string>({
  name,
  value,
  options,
  onChange
}: {
  name: string
  value: T
  options: readonly (readonly [T, string])[]
  onChange: (v: T) => void
}): React.JSX.Element {
  return (
    <div className="flex flex-col gap-1">
      {options.map(([v, label]) => (
        <label key={v} className="flex items-center gap-2 text-sm">
          <input
            type="radio"
            name={name}
            data-testid={`${name}-${v}`}
            checked={value === v}
            onChange={() => {
              onChange(v)
            }}
          />
          {label}
        </label>
      ))}
    </div>
  )
}

/** Apply Redactions… and Sanitize Document… (M10). */
function ApplyDialog({
  docId,
  mode,
  render,
  docs,
  commands
}: {
  docId: string
  mode: 'apply' | 'sanitize'
  render: RenderService
  docs: DocumentController
  commands: CommandBus
}): React.JSX.Element {
  const options = useRedact((s) => s.options)
  const [sanitize, setSanitize] = useState<SanitizeOptions>(DEFAULTS[mode])
  const [count, setCount] = useState<number | null>(null)
  const [busy, setBusy] = useState(false)
  useEffect(() => {
    let live = true
    void render.host.redactionMarks(docId).then((r) => {
      if (live) setCount(r.ok ? r.value.length : 0)
    })
    return () => {
      live = false
    }
  }, [render, docId])
  const apply = mode === 'apply'
  const marksWaiting = !apply && (count ?? 0) > 0 && sanitize.hiddenText
  const nothing = apply ? count === 0 : !Object.values(sanitize).some(Boolean)
  const run = async (): Promise<void> => {
    setBusy(true)
    redactDialogs.close()
    await runRedaction(render.host, docs, commands, docId, apply ? options : null, sanitize)
  }
  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open && !busy) redactDialogs.close()
      }}
    >
      <DialogContent data-testid="redact-apply-dialog" className="max-h-[90vh] overflow-y-auto sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>
            {apply
              ? count === null
                ? 'Apply Redactions'
                : `Apply ${count} Redaction ${count === 1 ? 'Mark' : 'Marks'}`
              : 'Sanitize Document'}
          </DialogTitle>
          <DialogDescription>
            {apply
              ? 'The content under the marks is removed for good: text, the covered part of pictures, and shapes.'
              : 'Removes what the pages don’t show but the file still holds.'}
          </DialogDescription>
        </DialogHeader>
        {apply && (
          <div className="flex flex-col gap-3">
            <div className="flex items-center gap-2 text-sm">
              <span className="text-muted-foreground">Boxes:</span>
              <span
                className="inline-block h-4 w-10 rounded-sm border"
                style={{ background: `rgb(${options.fill.map((v) => Math.round(v * 255)).join(' ')})` }}
              />
              <span>{options.label ? `labelled “${options.label}”` : 'no label'}</span>
              <span className="text-xs text-muted-foreground">(set in the Redact panel)</span>
            </div>
            <fieldset className="flex flex-col gap-1">
              <legend className="mb-1 text-sm font-medium">Pictures under a mark</legend>
              <Radio
                name="redact-images"
                value={options.images}
                options={[
                  ['pixels', 'Remove only the covered part'],
                  ['whole', 'Remove the whole picture']
                ]}
                onChange={(images) => {
                  redact.setOptions({ images })
                }}
              />
            </fieldset>
            <fieldset className="flex flex-col gap-1">
              <legend className="mb-1 text-sm font-medium">Shapes and lines under a mark</legend>
              <Radio
                name="redact-lineart"
                value={options.lineArt}
                options={[
                  ['covered', 'Remove shapes the mark covers completely'],
                  ['touched', 'Remove every shape the mark touches']
                ]}
                onChange={(lineArt) => {
                  redact.setOptions({ lineArt })
                }}
              />
            </fieldset>
          </div>
        )}
        <fieldset className="flex flex-col gap-1.5">
          <legend className="mb-1 text-sm font-medium">{apply ? 'Also remove' : 'Remove'}</legend>
          {SANITIZE.map((o) => (
            <label key={o.key} className="flex items-start gap-2 text-sm">
              <input
                type="checkbox"
                className="mt-1"
                data-testid={`sanitize-${o.key}`}
                checked={sanitize[o.key]}
                onChange={(e) => {
                  setSanitize((s) => ({ ...s, [o.key]: e.target.checked }))
                }}
              />
              <span>
                {o.label}
                <span className="block text-xs text-muted-foreground">{o.hint}</span>
              </span>
            </label>
          ))}
        </fieldset>
        {marksWaiting && (
          <p className="text-sm text-amber-700 dark:text-amber-400" data-testid="redact-marks-waiting">
            The document has redaction marks. Apply or remove them first to remove hidden text.
          </p>
        )}
        <p className="rounded-md bg-muted p-2 text-xs text-muted-foreground">
          You can undo this until you save. Saving writes a new file (“name_redacted.pdf” is suggested)
          rewritten in full: no earlier versions of the document stay inside it, and no .bak copy is kept.
        </p>
        <DialogFooter>
          <Button
            variant="outline"
            disabled={busy}
            onClick={() => {
              redactDialogs.close()
            }}
          >
            Cancel
          </Button>
          <Button
            variant="destructive"
            data-testid="redact-apply-go"
            disabled={busy || nothing || marksWaiting || (apply && count === null)}
            onClick={() => void run()}
          >
            {apply ? 'Apply' : 'Sanitize'}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}

const PART_TEXT: Record<keyof SanitizeOptions, (n: number) => string> = {
  metadata: (n) => `${n} metadata ${n === 1 ? 'entry' : 'entries'} removed`,
  attachments: (n) => `${n} attached ${n === 1 ? 'file' : 'files'} removed`,
  scripts: (n) => `${n} ${n === 1 ? 'script or action' : 'scripts and actions'} removed`,
  comments: (n) => `${n} ${n === 1 ? 'comment' : 'comments'} removed`,
  hiddenLayers: (n) => `${n} ${n === 1 ? 'item' : 'items'} in hidden layers removed`,
  hiddenText: (n) => `${n} hidden ${n === 1 ? 'character' : 'characters'} removed`
}

/** What was removed, and the check of the marked text afterwards. */
function ReportDialog({
  docId,
  label,
  report,
  saves
}: {
  docId: string
  label: string
  report: RedactionReport
  saves: SaveController
}): React.JSX.Element {
  const lines: string[] = []
  if (report.marks > 0)
    lines.push(
      `${report.marks} ${report.marks === 1 ? 'mark' : 'marks'} applied on ${report.pages} ${report.pages === 1 ? 'page' : 'pages'}`
    )
  if (report.annotationsRemoved > 0)
    lines.push(
      report.annotationsRemoved === 1
        ? '1 comment, link or form field under the marks removed'
        : `${report.annotationsRemoved} comments, links or form fields under the marks removed`
    )
  for (const k of Object.keys(PART_TEXT) as (keyof SanitizeOptions)[])
    if (report.sanitized[k] > 0) lines.push(PART_TEXT[k](report.sanitized[k]))
  if (lines.length === 0) lines.push('Nothing needed removing.')
  const verified = report.remaining.length === 0
  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open) redactDialogs.closeReport()
      }}
    >
      <DialogContent data-testid="redact-report" className="sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>
            {label === 'Apply Redactions' ? 'Redactions Applied' : 'Document Sanitized'}
          </DialogTitle>
          <DialogDescription>Not saved yet: save it as a new file to keep it.</DialogDescription>
        </DialogHeader>
        <ul className="flex list-disc flex-col gap-0.5 pl-5 text-sm" data-testid="redact-report-lines">
          {lines.map((l) => (
            <li key={l}>{l}</li>
          ))}
        </ul>
        {report.checked.length > 0 && (
          <div
            data-testid="redact-report-verify"
            data-verified={verified}
            className={`flex gap-2 rounded-md p-2 text-sm ${verified ? 'bg-green-50 dark:bg-green-950' : 'bg-amber-50 dark:bg-amber-950'}`}
          >
            {verified ? (
              <CircleCheck className="mt-0.5 size-4 shrink-0 text-green-600" />
            ) : (
              <CircleAlert className="mt-0.5 size-4 shrink-0 text-amber-600" />
            )}
            <div>
              {verified ? (
                `Checked: none of the ${report.checked.length} marked ${report.checked.length === 1 ? 'texts appears' : 'texts appear'} anywhere in the document (page text, comments, properties, bookmarks, or the file’s data).`
              ) : (
                <>
                  Some marked text still appears elsewhere. Mark these too, or check they’re harmless:
                  <ul className="mt-1 list-disc pl-5" data-testid="redact-report-remaining">
                    {report.remaining.slice(0, 20).map((r) => (
                      <li key={`${r.text}|${r.where}`}>
                        “{r.text}”: {r.where}
                      </li>
                    ))}
                  </ul>
                </>
              )}
            </div>
          </div>
        )}
        {report.hiddenKept > 0 && (
          <p className="text-xs text-muted-foreground">
            {report.hiddenKept} hidden characters lie under visible text, so they stay: removing them would
            remove that text too.
          </p>
        )}
        <DialogFooter>
          <Button
            variant="outline"
            data-testid="redact-report-close"
            onClick={() => {
              redactDialogs.closeReport()
            }}
          >
            Close
          </Button>
          <Button
            data-testid="redact-report-save"
            onClick={() => {
              redactDialogs.closeReport()
              void saves.saveAs(docId, 'saveRedacted')
            }}
          >
            Save as New File…
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}

/** The redaction dialogs, mounted once for the window. */
export function RedactDialogs({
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
  const dialog = useRedactDialogs((s) => s.dialog)
  const report = useRedactDialogs((s) => s.report)
  return (
    <>
      {dialog && (
        <ApplyDialog
          docId={dialog.docId}
          mode={dialog.mode}
          render={render}
          docs={docs}
          commands={commands}
        />
      )}
      {report && (
        <ReportDialog docId={report.docId} label={report.label} report={report.report} saves={saves} />
      )}
    </>
  )
}
