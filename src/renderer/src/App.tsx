import { useEffect, useRef, useState } from 'react'
import { FileText, FolderOpen, Lock, Pin, PinOff, TriangleAlert, X } from 'lucide-react'
import { toast, Toaster } from 'sonner'
import type { RecentFile } from '@shared/ipc'
import { Button } from '@/components/ui/button'
import { cn } from '@/lib/utils'
import { ErrorBoundary } from './components/ErrorBoundary'
import { PasswordDialog } from './components/PasswordDialog'
import { RecoveryDialog } from './components/RecoveryDialog'
import { PreferencesDialog } from './components/PreferencesDialog'
import * as pageActions from './viewer/organizer/actions'
import { organizer } from './viewer/core/organizer-store'
import { PageDialogs } from './viewer/organizer/PageDialogs'
import { MergeDialog, mergeDialog } from './viewer/organizer/MergeDialog'
import { formUi, useFormUi } from './viewer/forms/form-store'
import { tabFrom } from './viewer/forms/navigation'
import {
  exportFormData,
  flattenForm,
  importFormData,
  resetForm as resetFormAction
} from './viewer/forms/actions'
import { useSettings } from './state/settings'
import type { RenderService } from './viewer/render-service'
import { ExternalLinkDialog } from './viewer/ExternalLinkDialog'
import { PresentationMode } from './viewer/PresentationMode'
import { views } from './viewer/view-store'
import { copySelection, selectAll, selection } from './viewer/selection/selection'
import { search } from './viewer/search/search'
import { exportText } from './viewer/export-text'

import { ui } from './viewer/ui-store'
import { navigation, zoomActions } from './viewer/view-actions'
import { ViewerPane } from './viewer/ViewerPane'
import {
  deleteSelectedAnnotations,
  exportXfdf,
  flattenAnnotations,
  importXfdf,
  nudgeSelectedAnnotations
} from './viewer/annotations/actions'
import { annotSelection } from './viewer/annotations/annotation-store'
import { flattenSignatures } from './viewer/sign/flatten'
import { DecorationDialogs } from './viewer/decorations/DecorationDialogs'
import { decorationDialog, removeDecorations } from './viewer/decorations/decoration-actions'
import { toolForKey } from './viewer/annotations/CommentToolbar'
import { tools } from './viewer/annotations/tool-store'
import type { CommandBus } from './state/commands'
import type { SaveController } from './state/save'
import { certSign } from './viewer/certsign/cert-sign'
import { SignDialog } from './viewer/certsign/SignDialog'
import { redactDialogs } from './viewer/redact/apply'
import { RedactDialogs } from './viewer/redact/RedactDialogs'
import { OcrDialogs } from './ocr/OcrDialog'
import { OptimizeDialogs } from './viewer/optimize/OptimizeDialogs'
import { optimizeDialogs } from './viewer/optimize/optimize'
import { PropertiesDialogs, propertiesDialog } from './viewer/properties/PropertiesDialog'
import { SecurityDialogs } from './viewer/properties/SecurityDialog'
import { securityDialog } from './viewer/properties/security'
import { CreateDialogs } from './viewer/convert/CreateDialogs'
import { ExportImagesDialogs } from './viewer/convert/ExportImagesDialog'
import { exportEmbeddedImages, exportImagesDialog } from './viewer/convert/export-images'
import { exportDocument } from './viewer/convert/export-document'
import { ConvertDialogs } from './viewer/convert/ConvertDialogs'
import { convertDialog, officeToPdf } from './viewer/convert/html-office'
import { chooseImages, createDialogs, pasteImagePage } from './viewer/convert/create'
import { ocrDialogs } from './ocr/run-ocr'
import { CompareDialog } from './viewer/compare/CompareDialog'
import { CompareView } from './viewer/compare/CompareView'
import { compare } from './viewer/compare/compare-store'
import { compareWithSaved } from './viewer/compare/run-compare'
import { addBookmarkHere } from './viewer/structure/bookmark-actions'
import { headingsDialog } from './viewer/structure/headings-store'
import { HeadingBookmarksDialog } from './viewer/structure/HeadingBookmarksDialog'
import { chooseAttachments } from './viewer/structure/attachment-actions'
import { ConfirmDialog } from '@/components/confirm'
import { PrintDialog } from './viewer/print/PrintDialog'
import { ActionsDialog, actionsDialog } from './viewer/batch/ActionsDialog'
import { RunActionDialog } from './viewer/batch/RunActionDialog'
import { CommandPalette, commandPalette } from './components/CommandPalette'
import { installEscapeToView, modes } from './viewer/mode-store'
import { split, useSplit } from './state/split'
import { installFocusRegions } from './focus-regions'
import { annotClipboard } from './viewer/annotations/clipboard'
import { TabContextMenu } from './viewer/context/menus'
import { ShortcutsDialog, shortcutsDialog } from './components/ShortcutsDialog'
import { runDialog } from './viewer/batch/run-batch'
import { WatchFolderDialog } from './viewer/batch/WatchFolderDialog'
import { watchFolder } from './viewer/batch/watch'
import { printDialog } from './viewer/print/run-print'
import type { RecoveryAutosaver } from './state/recovery'
import type { UnsavedGuard } from './state/unsaved'
import { useEditState } from './state/edits'
import { useDocuments, type DocumentController, type Tab } from './state/documents'

