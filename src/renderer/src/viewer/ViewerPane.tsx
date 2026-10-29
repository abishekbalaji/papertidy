import {
  BookOpen,
  Columns2,
  File,
  MessageSquare,
  Signature,
  EyeOff,
  FilePen,
  Moon,
  PanelLeft,
  Presentation,
  RotateCcw,
  RotateCw,
  RotateCcwSquare,
  Rows3
} from 'lucide-react'
import type { ViewRotation } from '@shared/engine-types'
import { Button } from '@/components/ui/button'
import { cn } from '@/lib/utils'
import type { LayoutMode } from './core/layout'
import type { RenderService } from './render-service'
import { useViews, views } from './view-store'
import type { OutlineActivate } from './structure/BookmarkPanel'
import { PageNav } from './PageNav'
import { Sidebar } from './Sidebar'
import { ui, useUi } from './ui-store'
import { activateTarget } from './links'
import { Viewer } from './Viewer'
import { ZoomControls } from './ZoomControls'
import { FindBar } from './search/FindBar'
import type { CommandBus } from '../state/commands'
import { CommentToolbar } from './annotations/CommentToolbar'
import { PropertiesPanel } from './annotations/PropertiesPanel'
import { tools, useTools } from './annotations/tool-store'
import { Organizer } from './organizer/Organizer'
import { useOrganizer } from './core/organizer-store'
import { usePageLabels } from './labels-store'
import { FormBar } from './forms/FormBar'
import { SignatureBar } from './certsign/SignatureBar'
import { FieldProperties, FormToolbar } from './forms/FormDesign'
import { resetForm } from './forms/actions'
import { FillSignToolbar } from './sign/FillSignToolbar'
import { EditContentToolbar } from './content/EditContentToolbar'
import { RedactToolbar } from './redact/RedactToolbar'
import { RedactPanel } from './redact/RedactPanel'
import type { DocumentController } from '../state/documents'
import { redact, useRedact } from './redact/redact-store'
import { contentEdit, useContentEdit } from './content/content-store'

interface Props {
  readonly docId: string
  readonly render: RenderService
  readonly commands: CommandBus
  /** Fill & Sign's "Flatten" button (M7). */
  readonly onFlattenSignatures: () => void
  readonly docs: DocumentController
}

