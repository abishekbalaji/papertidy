import { useRef } from 'react'
import { cn } from '@/lib/utils'
import { AnnotationsPanel } from './annotations/AnnotationsPanel'
import { SignaturesPanel } from './certsign/SignaturesPanel'
import { BookmarkPanel, type OutlineActivate } from './structure/BookmarkPanel'
import type { CommandBus } from '../state/commands'
import type { DocumentController } from '../state/documents'
import { AttachmentsPanel } from './structure/AttachmentsPanel'
import { LayersPanel } from './structure/LayersPanel'
import type { RenderService } from './render-service'
import { SearchPanel } from './search/SearchPanel'
import { Thumbnails } from './Thumbnails'
import { ui, useUi, type SidebarTab } from './ui-store'
import type { TabView } from './view-store'

/** Resizable left panel with page thumbnails and the outline. */
export function Sidebar({
  docId,
  view,
  render,
  commands,
  docs,
  onOutlineActivate
}: {
  docId: string
  view: TabView
  render: RenderService
  commands: CommandBus
  docs: DocumentController
  onOutlineActivate: OutlineActivate
}): React.JSX.Element | null {
  const { sidebarOpen, sidebarWidth, sidebarTab } = useUi()
  const drag = useRef<{ x: number; w: number } | null>(null)
  if (!sidebarOpen) return null

  const tabs: [SidebarTab, string][] = [
    ['thumbnails', 'Pages'],
    ['outline', 'Bookmarks'],
    ['search', 'Search'],
    ['annotations', 'Comments'],
    ['signatures', 'Signatures'],
    ['attachments', 'Attachments'],
    ['layers', 'Layers']
  ]
  return (
    <aside
      data-testid="sidebar"
      className="relative flex shrink-0 flex-col border-r bg-muted"
      style={{ width: sidebarWidth }}
      aria-label="Sidebar"
    >
      <div role="tablist" className="flex min-h-9 shrink-0 flex-wrap items-end gap-x-1 border-b px-2 pt-1">
        {tabs.map(([id, label]) => (
          <button
            key={id}
            type="button"
            role="tab"
            aria-selected={sidebarTab === id}
            className={cn(
              'h-7 rounded-t px-2 text-xs',
              sidebarTab === id ? 'bg-background font-medium' : 'text-muted-foreground hover:text-foreground'
            )}
            onClick={() => {
              ui.setSidebarTab(id)
            }}
          >
            {label}
          </button>
        ))}
      </div>
      <div className="min-h-0 flex-1">
        {sidebarTab === 'thumbnails' ? (
          <Thumbnails
            docId={docId}
            view={view}
            render={render}
            commands={commands}
            sidebarWidth={sidebarWidth}
          />
        ) : sidebarTab === 'outline' ? (
          <BookmarkPanel docId={docId} render={render} commands={commands} onActivate={onOutlineActivate} />
        ) : sidebarTab === 'annotations' ? (
          <AnnotationsPanel docId={docId} render={render} />
        ) : sidebarTab === 'layers' ? (
          <LayersPanel docId={docId} render={render} commands={commands} />
        ) : sidebarTab === 'attachments' ? (
          <AttachmentsPanel docId={docId} render={render} commands={commands} docs={docs} />
        ) : sidebarTab === 'signatures' ? (
          <SignaturesPanel docId={docId} render={render} />
        ) : (
          <SearchPanel docId={docId} render={render} />
        )}
      </div>
      {/* Drag the right edge to resize. */}
      <div
        role="separator"
        aria-orientation="vertical"
        aria-label="Resize sidebar"
        data-testid="sidebar-resizer"
        className="absolute top-0 right-0 z-20 h-full w-1.5 translate-x-1/2 cursor-col-resize hover:bg-ring/40"
        onPointerDown={(e) => {
          e.currentTarget.setPointerCapture(e.pointerId)
          drag.current = { x: e.clientX, w: sidebarWidth }
        }}
        onPointerMove={(e) => {
          if (drag.current) ui.setSidebarWidth(drag.current.w + e.clientX - drag.current.x)
        }}
        onPointerUp={() => {
          drag.current = null
        }}
      />
    </aside>
  )
}
