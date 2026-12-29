import { useState } from 'react'
import { toast } from 'sonner'
import {
  ContextMenu,
  ContextMenuContent,
  ContextMenuItem,
  ContextMenuSeparator,
  ContextMenuShortcut,
  ContextMenuTrigger
} from '@/components/ui/context-menu'
import type { MarkupType } from '@shared/engine-types'
import type { CommandBus } from '../../state/commands'
import type { DocumentController, Tab } from '../../state/documents'
import type { UnsavedGuard } from '../../state/unsaved'
import { deleteSelectedAnnotations, flattenAnnotations } from '../annotations/actions'
import { annotSelection } from '../annotations/annotation-store'
import { annotClipboard } from '../annotations/clipboard'
import { markupSelection } from '../annotations/markup'
import { annotationHitTests } from '../annotations/useAnnotationPointer'
import { organizer } from '../core/organizer-store'
import { modes } from '../mode-store'
import * as pageActions from '../organizer/actions'
import type { RenderService } from '../render-service'
import { search } from '../search/search'
import { selectAll, selectedText, selection, useSelection, copySelection } from '../selection/selection'
import { addBookmarkHere } from '../structure/bookmark-actions'
import { navigation } from '../view-actions'
import { views } from '../view-store'

/** What a right-click in the page area is on (M21). */
type PageTarget =
  | { readonly kind: 'text'; readonly page: number; readonly text: string }
  | { readonly kind: 'annot'; readonly page: number }
  | { readonly kind: 'page'; readonly page: number }

const short = (s: string): string => {
  const one = s.replace(/\s+/g, ' ').trim()
  return one.length > 28 ? `${one.slice(0, 27)}…` : one
}

const ctrl = window.papertidy.platform === 'darwin' ? '⌘' : 'Ctrl+'

/**
 * The page area's right-click menu (M21, D-044): on selected text (copy,
 * select all, markup, find), on an annotation (delete, properties, flatten;
 * a right-click selects it first) or on the page (select all, rotate,
 * bookmark). Also opens with Shift+F10 and the Menu key.
 */
