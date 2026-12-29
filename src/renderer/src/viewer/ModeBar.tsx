import { useRef } from 'react'
import {
  Eye,
  FilePen,
  LayoutGrid,
  MessageSquare,
  PanelsTopLeft,
  ShieldCheck,
  Signature,
  X,
  type LucideIcon
} from 'lucide-react'
import { Button } from '@/components/ui/button'
import { cn } from '@/lib/utils'
import { useContentEdit } from './content/content-store'
import { useDesigner } from './forms/designer'
import { MODES, modes, useMode, type ToolMode } from './mode-store'
import { views } from './view-store'

const ICONS: Readonly<Record<ToolMode, LucideIcon>> = {
  view: Eye,
  comment: MessageSquare,
  edit: FilePen,
  organize: LayoutGrid,
  fill: Signature,
  protect: ShieldCheck,
  tools: PanelsTopLeft
}

/** Runs an application menu item, as the palette does: one list of actions. */
const run = (id: string): void => {
  void window.papertidy.menu.run(`id:${id}`)
}

/**
 * The tool modes (M19, D-042): View / Comment / Edit / Organize /
 * Fill & Sign / Protect / Tools. One at a time; arrow keys move between
 * them (a toolbar with one tab stop).
 */
export function ModeBar({ docId }: { docId: string }): React.JSX.Element {
  const mode = useMode(docId)
  const bar = useRef<HTMLDivElement>(null)
  const onKey = (e: React.KeyboardEvent): void => {
    const buttons = [...(bar.current?.querySelectorAll<HTMLButtonElement>('button[data-mode]') ?? [])]
    const at = buttons.indexOf(document.activeElement as HTMLButtonElement)
    if (at < 0) return
    const to =
      e.key === 'ArrowRight'
        ? (at + 1) % buttons.length
        : e.key === 'ArrowLeft'
          ? (at - 1 + buttons.length) % buttons.length
          : e.key === 'Home'
            ? 0
            : e.key === 'End'
              ? buttons.length - 1
              : -1
    if (to < 0) return
    e.preventDefault()
    buttons[to]?.focus()
  }
  return (
    <div
      ref={bar}
      role="toolbar"
      aria-label="Tool modes"
      data-testid="mode-bar"
      className="flex h-9 shrink-0 items-center gap-0.5 border-b bg-muted/40 px-2 text-sm"
      onKeyDown={onKey}
    >
      {MODES.map((m) => {
        const Icon = ICONS[m.id]
        const on = mode === m.id
        return (
          <Button
            key={m.id}
            variant="ghost"
            size="sm"
            data-mode={m.id}
            data-testid={`mode-${m.id}`}
            aria-pressed={on}
            tabIndex={on ? 0 : -1}
            title={m.hint}
            className={cn('h-7 gap-1.5 px-2.5', on && 'bg-background font-medium shadow-sm')}
            onClick={() => {
              modes.set(docId, m.id, views.get(docId)?.page ?? 0)
            }}
          >
            <Icon className="size-4" aria-hidden />
            {m.label}
          </Button>
        )
      })}
    </div>
  )
}

/** Edit and Protect's other actions, beside their own toolbars. */
export function ModeActions({ docId }: { docId: string }): React.JSX.Element | null {
  const mode = useMode(docId)
  const editing = useContentEdit((s) => s.on)
  const designing = useDesigner((s) => s.on)
  if (mode !== 'edit' && mode !== 'protect') return null
  const item = (id: string, label: string): React.JSX.Element => (
    <Button
      key={id}
      size="sm"
      variant="ghost"
      className="h-7"
      data-testid={`mode-action-${id}`}
      onClick={() => {
        run(id)
      }}
    >
      {label}
    </Button>
  )
  return (
    <div
      role="toolbar"
      aria-label={mode === 'edit' ? 'Edit actions' : 'Protect actions'}
      data-testid="mode-actions"
      className="flex h-9 shrink-0 flex-wrap items-center gap-0.5 overflow-hidden border-b px-2 text-sm"
    >
      {mode === 'edit' ? (
        <>
          <Button
            size="sm"
            variant="ghost"
            className={cn('h-7', editing && 'bg-accent')}
            aria-pressed={editing}
            data-testid="mode-edit-content"
            onClick={() => {
              modes.editContent(docId)
            }}
          >
            Edit Text & Images
          </Button>
          <Button
            size="sm"
            variant="ghost"
            className={cn('h-7', designing && 'bg-accent')}
            aria-pressed={designing}
            data-testid="mode-prepare-form"
            onClick={() => {
              modes.prepareForm(docId)
            }}
          >
            Prepare Form
          </Button>
          <div className="mx-1 h-5 w-px bg-border" />
          {item('doc-add-watermark', 'Watermark…')}
          {item('doc-add-header-footer', 'Header & Footer…')}
          {item('doc-add-page-numbers', 'Page Numbers…')}
          {item('doc-add-background', 'Background…')}
          {item('doc-add-bates', 'Bates…')}
        </>
      ) : (
        <>
          {item('doc-apply-redactions', 'Apply Redactions…')}
          {item('doc-sanitize', 'Sanitize…')}
          <div className="mx-1 h-5 w-px bg-border" />
          {item('doc-security', 'Passwords & Permissions…')}
          {item('doc-sign-certificate', 'Sign with Certificate…')}
          {item('file-properties', 'Properties…')}
        </>
      )}
    </div>
  )
}

