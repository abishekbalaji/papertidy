import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import { toast } from 'sonner'
import { App } from './App'
import { EngineHost } from './engine-host/engine-host'
import { DocumentController } from './state/documents'
import { forgetLinks } from './viewer/links'
import { forgetPageText, selection, useSelection } from './viewer/selection/selection'
import { search } from './viewer/search/search'
import { forgetNoText } from './viewer/selection/NoTextHint'
import { RenderService } from './viewer/render-service'
import { installTestHooks } from './test-hooks'
import { setTheme } from './theme'
import { startViewPersistence } from './viewer/view-persistence'
import { useViews } from './viewer/view-store'
import './index.css'

const engineHost = new EngineHost()
const documents = new DocumentController(engineHost, (title, message) => {
  toast.error(title, { description: message })
})
// Budget is refined from settings once they load; 512 MB is the default.
const renderService = new RenderService(engineHost, (docId) => documents.restartEngine(docId), 512)
documents.onReleased((docId) => {
  renderService.forgetDoc(docId)
  forgetLinks(docId)
  forgetPageText(docId)
  search.forgetDoc(docId)
  forgetNoText(docId)
  if (useSelection.getState().docId === docId) selection.clear()
})
void window.folio.settings.get().then((s) => {
  renderService.setBudgetMB(s.renderCacheMB)
  setTheme(s.theme)
})
window.folio.settings.onChanged((s) => {
  renderService.setBudgetMB(s.renderCacheMB)
  setTheme(s.theme)
})
const persistence = startViewPersistence()
documents.onClosing((docId) => {
  persistence.flush(docId)
})
// Best effort when the window closes inside the save debounce.
window.addEventListener('beforeunload', () => {
  for (const docId of Object.keys(useViews.getState().views)) persistence.flush(docId)
})
installTestHooks(engineHost)

const root = document.getElementById('root')
if (!root) throw new Error('Missing #root element')

createRoot(root).render(
  <StrictMode>
    <App render={renderService} docs={documents} />
  </StrictMode>
)
