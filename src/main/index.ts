import { join } from 'node:path'
import { app, BrowserWindow } from 'electron'
import { handleAppProtocol, registerAppScheme } from './app-protocol'
import { hardenDefaultSession, installSecurity } from './security'
import { APP_ORIGIN, SECURE_WEB_PREFERENCES } from './security-policy'

const devOrigin =
  !app.isPackaged && process.env['ELECTRON_RENDERER_URL']
    ? new URL(process.env['ELECTRON_RENDERER_URL']).origin
    : undefined

registerAppScheme()
installSecurity(devOrigin)

function createMainWindow(): BrowserWindow {
  const win = new BrowserWindow({
    width: 1280,
    height: 860,
    show: false,
    title: 'Folio',
    webPreferences: { ...SECURE_WEB_PREFERENCES, preload: join(__dirname, '../preload/index.js') }
  })

  win.once('ready-to-show', () => {
    win.show()
  })

  void win.loadURL(devOrigin ?? `${APP_ORIGIN}/index.html`)
  return win
}

app
  .whenReady()
  .then(() => {
    hardenDefaultSession(devOrigin)
    handleAppProtocol(join(__dirname, '../renderer'))
    createMainWindow()
    app.on('activate', () => {
      if (BrowserWindow.getAllWindows().length === 0) createMainWindow()
    })
  })
  .catch((err: unknown) => {
    console.error('Fatal error during startup:', err)
    app.exit(1)
  })

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') app.quit()
})