/** The Tools mode: every tool the other modes don't show, by kind. */
const TOOL_GROUPS: readonly {
  readonly title: string
  readonly items: readonly (readonly [string, string])[]
}[] = [
  {
    title: 'Create and combine',
    items: [
      ['file-new', 'New Document…'],
      ['file-images-to-pdf', 'PDF from Images…'],
      ['file-html-to-pdf', 'PDF from HTML…'],
      ['file-url-to-pdf', 'PDF from a Web Page…'],
      ['file-office-to-pdf', 'PDF from Office…'],
      ['file-merge', 'Merge Files…'],
      ['doc-insert-file', 'Insert Pages from a File…']
    ]
  },
  {
    title: 'Export',
    items: [
      ['file-export-docx', 'Word (.docx)…'],
      ['file-export-md', 'Markdown…'],
      ['file-export-html', 'HTML…'],
      ['file-export-txt', 'Text…'],
      ['file-export-page-images', 'Pages as Images…'],
      ['file-export-embedded-images', 'Embedded Images…']
    ]
  },
  {
    title: 'Pages',
    items: [
      ['doc-extract-pages', 'Extract Pages…'],
      ['doc-split', 'Split Document…'],
      ['doc-crop', 'Crop Pages…'],
      ['doc-resize', 'Resize Pages…'],
      ['doc-nup', 'Pages per Sheet…'],
      ['doc-page-labels', 'Page Labels…']
    ]
  },
  {
    title: 'Scan and optimize',
    items: [
      ['doc-ocr', 'Recognize Text (OCR)…'],
      ['doc-optimize', 'Optimize File Size…']
    ]
  },
  {
    title: 'Review',
    items: [
      ['doc-compare', 'Compare Documents…'],
      ['doc-compare-saved', 'Compare with Saved Version'],
      ['doc-bookmarks-headings', 'Bookmarks from Headings…'],
      ['doc-add-attachment', 'Add Attachment…']
    ]
  },
  {
    title: 'Forms and comments',
    items: [
      ['file-import-form', 'Import Form Data…'],
      ['file-export-form', 'Export Form Data…'],
      ['doc-reset-form', 'Reset Form'],
      ['doc-flatten-form', 'Flatten Form'],
      ['file-import-xfdf', 'Import Comments (XFDF)…'],
      ['file-export-xfdf', 'Export Comments (XFDF)…'],
      ['doc-flatten-all', 'Flatten All Comments']
    ]
  },
  {
    title: 'Batch',
    items: [
      ['tools-actions', 'Actions…'],
      ['tools-run-action', 'Run Action…'],
      ['tools-watch-folder', 'Watch Folder…']
    ]
  },
  { title: 'Print', items: [['file-print', 'Print…']] }
]

export function ToolsPanel({ docId }: { docId: string }): React.JSX.Element {
  return (
    <aside
      aria-label="Tools"
      data-testid="tools-panel"
      className="flex w-64 shrink-0 flex-col overflow-y-auto border-l bg-background"
    >
      <div className="flex items-center justify-between border-b px-3 py-2">
        <h2 className="text-sm font-semibold">Tools</h2>
        <Button
          size="icon-sm"
          variant="ghost"
          aria-label="Close tools"
          onClick={() => {
            modes.set(docId, 'view')
          }}
        >
          <X />
        </Button>
      </div>
      {TOOL_GROUPS.map((g) => (
        <section key={g.title} className="border-b px-1 py-2">
          <h3 className="px-2 pb-1 text-xs font-medium text-muted-foreground">{g.title}</h3>
          {g.items.map(([id, label]) => (
            <button
              key={id}
              type="button"
              data-testid={`tools-item-${id}`}
              className="block w-full rounded px-2 py-1 text-left text-sm hover:bg-accent focus-visible:bg-accent focus-visible:outline-none"
              onClick={() => {
                run(id)
              }}
            >
              {label}
            </button>
          ))}
        </section>
      ))}
    </aside>
  )
}
