import { join } from 'node:path'
import { app, BrowserWindow } from 'electron'
import { handleAppProtocol, registerAppScheme } from './app-protocol'
import { FileGrants } from './file-grants'
import { registerIpcHandlers } from './ipc-handlers'
import { RecentFilesStore } from './recent-files'
import { hardenDefaultSession, installSecurity } from './security'
import { APP_ORIGIN, SECURE_WEB_PREFERENCES } from './security-policy'
import { SettingsStore } from './settings-store'
import { TEST_HOOKS_FLAG } from '@shared/constants'

const devOrigin =
  !app.isPackaged && process.env['ELECTRON_RENDERER_URL']
    ? new URL(process.env['ELECTRON_RENDERER_URL']).origin
    : undefined

/** E2E tests pass this to expose window.__folioTest (engine probes for the M0 spikes). */
const testHooks = process.argv.includes(TEST_HOOKS_FLAG)

registerAppScheme()
installSecurity(devOrigin)

function createMainWindow(): BrowserWindow {
  const win = new BrowserWindow({
    width: 1280,
    height: 860,
    show: false,
    title: 'Folio',
    webPreferences: {
      ...SECURE_WEB_PREFERENCES,
      preload: join(__dirname, '../preload/index.js'),
      additionalArguments: testHooks ? [TEST_HOOKS_FLAG] : []
    }
  })

  win.once('ready-to-show', () => {
    win.show()
  })

  void win.loadURL(devOrigin ?? `${APP_ORIGIN}/index.html`)
  return win
}

app
  .whenReady()
  .then(async () => {
    hardenDefaultSession(devOrigin)
    handleAppProtocol(join(__dirname, '../renderer'))

    const userData = app.getPath('userData')
    const settings = new SettingsStore(userData)
    const recent = new RecentFilesStore(userData)
    await Promise.all([settings.load(), recent.load()])
    registerIpcHandlers({ grants: new FileGrants(), recent, settings, devOrigin })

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
