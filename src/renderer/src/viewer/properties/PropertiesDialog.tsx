import { useEffect, useState } from 'react'
import { create } from 'zustand'
import { Check, X } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { formatSize } from '@shared/convert/optimize'
import { localOffset } from '@shared/document/pdf-date'
import { formatRanges } from '@shared/pages/page-ranges'
import {
  groupPageSizes,
  isLinearized,
  mergeFonts,
  type DocumentProperties,
  type EditableMetadata,
  type FontInfo
} from '@shared/document/properties'
import { restricts, type Permissions, type SecurityInfo } from '@shared/document/security'
import type { CommandBus } from '../../state/commands'
import type { DocumentController } from '../../state/documents'
import { edits } from '../../state/edits'
import type { RenderService } from '../render-service'
import { views } from '../view-store'
import { securityDialog } from './security'

export type PropertiesTab = 'description' | 'document' | 'fonts' | 'security'

export const usePropertiesDialog = create<{ readonly docId: string | null; readonly tab: PropertiesTab }>(
  () => ({
    docId: null,
    tab: 'description'
  })
)

export const propertiesDialog = {
  open(docId: string, tab: PropertiesTab = 'description'): void {
    usePropertiesDialog.setState({ docId, tab })
  },
  close(): void {
    usePropertiesDialog.setState({ docId: null })
  }
}

/** Pages read per call when listing fonts (as search does, D-010). */
const FONT_CHUNK = 50

const TAB_LABELS: Readonly<Record<PropertiesTab, string>> = {
  description: 'Description',
  document: 'Document',
  fonts: 'Fonts',
  security: 'Security'
}

/** "28 Oct 2026, 10:30" in the reader's locale (no timeZoneName with dateStyle: M9). */
function when(iso: string | null): string {
  if (!iso) return '—'
  const d = new Date(iso)
  return Number.isNaN(d.getTime())
    ? '—'
    : new Intl.DateTimeFormat(undefined, { dateStyle: 'medium', timeStyle: 'short' }).format(d)
}

const pages1 = (pages: readonly number[]): string => formatRanges(pages)

function Row({ label, value, testId }: { label: string; value: string; testId?: string }): React.JSX.Element {
  return (
    <tr>
      <th className="w-40 py-1 pr-3 text-left align-top text-sm font-normal text-muted-foreground">
        {label}
      </th>
      <td className="py-1 text-sm break-words" data-testid={testId}>
        {value === '' ? '—' : value}
      </td>
    </tr>
  )
}

function Allowed({ ok, label, testId }: { ok: boolean; label: string; testId: string }): React.JSX.Element {
  return (
    <li className="flex items-center gap-2 text-sm" data-testid={testId} data-allowed={ok}>
      {ok ? <Check className="size-4 text-emerald-600" /> : <X className="size-4 text-destructive" />}
      {label}
    </li>
  )
}

const PRINT_TEXT: Readonly<Record<Permissions['print'], string>> = {
  high: 'Printing (high quality)',
  low: 'Printing (low resolution only)',
  none: 'Printing'
}

function SecurityPanel({
  s,
  authenticatedAs
}: {
  s: SecurityInfo
  authenticatedAs: string
}): React.JSX.Element {
  const p = s.permissions
  return (
    <div className="flex flex-col gap-3" data-testid="properties-security">
      <table>
        <tbody>
          <Row
            label="Encryption"
            value={s.encrypted ? (s.method ?? 'Yes') : 'None'}
            testId="properties-encryption"
          />
          {s.encrypted && (
            <Row
              label="Open password"
              value={s.hasOpenPassword ? 'Required to open' : 'None (anyone can open it)'}
              testId="properties-open-password"
            />
          )}
          {s.encrypted && (
            <Row
              label="Opened with"
              value={
                // An open-password-only file has the open password as its owner password too.
                authenticatedAs === 'owner' && !(s.hasOpenPassword && !restricts(p))
                  ? 'The permissions password: everything is allowed'
                  : authenticatedAs === 'user'
                    ? 'The open password'
                    : 'No password'
              }
            />
          )}
        </tbody>
      </table>
      <div>
        <p className="mb-1 text-sm font-medium">
          {s.encrypted ? 'What readers without the permissions password may do' : 'Allowed'}
        </p>
        <ul className="flex flex-col gap-1" data-testid="properties-permissions">
          <Allowed ok={p.print !== 'none'} label={PRINT_TEXT[p.print]} testId="perm-print" />
          <Allowed ok={p.copy} label="Copying text and images" testId="perm-copy" />
          <Allowed ok={p.edit} label="Changing the document" testId="perm-edit" />
          <Allowed ok={p.comments} label="Comments" testId="perm-comments" />
          <Allowed ok={p.fillForms} label="Filling in forms" testId="perm-forms" />
          <Allowed ok={p.assemble} label="Page assembly (insert, delete, rotate)" testId="perm-assemble" />
          <Allowed ok={p.accessibility} label="Text for screen readers" testId="perm-accessibility" />
        </ul>
      </div>
    </div>
  )
}