/** Text fields keep their own copy / select-all behaviour. */
function isEditable(el: Element | null): el is HTMLInputElement | HTMLTextAreaElement {
  return el instanceof HTMLInputElement || el instanceof HTMLTextAreaElement
}

interface Props {
  readonly render: RenderService
  readonly docs: DocumentController
  readonly commands: CommandBus
  readonly saves: SaveController
  readonly unsaved: UnsavedGuard
  readonly autosaver: RecoveryAutosaver
}

export function App({ render, docs, commands, saves, unsaved, autosaver }: Props): React.JSX.Element {
  const tabs = useDocuments((s) => s.tabs)
  const activeId = useDocuments((s) => s.activeId)
  const active = tabs.find((t) => t.id === activeId) ?? null
  const [dragging, setDragging] = useState(false)
  const [prefsOpen, setPrefsOpen] = useState(false)
  const settings = useSettings((s) => s.settings)
  const panes = useSplit((s) => s.panes)

  // Files from main (menu, argv, second instance, open-file) and menu commands.
  useEffect(() => {
    const offOpen = window.papertidy.files.onOpenRequested((files) => void docs.open(files))
    const offMenu = window.papertidy.onMenuCommand((cmd) => {
      const active = useDocuments.getState().activeId
      switch (cmd) {
        case 'closeTab':
          if (active) void unsaved.closeTab(active)
          break
        case 'nextTab':
        case 'prevTab':
          docs.cycle(cmd === 'nextTab' ? 1 : -1)
          break
        case 'moveTabLeft':
        case 'moveTabRight':
          docs.moveActive(cmd === 'moveTabRight' ? 1 : -1)
          break
        case 'toggleSplit':
          split.toggle()
          break
        case 'zoomIn':
          if (active) zoomActions.zoomIn(active)
          break
        case 'zoomOut':
          if (active) zoomActions.zoomOut(active)
          break
        case 'zoomActual':
          if (active) zoomActions.actualSize(active)
          break
        case 'zoomFitWidth':
          if (active) zoomActions.fitWidth(active)
          break
        case 'zoomFitPage':
          if (active) zoomActions.fitPage(active)
          break
        case 'viewBack':
          if (active) navigation.back(active)
          break
        case 'viewForward':
          if (active) navigation.forward(active)
          break
        case 'toggleSidebar':
          ui.toggleSidebar()
          break
        case 'toggleNight':
          ui.toggleNight()
          break
        case 'presentation':
          if (active && views.get(active)) ui.present(active)
          break
        case 'selectAll':
          if (isEditable(document.activeElement)) (document.activeElement as HTMLInputElement).select()
          else if (active && organizer.isOpen(active))
            organizer.selectAll(active, views.get(active)?.sizes.length ?? 0)
          else if (active && views.get(active))
            void selectAll(render, active, views.get(active)?.sizes.length ?? 0)
          break
        case 'find':
          if (active && views.get(active)) search.openBar(active)
          break
        case 'findNext':
        case 'findPrev':
          search.next(cmd === 'findNext' ? 1 : -1)
          break
        case 'exportXfdf': {
          const tab = useDocuments.getState().tabs.find((t) => t.id === active)
          if (tab?.status.kind === 'ready') void exportXfdf(render.host, tab.id, tab.handle.name)
          break
        }
        case 'importXfdf':
          if (active) void importXfdf(commands, active)
          break
        case 'flattenAll':
        case 'flattenSelected':
          if (active)
            void flattenAnnotations(
              render.host,
              docs,
              commands,
              active,
              cmd === 'flattenAll' ? 'all' : 'selected'
            )
          break
        case 'preferences':
          setPrefsOpen(true)
          break
        case 'toggleCommentToolbar':
          if (active && views.get(active)) modes.toggle(active, 'comment')
          break
        case 'toggleFillSign':
          if (active && views.get(active)) modes.toggle(active, 'fill')
          break
        case 'toggleRedact':
          if (active && views.get(active)) modes.toggle(active, 'protect')
          break
        case 'applyRedactions':
        case 'sanitizeDocument':
          if (active && views.get(active))
            redactDialogs.open(active, cmd === 'applyRedactions' ? 'apply' : 'sanitize')
          break
        case 'recognizeText':
          if (active && views.get(active)) ocrDialogs.open(active)
          break
        case 'optimizeDocument':
          if (active && views.get(active)) optimizeDialogs.open(active)
          break
        case 'documentProperties':
          if (active && views.get(active)) propertiesDialog.open(active)
          break
        case 'exportPageImages':
          if (active && views.get(active)) exportImagesDialog.open(active)
          break
        case 'exportEmbeddedImages':
          if (active && views.get(active)) void exportEmbeddedImages(render.host, docs, active)
          break
        case 'htmlToPdf':
          convertDialog.open('file')
          break
        case 'urlToPdf':
          convertDialog.open('url')
          break
        case 'officeToPdf':
          void officeToPdf(docs)
          break
        case 'addBookmark':
          if (active && views.get(active)) void addBookmarkHere(render, commands, active)
          break
        case 'actions':
          actionsDialog.open()
          break
        case 'runAction':
          runDialog.open()
          break
        case 'watchFolder':
          watchFolder.open()
          break
        case 'commandPalette':
          void commandPalette.open()
          break
        case 'shortcuts':
          shortcutsDialog.open()
          break
        case 'print':
          if (active && views.get(active)) printDialog.open(active)
          break
        case 'addAttachment':
          if (active && views.get(active)) void chooseAttachments(commands, active)
          break
        case 'bookmarksFromHeadings':
          if (active && views.get(active)) headingsDialog.open(active)
          break
        case 'compareDocuments':
          compare.openDialog(active && views.get(active) ? active : null)
          break
        case 'compareWithSaved':
          if (active && views.get(active)) void compareWithSaved(render.host, render, docs, active)
          break
        case 'newDocument':
          createDialogs.openNewDocument()
          break
        case 'imagesToPdf':
          void chooseImages()
          break
        case 'pasteImagePage':
          void pasteImagePage(render.host, docs, commands, active && views.get(active) ? active : null)
          break
        case 'documentSecurity':
          if (active && views.get(active)) securityDialog.open(active)
          break
        case 'toggleEditContent':
          if (active && views.get(active)) modes.toggle(active, 'edit')
          break
        case 'addWatermark':
          if (active && views.get(active)) decorationDialog.open('watermark', active)
          break
        case 'addHeaderFooter':
        case 'addPageNumbers':
          if (active && views.get(active))
            decorationDialog.open(cmd === 'addPageNumbers' ? 'pageNumbers' : 'headerFooter', active)
          break
        case 'addBackground':
          if (active && views.get(active)) decorationDialog.open('background', active)
          break
        case 'addBates':
          if (active && views.get(active)) decorationDialog.open('bates', active)
          break
        case 'removeBates':
          if (active && views.get(active))
            void removeDecorations(render.host, docs, commands, active, 'Bates')
          break
        case 'removeBackgrounds':
          if (active && views.get(active))
            void removeDecorations(render.host, docs, commands, active, 'Background')
          break
        case 'removeHeaderFooter':
          if (active && views.get(active))
            void removeDecorations(render.host, docs, commands, active, 'HeaderFooter')
          break
        case 'removeWatermarks':
          if (active && views.get(active))
            void removeDecorations(render.host, docs, commands, active, 'Watermark')
          break
        case 'deleteSelection':
          if (active && !isEditable(document.activeElement)) {
            if (organizer.isOpen(active)) void pageActions.deletePages(commands, active)
            else deleteSelectedAnnotations(commands, active)
          }
          break
        case 'undo':
        case 'redo':
          // A focused text field undoes its own typing (main handles that).
          if (active && !isEditable(document.activeElement)) void commands[cmd](active)
          break
        case 'save':
          if (active) void saves.save(active)
          break
        case 'saveAs':
        case 'saveCopy':
          if (active) void saves.saveAs(active, cmd)
          break
        case 'rotatePageRight':
        case 'rotatePageLeft':
          // The organizer's selection, or the current page.
          if (active && views.get(active))
            void pageActions.rotatePages(commands, active, cmd === 'rotatePageRight' ? 90 : -90)
          break
        case 'organizePages':
          if (active && views.get(active)) modes.toggle(active, 'organize', views.get(active)?.page ?? 0)
          break
        case 'insertBlankPages':
        case 'movePages':
          if (active && views.get(active))
            organizer.openDialog(cmd === 'movePages' ? 'move' : 'insertBlank', active)
          break
        case 'prepareForm':
          if (active && views.get(active)) modes.prepareForm(active)
          break
        case 'importFormData':
          if (active && views.get(active)) void importFormData(render.host, commands, active)
          break
        case 'exportFormData': {
          const tab = useDocuments.getState().tabs.find((t) => t.id === active)
          if (tab?.status.kind === 'ready') void exportFormData(render.host, tab.id, tab.handle.name)
          break
        }
        case 'resetForm':
          if (active && views.get(active)) void resetFormAction(commands, active)
          break
        case 'flattenForm':
          if (active && views.get(active)) void flattenForm(render.host, docs, commands, active)
          break
        case 'flattenSignatures':
          if (active && views.get(active)) void flattenSignatures(render.host, docs, commands, active)
          break
        case 'signWithCertificate':
          if (active && views.get(active)) certSign.draw(active)
          break
        case 'toggleFieldHighlight':
          formUi.toggleHighlight()
          break
        case 'pageLabels':
          if (active && views.get(active)) organizer.openDialog('labels', active)
          break
        case 'resizePagesDialog':
        case 'nUp':
          if (active && views.get(active)) organizer.openDialog(cmd === 'nUp' ? 'nup' : 'resize', active)
          break
        case 'cropPages':
          if (active && views.get(active)) organizer.openCropDialog(active)
          break
        case 'mergeFiles':
          mergeDialog.open()
          break
        case 'extractPages':
        case 'splitDocument':
          if (active && views.get(active))
            organizer.openDialog(cmd === 'extractPages' ? 'extract' : 'split', active)
          break
        case 'insertFromFile':
          if (active && views.get(active)) void pageActions.insertFromFile(render.host, active)
          break
        case 'deletePages':
          if (active && views.get(active)) void pageActions.deletePages(commands, active)
          break
        case 'duplicatePages':
          if (active && views.get(active)) void pageActions.duplicatePages(commands, active)
          break
        case 'exportTxt': {
          const tab = useDocuments.getState().tabs.find((t) => t.id === active)
          if (tab?.status.kind === 'ready') {
            void exportText(
              render,
              tab.id,
              tab.handle.name,
              tab.status.info.title,
              views.get(tab.id)?.sizes.length ?? tab.status.info.pageCount,
              'txt'
            )
          }
          break
        }
        case 'exportMd':
        case 'exportHtml':
        case 'exportDocx':
          if (active && views.get(active))
            void exportDocument(
              render.host,
              docs,
              active,
              cmd === 'exportMd' ? 'md' : cmd === 'exportHtml' ? 'html' : 'docx'
            )
          break
      }
    })
    void window.papertidy.files.takePending().then((files) => docs.open(files))
    // Edit > Copy and Ctrl+C fire a DOM copy event; copy the PDF selection
    // unless the user is copying from a text field.
    // Copy: the selected text, else the selected annotations (M21). Cut and
    // paste act on annotations; a text field keeps its own.
    const annotsSelected = (): string | null => {
      const id = useDocuments.getState().activeId
      const sel = annotSelection.get()
      return id && sel.docId === id && sel.ids.length > 0 ? id : null
    }
    const onCopy = (e: ClipboardEvent): void => {
      if (isEditable(document.activeElement)) return
      if (selection.hasText()) {
        e.preventDefault()
        void copySelection(render)
        return
      }
      const id = annotsSelected()
      if (!id) return
      e.preventDefault()
      void annotClipboard.copy(render.host, id)
    }
    const onCut = (e: ClipboardEvent): void => {
      const id = annotsSelected()
      if (isEditable(document.activeElement) || !id) return
      e.preventDefault()
      void annotClipboard.cut(render.host, commands, id)
    }
    const onPaste = (e: ClipboardEvent): void => {
      const id = useDocuments.getState().activeId
      if (isEditable(document.activeElement) || !id || !views.get(id) || !annotClipboard.has()) return
      e.preventDefault()
      void annotClipboard.paste(commands, id)
    }
    document.addEventListener('copy', onCopy)
    document.addEventListener('cut', onCut)
    document.addEventListener('paste', onPaste)
    // Windows/Linux: Ctrl+Z, Ctrl+Y and Ctrl+Shift+Z come here (the menu only
    // displays them), so text fields keep their native undo. macOS uses the menu.
    const onKeyDown = (e: KeyboardEvent): void => {
      // The comparison (M15) covers the document: its keys aren't the document's.
      if (compare.isOpen()) return
      const target = e.target instanceof Element ? e.target : null
      // Tab while a field's page re-renders (the focus is briefly nowhere): go on from that field (M6).
      const field = useFormUi.getState().focus
      if (
        e.key === 'Tab' &&
        field &&
        (target === null || target === document.body) &&
        !e.ctrlKey &&
        !e.altKey
      ) {
        e.preventDefault()
        void tabFrom(render.host, field, e.shiftKey ? -1 : 1)
        return
      }
      // Selected annotations (M4): Delete / Backspace removes them, Escape deselects.
      if (!e.ctrlKey && !e.altKey && !e.metaKey && !isEditable(target)) {
        const id = useDocuments.getState().activeId
        if ((e.key === 'Delete' || e.key === 'Backspace') && id && deleteSelectedAnnotations(commands, id)) {
          e.preventDefault()
          return
        }
        const arrows: Record<string, [number, number]> = {
          ArrowLeft: [-1, 0],
          ArrowRight: [1, 0],
          ArrowUp: [0, -1],
          ArrowDown: [0, 1]
        }
        const arrow = arrows[e.key]
        const step = e.shiftKey ? 10 : 1
        if (arrow && id && nudgeSelectedAnnotations(render, commands, id, arrow[0] * step, arrow[1] * step)) {
          e.preventDefault()
          return
        }
        if (e.key === 'Escape' && annotSelection.get().ids.length > 0) {
          annotSelection.clear()
          return
        }
        if (e.key === 'Escape' && tools.get().tool !== 'select') {
          tools.setTool('select')
          return
        }
        // Tool keys (V, H, U, …) while the Comment toolbar is open.
        const toolKey = toolForKey(e.key, useSettings.getState().settings?.shortcuts)
        if (toolKey && !e.shiftKey && tools.get().toolbarOpen) {
          tools.setTool(toolKey)
          return
        }
      }
      if (window.papertidy.platform === 'darwin' || !e.ctrlKey || e.altKey || e.metaKey) return
      if (isEditable(e.target instanceof Element ? e.target : null)) return
      const key = e.key.toLowerCase()
      const redo = key === 'y' || (key === 'z' && e.shiftKey)
      if (key !== 'z' && !redo) return
      e.preventDefault()
      const id = useDocuments.getState().activeId
      if (id) void (redo ? commands.redo(id) : commands.undo(id))
    }
    window.addEventListener('keydown', onKeyDown)
    const offEscape = installEscapeToView(() => useDocuments.getState().activeId)
    const offSplit = split.follow()
    const offRegions = installFocusRegions()
    return () => {
      offEscape()
      offSplit()
      offRegions()
      offOpen()
      offMenu()
      document.removeEventListener('copy', onCopy)
      document.removeEventListener('cut', onCut)
      document.removeEventListener('paste', onPaste)
      window.removeEventListener('keydown', onKeyDown)
    }
  }, [docs, render, commands, saves, unsaved])

  async function onDrop(e: React.DragEvent): Promise<void> {
    e.preventDefault()
    setDragging(false)
    for (const file of Array.from(e.dataTransfer.files)) {
      const handle = await window.papertidy.files.grantDropped(file)
      if (handle) await docs.open([handle])
      else toast.error(`Can't open “${file.name}”`, { description: 'Only PDF files can be opened.' })
    }
  }

  return (
    <div
      className="flex h-screen flex-col bg-background text-foreground"
      onDragOver={(e) => {
        e.preventDefault()
        // Files to open, not a tab being moved.
        if (e.dataTransfer.types.includes('Files')) setDragging(true)
      }}
      onDragLeave={(e) => {
        if (e.currentTarget === e.target) setDragging(false)
      }}
      onDrop={(e) => void onDrop(e)}
    >
      {tabs.length > 0 && <TabBar tabs={tabs} activeId={activeId} docs={docs} unsaved={unsaved} />}
      <main className="relative min-h-0 flex-1">
        {active && panes ? (
          <SplitPanes
            panes={panes}
            activeId={active.id}
            pane={(tab, inactive) => (
              <GuardedPane
                tab={tab}
                inactive={inactive}
                render={render}
                docs={docs}
                unsaved={unsaved}
                commands={commands}
              />
            )}
            tabs={tabs}
            docs={docs}
          />
        ) : active ? (
          <GuardedPane tab={active} render={render} docs={docs} unsaved={unsaved} commands={commands} />
        ) : (
          <Welcome docs={docs} />
        )}
        {dragging && (
          <div className="pointer-events-none absolute inset-0 grid place-items-center border-4 border-dashed border-ring bg-background/70 text-lg font-medium">
            Drop PDFs to open
          </div>
        )}
      </main>
      <ExternalLinkDialog />
      <RecoveryDialog docs={docs} autosaver={autosaver} />
      <DecorationDialogs render={render} docs={docs} commands={commands} />
      <SignDialog saves={saves} />
      <RedactDialogs render={render} docs={docs} commands={commands} saves={saves} />
      <OcrDialogs host={render.host} docs={docs} commands={commands} />
      <OptimizeDialogs render={render} docs={docs} commands={commands} saves={saves} />
      <PropertiesDialogs render={render} docs={docs} commands={commands} />
      <SecurityDialogs render={render} docs={docs} commands={commands} />
      <CreateDialogs host={render.host} docs={docs} />
      <ExportImagesDialogs host={render.host} docs={docs} />
      <ConvertDialogs docs={docs} />
      {prefsOpen && settings && (
        <PreferencesDialog
          settings={settings}
          onClose={() => {
            setPrefsOpen(false)
          }}
        />
      )}
      <PageDialogs commands={commands} host={render.host} docs={docs} />
      <MergeDialog
        host={render.host}
        docs={docs}
        activeId={active?.status.kind === 'ready' ? active.id : null}
      />
      <PresentationMode render={render} />
      <CompareDialog render={render} docs={docs} />
      <HeadingBookmarksDialog render={render} docs={docs} commands={commands} />
      <ConfirmDialog />
      <PrintDialog render={render} docs={docs} />
      <RunActionDialog host={render.host} />
      <WatchFolderDialog host={render.host} />
      <ActionsDialog />
      <CommandPalette />
      <ShortcutsDialog />
      <CompareView render={render} docs={docs} />
      <Toaster richColors closeButton position="bottom-right" />
    </div>
  )
}

