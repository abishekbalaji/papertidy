import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import { toast } from 'sonner'
import { App } from './App'
import { EngineHost } from './engine-host/engine-host'
import { DocumentController } from './state/documents'
import { installTestHooks } from './test-hooks'
import './index.css'

const engineHost = new EngineHost()
const documents = new DocumentController(engineHost, (title, message) => {
  toast.error(title, { description: message })
})
installTestHooks(engineHost)

const root = document.getElementById('root')
if (!root) throw new Error('Missing #root element')

createRoot(root).render(
  <StrictMode>
    <App host={engineHost} docs={documents} />
  </StrictMode>
)