function FontsPanel({
  render,
  docId,
  pages
}: {
  render: RenderService
  docId: string
  pages: number
}): React.JSX.Element {
  const [fonts, setFonts] = useState<ReadonlyMap<number, FontInfo>>(new Map())
  const [done, setDone] = useState(0)
  const [failed, setFailed] = useState(false)
  useEffect(() => {
    // A holder: the linter can't see the cleanup change a plain variable.
    const state = { live: true }
    // Read through a function: after an await the dialog may have closed.
    const stopped = (): boolean => !state.live
    void (async () => {
      let all = new Map<number, FontInfo>()
      for (let from = 0; from < pages && !stopped(); from += FONT_CHUNK) {
        const r = await render.host.fonts(docId, from, from + FONT_CHUNK)
        if (stopped()) return
        if (!r.ok) {
          setFailed(true)
          return
        }
        all = mergeFonts(all, r.value)
        setFonts(all)
        setDone(Math.min(pages, from + FONT_CHUNK))
      }
    })()
    return () => {
      state.live = false
    }
  }, [render, docId, pages])
  const list = [...fonts.values()].sort((a, b) => a.name.localeCompare(b.name))
  return (
    <div className="flex flex-col gap-2" data-testid="properties-fonts">
      {done < pages && !failed && (
        <p className="text-sm text-muted-foreground" data-testid="properties-fonts-reading">
          Reading fonts… page {done + 1} of {pages}
        </p>
      )}
      {failed && <p className="text-sm text-destructive">PaperTidy couldn’t read the fonts.</p>}
      {done >= pages && list.length === 0 && (
        <p className="text-sm text-muted-foreground">No fonts (no text).</p>
      )}
      {list.length > 0 && (
        <table className="w-full text-sm">
          <thead>
            <tr className="text-left text-xs text-muted-foreground">
              <th className="py-1 font-normal">Font</th>
              <th className="py-1 font-normal">Type</th>
              <th className="py-1 font-normal">Embedded</th>
              <th className="py-1 font-normal">Pages</th>
            </tr>
          </thead>
          <tbody>
            {list.map((f, i) => (
              <tr key={`${f.name}-${i}`} data-testid="properties-font">
                <td className="py-0.5 pr-2">{f.name}</td>
                <td className="py-0.5 pr-2">{f.type}</td>
                <td className="py-0.5 pr-2">
                  {f.embedded ? (f.subset ? 'Embedded subset' : 'Embedded') : 'Not embedded'}
                </td>
                <td className="py-0.5">{pages1(f.pages)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
    </div>
  )
}

const FIELDS: readonly {
  readonly key: keyof EditableMetadata
  readonly label: string
  readonly hint?: string
}[] = [
  { key: 'title', label: 'Title' },
  { key: 'author', label: 'Author' },
  { key: 'subject', label: 'Subject' },
  { key: 'keywords', label: 'Keywords', hint: 'Separate keywords with commas or semicolons.' }
]

/** Title, author, subject and keywords: editable (one undo step, Info and XMP together). */
function DescriptionPanel({
  props,
  canEdit,
  onApply
}: {
  props: DocumentProperties
  canEdit: boolean
  onApply: (fields: EditableMetadata) => Promise<void>
}): React.JSX.Element {
  const initial: EditableMetadata = {
    title: props.title,
    author: props.author,
    subject: props.subject,
    keywords: props.keywords
  }
  const [fields, setFields] = useState<EditableMetadata>(initial)
  const [busy, setBusy] = useState(false)
  const changed = FIELDS.some((f) => fields[f.key] !== initial[f.key])
  return (
    <form
      className="flex flex-col gap-3"
      data-testid="properties-description"
      onSubmit={(e) => {
        e.preventDefault()
        setBusy(true)
        void onApply(fields).finally(() => {
          setBusy(false)
        })
      }}
    >
      <table>
        <tbody>
          {FIELDS.map((f) => (
            <tr key={f.key}>
              <th className="w-40 py-1 pr-3 text-left align-top text-sm font-normal text-muted-foreground">
                <label htmlFor={`properties-${f.key}`}>{f.label}</label>
              </th>
              <td className="py-1">
                <Input
                  id={`properties-${f.key}`}
                  data-testid={`properties-${f.key}`}
                  value={fields[f.key]}
                  maxLength={2000}
                  readOnly={!canEdit}
                  onChange={(e) => {
                    const v = e.target.value
                    setFields((x) => ({ ...x, [f.key]: v }))
                  }}
                />
                {f.hint && <span className="text-xs text-muted-foreground">{f.hint}</span>}
              </td>
            </tr>
          ))}
          <Row label="Created" value={when(props.created)} testId="properties-created" />
          <Row label="Modified" value={when(props.modified)} testId="properties-modified" />
          <Row label="Application" value={props.creator} testId="properties-creator" />
          <Row label="PDF producer" value={props.producer} testId="properties-producer" />
        </tbody>
      </table>
      {!canEdit && (
        <p className="text-xs text-muted-foreground" data-testid="properties-readonly">
          This document’s security settings don’t allow changes. Open it with its permissions password to edit
          these.
        </p>
      )}
      {canEdit && props.hasXmp && !props.xmpReadable && (
        <p className="text-xs text-amber-700 dark:text-amber-400" data-testid="properties-xmp-replaced">
          PaperTidy can’t edit this document’s XMP metadata in place: saving changes here replaces it with new
          XMP holding these fields (other XMP properties are lost).
        </p>
      )}
      {canEdit && (
        <div className="flex justify-end gap-2">
          <Button
            type="button"
            variant="outline"
            disabled={!changed || busy}
            onClick={() => {
              setFields(initial)
            }}
          >
            Revert
          </Button>
          <Button type="submit" data-testid="properties-apply" disabled={!changed || busy}>
            Apply
          </Button>
        </div>
      )}
    </form>
  )
}

/** File > Document Properties… (M13). */
function PropertiesDialog({
  docId,
  tab,
  render,
  docs,
  commands
}: {
  docId: string
  tab: PropertiesTab
  render: RenderService
  docs: DocumentController
  commands: CommandBus
}): React.JSX.Element {
  const [props, setProps] = useState<DocumentProperties | null | 'failed'>(null)
  const [version, setVersion] = useState(0)
  // Counts completed loads: the description form starts over from each one.
  const [loaded, setLoaded] = useState(0)
  useEffect(() => {
    const state = { live: true }
    void render.host.properties(docId).then((r) => {
      if (!state.live) return
      setProps(r.ok ? r.value : 'failed')
      setLoaded((n) => n + 1)
    })
    return () => {
      state.live = false
    }
  }, [render, docId, version])
  const tabInfo = docs.tab(docId)
  const info = tabInfo?.status.kind === 'ready' ? tabInfo.status.info : null
  const file = docs.fileBytes(docId)
  const sizes = views.get(docId)?.sizes ?? []
  const dirty = edits.isDirty(docId)
  const name = tabInfo?.handle.name ?? ''
  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open) propertiesDialog.close()
      }}
    >
      <DialogContent data-testid="properties-dialog" className="max-h-[90vh] overflow-y-auto sm:max-w-xl">
        <DialogHeader>
          <DialogTitle>Document Properties</DialogTitle>
          <DialogDescription>{name}</DialogDescription>
        </DialogHeader>
        <div role="tablist" className="flex gap-1 border-b">
          {(['description', 'document', 'fonts', 'security'] as const).map((t) => (
            <button
              key={t}
              type="button"
              role="tab"
              aria-selected={tab === t}
              data-testid={`properties-tab-${t}`}
              className={`-mb-px border-b-2 px-3 py-1.5 text-sm ${tab === t ? 'border-primary font-medium' : 'border-transparent text-muted-foreground'}`}
              onClick={() => {
                usePropertiesDialog.setState({ tab: t })
              }}
            >
              {TAB_LABELS[t]}
            </button>
          ))}
        </div>
        {props === null && <p className="text-sm text-muted-foreground">Reading the document…</p>}
        {props === 'failed' && (
          <p className="text-sm text-destructive">PaperTidy couldn’t read the document’s properties.</p>
        )}
        {props && props !== 'failed' && tab === 'description' && (
          <DescriptionPanel
            key={loaded}
            props={props}
            canEdit={info?.permissions.edit ?? false}
            onApply={async (fields) => {
              const now = new Date()
              const r = await commands.run(docId, {
                kind: 'setMetadata',
                ...fields,
                at: now.getTime(),
                offset: localOffset(now)
              })
              if (r.ok) setVersion((v) => v + 1)
            }}
          />
        )}
        {props && props !== 'failed' && tab === 'document' && (
          <table data-testid="properties-document">
            <tbody>
              <Row label="PDF version" value={props.version} testId="properties-version" />
              <Row
                label="File size"
                value={
                  file
                    ? `${formatSize(file.byteLength)}${dirty ? ' (on disk; there are unsaved changes)' : ''}`
                    : 'Not saved yet'
                }
                testId="properties-size"
              />
              <Row label="Pages" value={String(sizes.length)} testId="properties-pages" />
              {groupPageSizes(sizes).map((g, i) => (
                <Row
                  key={g.name}
                  label={i === 0 ? 'Page size' : ''}
                  value={
                    sizes.length === 1 || groupPageSizes(sizes).length === 1
                      ? g.name
                      : `${g.name}: ${g.pages.length === 1 ? 'page' : 'pages'} ${pages1(g.pages)}`
                  }
                  testId="properties-page-size"
                />
              ))}
              <Row label="Tagged" value={props.tagged ? 'Yes' : 'No'} testId="properties-tagged" />
              <Row
                label="Fast web view"
                value={file ? (isLinearized(new Uint8Array(file)) ? 'Yes (linearized)' : 'No') : 'No'}
                testId="properties-linearized"
              />
              <Row label="XMP metadata" value={props.hasXmp ? 'Yes' : 'No'} testId="properties-xmp" />
            </tbody>
          </table>
        )}
        {props && props !== 'failed' && tab === 'fonts' && (
          <FontsPanel render={render} docId={docId} pages={sizes.length} />
        )}
        {props && props !== 'failed' && tab === 'security' && (
          <>
            <SecurityPanel s={props.security} authenticatedAs={info?.authenticatedAs ?? 'none'} />
            <div>
              <Button
                variant="outline"
                data-testid="properties-change-security"
                onClick={() => {
                  propertiesDialog.close()
                  securityDialog.open(docId)
                }}
              >
                Change Security…
              </Button>
            </div>
          </>
        )}
        <div className="flex justify-end">
          <Button
            variant="outline"
            data-testid="properties-close"
            onClick={() => {
              propertiesDialog.close()
            }}
          >
            Close
          </Button>
        </div>
      </DialogContent>
    </Dialog>
  )
}

export function PropertiesDialogs({
  render,
  docs,
  commands
}: {
  render: RenderService
  docs: DocumentController
  commands: CommandBus
}): React.JSX.Element | null {
  const { docId, tab } = usePropertiesDialog()
  if (!docId) return null
  return (
    <PropertiesDialog key={docId} docId={docId} tab={tab} render={render} docs={docs} commands={commands} />
  )
}