function TabBar({
  tabs,
  activeId,
  docs,
  unsaved
}: {
  tabs: readonly Tab[]
  activeId: string | null
  docs: DocumentController
  unsaved: UnsavedGuard
}): React.JSX.Element {
  // Where a dragged tab would land (M19): before this index.
  const [dropAt, setDropAt] = useState<number | null>(null)
  const over = (e: React.DragEvent, i: number): void => {
    if (!e.dataTransfer.types.includes(TAB_DRAG)) return
    e.preventDefault()
    e.stopPropagation()
    const r = e.currentTarget.getBoundingClientRect()
    setDropAt(e.clientX < r.left + r.width / 2 ? i : i + 1)
  }
  const drop = (e: React.DragEvent): void => {
    const id = e.dataTransfer.getData(TAB_DRAG)
    if (!id) return
    e.preventDefault()
    e.stopPropagation()
    const from = tabs.findIndex((t) => t.id === id)
    if (dropAt !== null && from >= 0) docs.move(id, dropAt > from ? dropAt - 1 : dropAt)
    setDropAt(null)
  }
  return (
    <nav
      className="flex h-10 shrink-0 items-end gap-1 overflow-x-auto border-b bg-muted px-2"
      role="tablist"
      aria-label="Open documents"
      onKeyDown={(e) => {
        // One tab stop; arrows, Home and End move between tabs (and open them).
        const at = tabs.findIndex((t) => t.id === activeId)
        if (
          e.key === 'Delete' &&
          activeId &&
          e.target instanceof HTMLElement &&
          e.target.getAttribute('role') === 'tab'
        ) {
          e.preventDefault()
          void unsaved.closeTab(activeId)
          return
        }
        const to =
          e.key === 'ArrowRight'
            ? at + 1
            : e.key === 'ArrowLeft'
              ? at - 1
              : e.key === 'Home'
                ? 0
                : e.key === 'End'
                  ? tabs.length - 1
                  : null
        if (to === null || !(e.target instanceof HTMLElement) || e.target.getAttribute('role') !== 'tab')
          return
        const next = tabs[(to + tabs.length) % tabs.length]
        if (!next) return
        e.preventDefault()
        docs.activate(next.id)
        requestAnimationFrame(() => {
          document.querySelector<HTMLElement>(`[role="tab"][data-doc-id="${next.id}"]`)?.focus()
        })
      }}
      onDragLeave={(e) => {
        if (e.currentTarget === e.target) setDropAt(null)
      }}
      onDrop={drop}
    >
      {tabs.map((t, i) => (
        <TabContextMenu key={t.id} tab={t} tabs={tabs} unsaved={unsaved}>
          <div
            draggable
            onDragStart={(e) => {
              e.dataTransfer.setData(TAB_DRAG, t.id)
              e.dataTransfer.effectAllowed = 'move'
            }}
            onDragOver={(e) => {
              over(e, i)
            }}
            onDragEnd={() => {
              setDropAt(null)
            }}
            className={cn(
              'group flex h-8 max-w-56 shrink-0 items-center rounded-t-md border border-b-0 text-sm',
              dropAt === i && 'shadow-[inset_3px_0_0_var(--color-ring)]',
              dropAt === i + 1 && i === tabs.length - 1 && 'shadow-[inset_-3px_0_0_var(--color-ring)]',
              t.id === activeId ? 'bg-background' : 'bg-muted text-muted-foreground hover:bg-background/60'
            )}
          >
            {/* The tab itself; its close button sits beside it, not inside (one control each). */}
            <div
              role="tab"
              data-testid="tab"
              data-doc-id={t.id}
              aria-selected={t.id === activeId}
              tabIndex={t.id === activeId ? 0 : -1}
              title={t.untitled ? `${t.handle.name} (not saved yet)` : t.handle.path}
              className="flex h-full min-w-0 cursor-default items-center gap-2 rounded-t-md pr-1 pl-3 outline-none focus-visible:ring-2 focus-visible:ring-ring"
              onMouseDown={(e) => {
                if (e.button === 1) void unsaved.closeTab(t.id)
                else docs.activate(t.id)
              }}
            >
              {t.status.kind === 'password' ? (
                <Lock className="size-3.5 shrink-0" aria-label="Locked" />
              ) : t.status.kind === 'error' ? (
                <TriangleAlert className="size-3.5 shrink-0 text-destructive" aria-label="Error" />
              ) : (
                <FileText className="size-3.5 shrink-0" aria-hidden />
              )}
              <span className={cn('truncate', t.untitled && 'italic')}>{t.handle.name}</span>
              <DirtyDot tabId={t.id} ready={t.status.kind === 'ready'} />
            </div>
            {/* A mouse target: keyboards close the focused tab with Delete (or Ctrl/Cmd+W), and a
              tablist may only hold tabs. */}
            <button
              type="button"
              tabIndex={-1}
              aria-hidden
              className="mr-2 rounded p-0.5 opacity-60 hover:bg-accent hover:opacity-100 focus-visible:opacity-100 focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none"
              aria-label={`Close ${t.handle.name}`}
              onMouseDown={(e) => {
                e.stopPropagation()
              }}
              onClick={() => {
                void unsaved.closeTab(t.id)
              }}
            >
              <X className="size-3.5" />
            </button>
          </div>
        </TabContextMenu>
      ))}
    </nav>
  )
}