export function ViewerPane({
  docId,
  render,
  commands,
  onFlattenSignatures,
  docs
}: Props): React.JSX.Element | null {
  const view = useViews((s) => s.views[docId])
  const commentToolbar = useTools((s) => s.toolbarOpen)
  const fillSign = useTools((s) => s.fillSignOpen)
  const editContent = useContentEdit((s) => s.on)
  const redacting = useRedact((s) => s.on)
  const sidebarOpen = useUi((s) => s.sidebarOpen)
  const night = useUi((s) => s.night)
  const organizing = useOrganizer((s) => s.open[docId] === true)
  usePageLabels(docId, render.host, view?.structure ?? 0)
  if (!view) return <p className="p-8 text-sm text-muted-foreground">Preparing pages…</p>
  if (organizing) return <Organizer docId={docId} view={view} render={render} commands={commands} />
  const { mode, coverPage, rotation } = view.layout
  const onOutlineActivate: OutlineActivate = (node) => {
    if (node.target) activateTarget(docId, node.target)
  }

  const setMode = (m: LayoutMode): void => {
    views.patchLayout(docId, { mode: m })
    views.jumpTo(docId, view.page)
  }
  const rotate = (delta: 90 | -90): void => {
    views.patchLayout(docId, { rotation: ((((rotation + delta) % 360) + 360) % 360) as ViewRotation })
    views.jumpTo(docId, view.page)
  }

  return (
    <div className="flex h-full flex-col">
      <div
        className="flex h-10 shrink-0 items-center gap-1 border-b px-2 text-sm"
        role="toolbar"
        aria-label="View"
      >
        <Button
          variant="ghost"
          size="icon-sm"
          aria-label="Toggle sidebar"
          aria-pressed={sidebarOpen}
          title="Show/hide sidebar (F4)"
          onClick={() => {
            ui.toggleSidebar()
          }}
        >
          <PanelLeft />
        </Button>
        <PageNav docId={docId} view={view} />

        <div className="mx-2 h-5 w-px bg-border" />
        <ZoomControls docId={docId} />

        <div className="mx-2 h-5 w-px bg-border" />
        <ToggleButton
          label="Single page"
          active={mode === 'single'}
          onClick={() => {
            setMode('single')
          }}
        >
          <File />
        </ToggleButton>
        <ToggleButton
          label="Continuous"
          active={mode === 'continuous'}
          onClick={() => {
            setMode('continuous')
          }}
        >
          <Rows3 />
        </ToggleButton>
        <ToggleButton
          label="Two-page spread"
          active={mode === 'spread'}
          onClick={() => {
            setMode('spread')
          }}
        >
          <Columns2 />
        </ToggleButton>
        {mode === 'spread' && (
          <ToggleButton
            label="Show cover page separately"
            active={coverPage}
            onClick={() => {
              views.patchLayout(docId, { coverPage: !coverPage })
              views.jumpTo(docId, view.page)
            }}
          >
            <BookOpen />
          </ToggleButton>
        )}

        <div className="mx-2 h-5 w-px bg-border" />
        <ToggleButton
          label="Night reading"
          active={night}
          onClick={() => {
            ui.toggleNight()
          }}
        >
          <Moon />
        </ToggleButton>
        <Button
          variant="ghost"
          size="icon-sm"
          aria-label="Presentation mode"
          title="Presentation mode (Ctrl+L)"
          onClick={() => {
            ui.present(docId)
          }}
        >
          <Presentation />
        </Button>
        <div className="mx-2 h-5 w-px bg-border" />
        <Button
          variant="ghost"
          size="icon-sm"
          aria-label="Rotate view left"
          onClick={() => {
            rotate(-90)
          }}
        >
          <RotateCcw />
        </Button>
        <Button
          variant="ghost"
          size="icon-sm"
          aria-label="Rotate view right"
          onClick={() => {
            rotate(90)
          }}
        >
          <RotateCw />
        </Button>
        <div className="mx-2 h-5 w-px bg-border" />
        <ToggleButton
          label="Comment toolbar"
          active={commentToolbar}
          onClick={() => {
            tools.toggleToolbar()
          }}
        >
          <MessageSquare />
        </ToggleButton>
        <ToggleButton
          label="Fill & Sign"
          active={fillSign}
          onClick={() => {
            tools.toggleFillSign()
          }}
        >
          <Signature />
        </ToggleButton>
        <ToggleButton
          label="Edit content"
          active={editContent}
          onClick={() => {
            contentEdit.toggle()
          }}
        >
          <FilePen />
        </ToggleButton>
        <ToggleButton
          label="Redact"
          active={redacting}
          onClick={() => {
            redact.toggle()
          }}
        >
          <EyeOff />
        </ToggleButton>
      </div>
      <CommentToolbar docId={docId} render={render} commands={commands} />
      <FillSignToolbar docId={docId} commands={commands} onFlatten={onFlattenSignatures} />
      <EditContentToolbar docId={docId} render={render} commands={commands} />
      <RedactToolbar docId={docId} render={render} commands={commands} />
      <FormToolbar />
      <FindBar docId={docId} render={render} />
      <SignatureBar host={render.host} docId={docId} version={view.version} />
      <FormBar
        host={render.host}
        docId={docId}
        version={view.version}
        actions={
          <Button
            variant="ghost"
            size="sm"
            onClick={() => {
              void resetForm(commands, docId)
            }}
          >
            <RotateCcwSquare /> Reset form
          </Button>
        }
      />
      <div className="flex min-h-0 flex-1">
        <Sidebar
          docId={docId}
          view={view}
          render={render}
          commands={commands}
          docs={docs}
          onOutlineActivate={onOutlineActivate}
        />
        <div className="flex min-w-0 flex-1 flex-col">
          <Viewer docId={docId} render={render} commands={commands} invert={night} />
        </div>
        {/* Open with the Comment toolbar, so selecting never changes the layout (and the zoom). */}
        {commentToolbar && <PropertiesPanel docId={docId} render={render} commands={commands} />}
        <FieldProperties docId={docId} render={render} commands={commands} />
        {redacting && <RedactPanel docId={docId} render={render} docs={docs} commands={commands} />}
      </div>
    </div>
  )
}

function ToggleButton({
  label,
  active,
  onClick,
  children
}: {
  label: string
  active: boolean
  onClick: () => void
  children: React.ReactNode
}): React.JSX.Element {
  return (
    <Button
      variant="ghost"
      size="icon-sm"
      aria-label={label}
      aria-pressed={active}
      title={label}
      className={cn(active && 'bg-accent text-accent-foreground')}
      onClick={onClick}
    >
      {children}
    </Button>
  )
}