export function PageContextMenu({
  docId,
  render,
  commands,
  docs,
  children
}: {
  docId: string
  render: RenderService
  commands: CommandBus
  docs: DocumentController
  children: React.ReactNode
}): React.JSX.Element {
  const [target, setTarget] = useState<PageTarget>({ kind: 'page', page: 0 })

  const onContextMenu = (e: React.MouseEvent): void => {
    const el = e.target instanceof Element ? e.target : null
    const slot = el?.closest<HTMLElement>('[data-testid="page-slot"]')
    const page = slot ? Number(slot.dataset['page']) : (views.get(docId)?.page ?? 0)
    const hit = annotationHitTests.get(docId)?.(e.clientX, e.clientY) ?? null
    if (hit) {
      const s = annotSelection.get()
      if (!(s.docId === docId && s.page === hit.page && s.ids.includes(hit.annot.id)))
        annotSelection.select(docId, hit.page, hit.annot.id)
      setTarget({ kind: 'annot', page: hit.page })
      return
    }
    if (useSelection.getState().docId === docId && selection.hasText()) {
      setTarget({ kind: 'text', page, text: '' })
      // The text, for "Find …" (loaded pages only; that's all a selection shows).
      void selectedText(render).then((t) => {
        if (t) setTarget({ kind: 'text', page, text: t })
      })
      return
    }
    setTarget({ kind: 'page', page })
  }

  const mark = (type: MarkupType, tool: 'highlight' | 'underline' | 'strikeout') => () => {
    void markupSelection(render, commands, docId, type, tool, true)
  }
  const rotate = (delta: 90 | -90) => () => {
    void commands.run(docId, { kind: 'rotatePages', pages: [target.page], delta })
  }
  const pageCount = views.get(docId)?.sizes.length ?? 0

  return (
    <ContextMenu>
      <ContextMenuTrigger asChild onContextMenu={onContextMenu}>
        {children}
      </ContextMenuTrigger>
      <ContextMenuContent data-testid="page-context-menu">
        {target.kind === 'text' && (
          <>
            <ContextMenuItem onSelect={() => void copySelection(render)}>
              Copy <ContextMenuShortcut>{ctrl}C</ContextMenuShortcut>
            </ContextMenuItem>
            <ContextMenuItem onSelect={() => void selectAll(render, docId, pageCount)}>
              Select All <ContextMenuShortcut>{ctrl}A</ContextMenuShortcut>
            </ContextMenuItem>
            <ContextMenuSeparator />
            <ContextMenuItem onSelect={mark('Highlight', 'highlight')}>Highlight</ContextMenuItem>
            <ContextMenuItem onSelect={mark('Underline', 'underline')}>Underline</ContextMenuItem>
            <ContextMenuItem onSelect={mark('StrikeOut', 'strikeout')}>Strikethrough</ContextMenuItem>
            <ContextMenuSeparator />
            <ContextMenuItem
              disabled={!target.text.trim()}
              onSelect={() => {
                const q = target.text.replace(/\s+/g, ' ').trim().slice(0, 200)
                void search.start(render, docId, q, {})
                search.openBar(docId)
              }}
            >
              {target.text.trim() ? `Find “${short(target.text)}”` : 'Find the selection'}
            </ContextMenuItem>
          </>
        )}
        {target.kind === 'annot' && (
          <>
            <ContextMenuItem onSelect={() => void annotClipboard.copy(render.host, docId)}>
              Copy <ContextMenuShortcut>{ctrl}C</ContextMenuShortcut>
            </ContextMenuItem>
            <ContextMenuItem onSelect={() => void annotClipboard.cut(render.host, commands, docId)}>
              Cut <ContextMenuShortcut>{ctrl}X</ContextMenuShortcut>
            </ContextMenuItem>
            <ContextMenuSeparator />
            <ContextMenuItem
              onSelect={() => {
                deleteSelectedAnnotations(commands, docId)
              }}
            >
              Delete <ContextMenuShortcut>Del</ContextMenuShortcut>
            </ContextMenuItem>
            <ContextMenuItem
              onSelect={() => {
                modes.set(docId, 'comment')
              }}
            >
              Properties…
            </ContextMenuItem>
            <ContextMenuItem
              onSelect={() => void flattenAnnotations(render.host, docs, commands, docId, 'selected')}
            >
              Flatten into the Page
            </ContextMenuItem>
          </>
        )}
        {target.kind === 'page' && (
          <>
            <ContextMenuItem
              disabled={!annotClipboard.has()}
              title={annotClipboard.has() ? undefined : 'Copy annotations first'}
              onSelect={() => {
                // Onto the page that was right-clicked.
                navigation.goTo(docId, target.page)
                void annotClipboard.paste(commands, docId)
              }}
            >
              Paste Annotations <ContextMenuShortcut>{ctrl}V</ContextMenuShortcut>
            </ContextMenuItem>
            <ContextMenuSeparator />
            <ContextMenuItem onSelect={() => void selectAll(render, docId, pageCount)}>
              Select All <ContextMenuShortcut>{ctrl}A</ContextMenuShortcut>
            </ContextMenuItem>
            <ContextMenuSeparator />
            <ContextMenuItem onSelect={rotate(90)}>Rotate Page Right</ContextMenuItem>
            <ContextMenuItem onSelect={rotate(-90)}>Rotate Page Left</ContextMenuItem>
            <ContextMenuItem onSelect={() => void addBookmarkHere(render, commands, docId)}>
              Add Bookmark Here
            </ContextMenuItem>
          </>
        )}
      </ContextMenuContent>
    </ContextMenu>
  )
}

/**
 * A page's right-click menu in the sidebar thumbnails and the organizer
 * (M21): the page actions, on the organizer's selection or on that page
 * (made current first).
 */