/** The drag data type of a tab being moved in the tab bar. */
const TAB_DRAG = 'application/x-papertidy-tab'

/** Shown while the tab's document has unsaved changes. */
function DirtyDot({ tabId, ready }: { tabId: string; ready: boolean }): React.JSX.Element | null {
  const dirty = useEditState(tabId).dirty
  if (!ready || !dirty) return null
  return (
    <span
      data-testid="tab-dirty"
      className="size-2 shrink-0 rounded-full bg-foreground/70"
      role="img"
      aria-label="Unsaved changes"
      title="Unsaved changes"
    />
  )
}

/** A document's pane, with its own error boundary so one tab's crash doesn't take the window. */
function GuardedPane({
  tab,
  inactive = false,
  render,
  docs,
  unsaved,
  commands
}: {
  tab: Tab
  inactive?: boolean
  render: RenderService
  docs: DocumentController
  unsaved: UnsavedGuard
  commands: CommandBus
}): React.JSX.Element {
  return (
    <ErrorBoundary
      key={tab.id}
      fallback={(error, reset) => (
        <ErrorPanel
          title="This tab hit a problem"
          message={error.message}
          actions={
            <>
              <Button variant="outline" onClick={reset}>
                Try again
              </Button>
              <Button
                variant="outline"
                onClick={() => {
                  void unsaved.closeTab(tab.id)
                }}
              >
                Close tab
              </Button>
            </>
          }
        />
      )}
    >
      <DocumentPane
        tab={tab}
        inactive={inactive}
        render={render}
        docs={docs}
        unsaved={unsaved}
        commands={commands}
      />
    </ErrorBoundary>
  )
}

