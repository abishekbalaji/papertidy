import { layerPrint } from './viewer/structure/LayersPanel'
import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import { toast } from 'sonner'
import { App } from './App'
import { EngineHost } from './engine-host/engine-host'
import { CommandBus } from './state/commands'
import { DocumentController } from './state/documents'
import { edits, useEdits } from './state/edits'
import { startWindowSync } from './state/window-sync'
import { ExternalChanges } from './state/external-changes'
import { RecoveryAutosaver } from './state/recovery'
import { SaveController } from './state/save'
import { setSettings } from './state/settings'
import { tools, useTools } from './viewer/annotations/tool-store'
import { UnsavedGuard } from './state/unsaved'
import { forgetLinks } from './viewer/links'
import { forgetPageText, selection, useSelection } from './viewer/selection/selection'
import { search } from './viewer/search/search'
import { forgetNoText } from './viewer/selection/NoTextHint'
import { annotSelection, forgetAnnotations } from './viewer/annotations/annotation-store'
import { RenderService } from './viewer/render-service'
import { organizer } from './viewer/core/organizer-store'
import { forgetLabels } from './viewer/labels-store'
import { formUi } from './viewer/forms/form-store'
import { forgetTabIndex } from './viewer/forms/navigation'
import { designer } from './viewer/forms/designer'
import { installTestHooks } from './test-hooks'
import { setTheme, setUiScale } from './theme'
import { startRecentThumbnails } from './state/recent-thumbnails'
import { startViewPersistence } from './viewer/view-persistence'
import { useViews } from './viewer/view-store'
import './index.css'

const engineHost = new EngineHost()
const documents = new DocumentController(engineHost, (title, message) => {
  toast.error(title, { description: message })
})
// Budget is refined from settings once they load; 512 MB is the default.
// A document with unsaved edits is never restarted: its edits live only in its worker.
const renderService = new RenderService(
  engineHost,
  (docId) => documents.restartEngine(docId),
  512,
  (docId) => !edits.isDirty(docId)
)
renderService.on((e) => {
  if (e.type === 'slow-waiting') {
    toast.message(`Still rendering page ${e.page + 1}…`, {
      id: `slow-waiting-${e.docId}`,
      description: 'This page is slow. Your unsaved changes are kept.'
    })
  }
})
const commands = new CommandBus(engineHost, renderService, documents)
const saves = new SaveController(engineHost, documents, commands)
const unsaved = new UnsavedGuard(documents, saves)
const external = new ExternalChanges(documents, commands)
window.papertidy.files.onChangedOnDisk((fileId, change) => void external.onChange(fileId, change))
const autosaver = new RecoveryAutosaver(engineHost, documents, commands)
autosaver.setIntervalSec(30)
useEdits.subscribe(() => {
  autosaver.sweepClean()
})
window.papertidy.window.onCloseRequested(() => void unsaved.closeWindow())
documents.onReleased((docId) => {
  commands.forget(docId)
  renderService.forgetDoc(docId)
  forgetLinks(docId)
  forgetPageText(docId)
  search.forgetDoc(docId)
  forgetNoText(docId)
  forgetAnnotations(docId)
  annotSelection.forgetDoc(docId)
  organizer.forgetDoc(docId)
  forgetLabels(docId)
  layerPrint.forget(docId)
  formUi.forgetDoc(docId)
  forgetTabIndex(docId)
  designer.forgetDoc(docId)
  if (useSelection.getState().docId === docId) selection.clear()
})
void window.papertidy.settings.get().then((s) => {
  setSettings(s)
  tools.hydrate(s.annotationTools)
  // From now on, the Comment toolbar's choices are kept (debounced).
  let pending = 0
  let last = JSON.stringify(tools.defaults())
  useTools.subscribe(() => {
    const now = JSON.stringify(tools.defaults())
    if (now === last) return
    last = now
    window.clearTimeout(pending)
    pending = window.setTimeout(
      () => void window.papertidy.settings.update({ annotationTools: tools.defaults() }),
      500
    )
  })
  autosaver.setIntervalSec(s.recoveryIntervalSec)
  renderService.setBudgetMB(s.renderCacheMB)
  setTheme(s.theme)
  setUiScale(s.uiScale)
})
window.papertidy.settings.onChanged((s) => {
  setSettings(s)
  autosaver.setIntervalSec(s.recoveryIntervalSec)
  renderService.setBudgetMB(s.renderCacheMB)
  setTheme(s.theme)
  setUiScale(s.uiScale)
})
const persistence = startViewPersistence()
startRecentThumbnails(engineHost, (id) => documents.passwordOf(id) !== undefined)
documents.onClosing((docId) => {
  persistence.flush(docId)
  void autosaver.forget(docId)
})
// Best effort when the window closes inside the save debounce.
window.addEventListener('beforeunload', () => {
  for (const docId of Object.keys(useViews.getState().views)) persistence.flush(docId)
})
startWindowSync()
installTestHooks(engineHost, documents, commands, autosaver)

const root = document.getElementById('root')
if (!root) throw new Error('Missing #root element')

createRoot(root).render(
  <StrictMode>
    <App
      render={renderService}
      docs={documents}
      commands={commands}
      saves={saves}
      unsaved={unsaved}
      autosaver={autosaver}
    />
  </StrictMode>
)