export function PagesContextMenu({
  docId,
  commands,
  children,
  testId
}: {
  docId: string
  commands: CommandBus
  children: React.ReactNode
  testId: string
}): React.JSX.Element {
  const onContextMenu = (e: React.MouseEvent): void => {
    const el = e.target instanceof Element ? e.target.closest<HTMLElement>('[data-page]') : null
    const page = el ? Number(el.dataset['page']) : NaN
    if (!Number.isFinite(page)) return
    if (organizer.isOpen(docId)) {
      if (!organizer.selected(docId).includes(page)) organizer.select(docId, [page])
    } else navigation.goTo(docId, page)
  }
  return (
    <ContextMenu>
      <ContextMenuTrigger asChild onContextMenu={onContextMenu}>
        {children}
      </ContextMenuTrigger>
      <ContextMenuContent data-testid={testId}>
        <ContextMenuItem onSelect={() => void pageActions.rotatePages(commands, docId, 90)}>
          Rotate Right
        </ContextMenuItem>
        <ContextMenuItem onSelect={() => void pageActions.rotatePages(commands, docId, -90)}>
          Rotate Left
        </ContextMenuItem>
        <ContextMenuItem onSelect={() => void pageActions.duplicatePages(commands, docId)}>
          Duplicate
        </ContextMenuItem>
        <ContextMenuSeparator />
        <ContextMenuItem
          onSelect={() => {
            organizer.openDialog('extract', docId)
          }}
        >
          Extract…
        </ContextMenuItem>
        <ContextMenuItem
          onSelect={() => {
            organizer.openDialog('insertBlank', docId)
          }}
        >
          Insert Blank Pages…
        </ContextMenuItem>
        <ContextMenuSeparator />
        <ContextMenuItem onSelect={() => void pageActions.deletePages(commands, docId)}>
          Delete <ContextMenuShortcut>Del</ContextMenuShortcut>
        </ContextMenuItem>
      </ContextMenuContent>
    </ContextMenu>
  )
}

/** A tab's right-click menu (M21): close, close the others, show the file, copy its path. */
export function TabContextMenu({
  tab,
  tabs,
  unsaved,
  children
}: {
  tab: Tab
  tabs: readonly Tab[]
  unsaved: UnsavedGuard
  children: React.ReactNode
}): React.JSX.Element {
  const others = tabs.filter((t) => t.id !== tab.id)
  return (
    <ContextMenu>
      <ContextMenuTrigger asChild>{children}</ContextMenuTrigger>
      <ContextMenuContent data-testid="tab-context-menu">
        <ContextMenuItem onSelect={() => void unsaved.closeTab(tab.id)}>
          Close <ContextMenuShortcut>{ctrl}W</ContextMenuShortcut>
        </ContextMenuItem>
        <ContextMenuItem
          disabled={others.length === 0}
          onSelect={() => {
            void (async () => {
              // One at a time: each may ask about unsaved changes.
              for (const t of others) await unsaved.closeTab(t.id)
            })()
          }}
        >
          Close Others
        </ContextMenuItem>
        <ContextMenuSeparator />
        <ContextMenuItem
          disabled={tab.untitled}
          title={tab.untitled ? 'Not saved to a file yet' : undefined}
          onSelect={() => void window.papertidy.files.reveal(tab.handle.id)}
        >
          {window.papertidy.platform === 'darwin' ? 'Show in Finder' : 'Show in Folder'}
        </ContextMenuItem>
        <ContextMenuItem
          disabled={tab.untitled}
          onSelect={() =>
            void window.papertidy.clipboard.writeText(tab.handle.path).then(
              () => toast.message('Path copied'),
              () => toast.error('Couldn’t copy to the clipboard.')
            )
          }
        >
          Copy Path
        </ContextMenuItem>
      </ContextMenuContent>
    </ContextMenu>
  )
}