/** Split view (M19): two documents side by side, a divider between; a click makes a pane active. */
function SplitPanes({
  panes,
  activeId,
  pane,
  tabs,
  docs
}: {
  panes: readonly [string, string]
  activeId: string
  pane: (tab: Tab, inactive: boolean) => React.ReactNode
  tabs: readonly Tab[]
  docs: DocumentController
}): React.JSX.Element {
  const ratio = useSplit((s) => s.ratio)
  const box = useRef<HTMLDivElement>(null)
  const side = (id: string, i: number): React.JSX.Element | null => {
    const tab = tabs.find((t) => t.id === id)
    if (!tab) return null
    const on = id === activeId
    return (
      <div
        data-testid="split-pane"
        data-doc-id={id}
        data-active={on}
        aria-label={`${tab.handle.name}${on ? ' (active)' : ''}`}
        role="region"
        className={cn('min-w-0 border-t-2', on ? 'border-primary' : 'border-transparent')}
        style={i === 0 ? { width: `${ratio * 100}%` } : { flex: 1 }}
        onPointerDownCapture={() => {
          if (!on) docs.activate(id)
        }}
      >
        {pane(tab, !on)}
      </div>
    )
  }
  const drag = (e: React.PointerEvent<HTMLDivElement>): void => {
    const el = e.currentTarget
    el.setPointerCapture(e.pointerId)
    const move = (ev: PointerEvent): void => {
      const r = box.current?.getBoundingClientRect()
      if (r && r.width > 0) split.setRatio((ev.clientX - r.left) / r.width)
    }
    const up = (): void => {
      el.removeEventListener('pointermove', move)
      el.removeEventListener('pointerup', up)
    }
    el.addEventListener('pointermove', move)
    el.addEventListener('pointerup', up)
  }
  return (
    <div ref={box} className="flex h-full" data-testid="split-view">
      {side(panes[0], 0)}
      <div
        role="separator"
        aria-orientation="vertical"
        aria-label="Resize the two documents"
        aria-valuemin={20}
        aria-valuemax={80}
        aria-valuenow={Math.round(ratio * 100)}
        tabIndex={0}
        data-testid="split-divider"
        className="w-1.5 shrink-0 cursor-col-resize bg-border hover:bg-ring focus-visible:bg-ring focus-visible:outline-none"
        onPointerDown={drag}
        onKeyDown={(e) => {
          const step = e.shiftKey ? 0.1 : 0.02
          if (e.key === 'ArrowLeft') split.setRatio(ratio - step)
          else if (e.key === 'ArrowRight') split.setRatio(ratio + step)
          else if (e.key === 'Home') split.setRatio(0)
          else if (e.key === 'End') split.setRatio(1)
          else return
          e.preventDefault()
        }}
      />
      {side(panes[1], 1)}
    </div>
  )
}

