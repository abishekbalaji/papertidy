import { useEffect, useState } from 'react'
import { toast, Toaster } from 'sonner'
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
import { ShortcutsDialog, shortcutsDialog } from './components/ShortcutsDialog'
import { runDialog } from './viewer/batch/run-batch'
import { WatchFolderDialog } from './viewer/batch/WatchFolderDialog'
import { watchFolder } from './viewer/batch/watch'
import { printDialog } from './viewer/print/run-print'
import type { RecoveryAutosaver } from './state/recovery'
import type { UnsavedGuard } from './state/unsaved'
import { useDocuments, type DocumentController } from './state/documents'
import { TabBar } from './components/TabBar'
import { GuardedPane, SplitPanes } from './components/DocumentPanes'
import { Welcome } from './components/Welcome'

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
