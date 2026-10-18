import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import { App } from './App'
import { EngineHost } from './engine-host/engine-host'
import { installTestHooks } from './test-hooks'
import './index.css'

const engineHost = new EngineHost()
installTestHooks(engineHost)

const root = document.getElementById('root')
if (!root) throw new Error('Missing #root element')

createRoot(root).render(
  <StrictMode>
    <App />
  </StrictMode>
)