function DocumentPane({
  tab,
  inactive,
  render,
  docs,
  unsaved,
  commands
}: {
  tab: Tab
  inactive: boolean
  render: RenderService
  docs: DocumentController
  unsaved: UnsavedGuard
  commands: CommandBus
}): React.JSX.Element {
  const { status } = tab
  switch (status.kind) {
    case 'loading':
      return <p className="p-8 text-sm text-muted-foreground">Opening {tab.handle.name}…</p>
    case 'password':
      return (
        <>
          <p className="p-8 text-sm text-muted-foreground">“{tab.handle.name}” is password protected.</p>
          <PasswordDialog
            key={tab.id}
            fileName={tab.handle.name}
            error={status.error}
            submitting={status.submitting}
            onSubmit={(pw) => void docs.submitPassword(tab.id, pw)}
            onCancel={() => {
              void unsaved.closeTab(tab.id)
            }}
          />
        </>
      )
    case 'error':
      return (
        <ErrorPanel
          title={`Couldn't open “${tab.handle.name}”`}
          message={status.error.message}
          actions={
            <>
              {status.canReopen && <Button onClick={() => void docs.reopen(tab.id)}>Reopen</Button>}
              <Button
                variant="outline"
                onClick={() => {
                  void unsaved.closeTab(tab.id)
                }}
              >
                Close tab
              </Button>
            </>
          }
        />
      )
    case 'ready':
      return (
        <ViewerPane
          docId={tab.id}
          inactive={inactive}
          render={render}
          commands={commands}
          onFlattenSignatures={() => void flattenSignatures(render.host, docs, commands, tab.id)}
          docs={docs}
        />
      )
  }
}

function Welcome({ docs }: { docs: DocumentController }): React.JSX.Element {
  const [recent, setRecent] = useState<readonly RecentFile[]>([])
  useEffect(() => {
    let live = true
    const load = (): void => {
      void window.papertidy.recent.list().then((l) => {
        if (live) setRecent(l)
      })
    }
    load()
    const off = window.papertidy.recent.onChanged(load)
    return () => {
      live = false
      off()
    }
  }, [])
  const open = (r: RecentFile): void => {
    void window.papertidy.files.openRecent(r.path).then((h) => {
      if (h) return docs.open([h])
      toast.error(`“${r.name}” is no longer available`)
      return undefined
    })
  }
  const pin = async (r: RecentFile, pinned: boolean): Promise<void> => {
    setRecent(await window.papertidy.recent.pin(r.path, pinned))
  }
  const menu = async (r: RecentFile): Promise<void> => {
    const choice = await window.papertidy.recent.contextMenu(r.path)
    if (choice === 'open') open(r)
    else if (choice === 'pin' || choice === 'unpin') await pin(r, choice === 'pin')
    else if (choice === 'remove') setRecent(await window.papertidy.recent.remove(r.path))
  }
  const pinned = recent.filter((r) => r.pinned)
  const others = recent.filter((r) => !r.pinned)
  const section = (title: string, list: readonly RecentFile[], testId: string): React.JSX.Element => (
    <section className="w-full" data-testid={testId} aria-label={title}>
      <h2 className="mb-2 text-sm font-medium text-muted-foreground">{title}</h2>
      <ul className="grid grid-cols-[repeat(auto-fill,minmax(9.5rem,1fr))] gap-3">
        {list.map((r) => (
          <RecentCard
            key={r.path}
            file={r}
            onOpen={() => {
              open(r)
            }}
            onPin={() => void pin(r, !r.pinned)}
            onMenu={() => void menu(r)}
          />
        ))}
      </ul>
    </section>
  )

  return (
    <div data-testid="welcome" className="flex h-full flex-col items-center gap-6 overflow-y-auto px-8 py-10">
      <div className="flex flex-col items-center gap-2">
        <FileText className="size-12 text-muted-foreground" aria-hidden />
        <h1 className="text-2xl font-semibold" data-testid="app-title">
          PaperTidy
        </h1>
        <p className="text-sm text-muted-foreground">Open a PDF, or drop one anywhere in this window.</p>
      </div>
      <Button onClick={() => void window.papertidy.files.openDialog().then((h) => docs.open(h))}>
        <FolderOpen /> Open PDF…
      </Button>
      <div className="flex w-full max-w-4xl flex-col gap-6">
        {pinned.length > 0 && section('Pinned', pinned, 'recent-pinned')}
        {others.length > 0 && section('Recent', others, 'recent-recent')}
      </div>
    </div>
  )
}

/** A recent file on the welcome screen: page 1, its name and folder, a pin (M19). */
function RecentCard({
  file,
  onOpen,
  onPin,
  onMenu
}: {
  file: RecentFile
  onOpen: () => void
  onPin: () => void
  onMenu: () => void
}): React.JSX.Element {
  const [thumb, setThumb] = useState<string | null>(null)
  useEffect(() => {
    let url: string | null = null
    let live = true
    void window.papertidy.recent.thumbnail(file.path).then((png) => {
      if (!live || !png) return
      url = URL.createObjectURL(new Blob([png], { type: 'image/png' }))
      setThumb(url)
    })
    return () => {
      live = false
      if (url) URL.revokeObjectURL(url)
    }
  }, [file.path])
  const folder = file.path.slice(0, Math.max(0, file.path.length - file.name.length - 1))
  return (
    <li
      className="group relative flex flex-col overflow-hidden rounded-md border bg-card"
      onContextMenu={(e) => {
        e.preventDefault()
        onMenu()
      }}
    >
      <button
        type="button"
        data-testid="recent-item"
        className="flex flex-col text-left outline-none hover:bg-accent focus-visible:ring-2 focus-visible:ring-ring"
        title={file.path}
        onClick={onOpen}
      >
        <span className="flex h-36 items-center justify-center overflow-hidden border-b bg-muted">
          {thumb ? (
            <img src={thumb} alt="" data-testid="recent-thumb" className="max-h-full max-w-full shadow-sm" />
          ) : (
            <FileText className="size-8 text-muted-foreground" aria-hidden />
          )}
        </span>
        <span className="truncate px-2 pt-1.5 text-sm">{file.name}</span>
        <span className="truncate px-2 pb-1.5 text-xs text-muted-foreground">{folder}</span>
      </button>
      <button
        type="button"
        data-testid="recent-pin"
        aria-pressed={file.pinned === true}
        aria-label={file.pinned ? `Unpin ${file.name}` : `Pin ${file.name}`}
        title={file.pinned ? 'Unpin' : 'Pin to the top'}
        className={cn(
          'absolute top-1 right-1 rounded bg-background/80 p-1 text-muted-foreground hover:text-foreground focus-visible:opacity-100',
          file.pinned ? 'opacity-100' : 'opacity-0 group-hover:opacity-100'
        )}
        onClick={onPin}
      >
        {file.pinned ? <PinOff className="size-3.5" /> : <Pin className="size-3.5" />}
      </button>
    </li>
  )
}

function ErrorPanel({
  title,
  message,
  actions
}: {
  title: string
  message: string
  actions: React.ReactNode
}): React.JSX.Element {
  return (
    <div
      data-testid="tab-error"
      className="flex h-full flex-col items-center justify-center gap-3 p-8 text-center"
      role="alert"
    >
      <TriangleAlert className="size-10 text-destructive" aria-hidden />
      <h2 className="text-lg font-semibold">{title}</h2>
      <p className="max-w-md text-sm text-muted-foreground">{message}</p>
      <div className="flex gap-2">{actions}</div>
    </div>
  )
}
