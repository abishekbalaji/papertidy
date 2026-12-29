import { userInfo } from 'node:os'
import { attachmentTemp } from './files/attachment-files'
import { printJobs } from './services/print'
import { ActionStore } from './stores/action-store'
import { carryOverFromFolio } from './app/carry-over'
import { join } from 'node:path'
import {
  app,
  BrowserWindow,
  dialog,
  nativeTheme,
  safeStorage,
  shell,
  type MessageBoxOptions,
  type OpenDialogOptions
} from 'electron'
import { DOWNLOAD_URL, LIBRARY_VERSIONS, PROJECT_URL, TEST_HOOKS_FLAG } from '@shared/constants'
import { describeError, Logger } from './app/logger'
import { EMPTY_MENU_STATE, type MenuState, type Settings } from '@shared/ipc'
import { handleAppProtocol, registerAppScheme } from './app/app-protocol'
import { OcrModelStore } from './stores/ocr-models'
import { BUNDLED_LANGUAGES } from '@shared/text/ocr'
import { FileGrants } from './files/file-grants'
import { FileIntake } from './files/file-intake'
import { sendToRenderer } from './ipc/context'
import { registerIpcHandlers } from './ipc/ipc-handlers'
import { CloseGuard } from './app/close-guard'
import { FileWatcher } from './files/file-watcher'
import { RecoveryStore } from './stores/recovery-store'
import { SnapshotStore } from './stores/snapshots'
import { StampStore } from './stores/stamp-store'
import { SignatureStore } from './stores/signature-store'
import { IdentityStore } from './stores/identity-store'
import { installMenu, sendCommand } from './menu/menu'
import { shortcutRecorder } from './menu/shortcut-recorder'
import { extractPdfPaths } from './files/open-requests'
import { RecentFilesStore } from './stores/recent-files'
import { ThumbnailStore } from './stores/thumbnails'
import { hardenDefaultSession, installSecurity } from './security/security'
import { APP_ORIGIN, SECURE_WEB_PREFERENCES } from './security/security-policy'
import { SettingsStore } from './stores/settings-store'
import { refuseRemoteDebugging, testToolAttached, underTest } from './app/under-test'
import { ViewStateStore } from './stores/view-state-store'

const devOrigin =
  !app.isPackaged && process.env['ELECTRON_RENDERER_URL']
    ? new URL(process.env['ELECTRON_RENDERER_URL']).origin
    : undefined

/** E2E tests pass this to expose window.__papertidyTest (engine probes for the M0 spikes). */
const testHooks = underTest && process.argv.includes(TEST_HOOKS_FLAG)
refuseRemoteDebugging()
const attached = testToolAttached(testHooks)

// One running PaperTidy per user profile: a second launch forwards its files here and exits.
if (!app.requestSingleInstanceLock()) {
  app.quit()
} else {
  start()
}

function start(): void {
  // Before anything reads the folder, Chromium included.
  const carried = carryOverFromFolio(app.getPath('userData'))
  registerAppScheme()
  installSecurity(devOrigin)
  const log = startLog()
  if (carried) {
    log.info('main', `Copied from Folio: ${carried.copied.join(', ') || 'nothing'}`)
    if (carried.failed.length > 0) log.warn('main', `Not copied from Folio: ${carried.failed.join(', ')}`)
  }

  let mainWindow: BrowserWindow | null = null
  let intake: FileIntake | null = null
  const closeGuard = new CloseGuard()
  let snapshots: SnapshotStore | null = null
  let recovery: RecoveryStore | null = null
  /** A renderer died: keep recovery entries for the next start even on a normal quit. */
  let rendererLost = false
  let watcher: FileWatcher | null = null
  app.on('render-process-gone', (_e, _wc, details) => {
    rendererLost = true
    log.error('main', `Renderer process gone: ${details.reason} (exit code ${details.exitCode})`)
  })
  app.on('child-process-gone', (_e, details) => {
    if (details.reason === 'clean-exit') return
    log.warn('main', `${details.type} process gone: ${details.reason} (exit code ${details.exitCode})`)
  })
  // Command-line files, plus macOS open-file events that arrive before ready.
  const earlyPaths: string[] = extractPdfPaths(process.argv, process.cwd(), app.isPackaged)

  app.on('open-file', (event, path) => {
    event.preventDefault()
    if (intake) void intake.deliver([path])
    else earlyPaths.push(path)
  })

  app.on('second-instance', (_event, argv, cwd) => {
    if (!intake) return
    const paths = extractPdfPaths(argv, cwd, app.isPackaged)
    if (paths.length > 0) void intake.deliver(paths)
    else intake.focus()
  })

  function createMainWindow(): BrowserWindow {
    const win = new BrowserWindow({
      width: 1280,
      height: 860,
      show: false,
      title: 'PaperTidy',
      // Windows and macOS take the icon from the app itself; Linux window managers need it set.
      ...(process.platform === 'linux' ? { icon: windowIcon() } : {}),
      webPreferences: {
        ...SECURE_WEB_PREFERENCES,
        preload: join(__dirname, '../preload/index.js'),
        additionalArguments: testHooks ? [TEST_HOOKS_FLAG] : []
      }
    })
    win.once('ready-to-show', () => {
      win.show()
    })
    win.on('closed', () => {
      if (mainWindow === win) mainWindow = null
    })
    intake?.attach(win)
    closeGuard.attach(win)
    // Recording a shortcut: the press goes to the editor, not the menu (M19).
    win.webContents.on('before-input-event', (e, input) => {
      if (shortcutRecorder.take(win.webContents, input)) e.preventDefault()
    })
    win.on('blur', () => {
      shortcutRecorder.stop()
    })
    // The renderer's (and its workers') warnings and errors go to the log.
    win.webContents.on('console-message', (e) => {
      if (e.level === 'warning' || e.level === 'error')
        log.write(
          e.level === 'error' ? 'error' : 'warn',
          'renderer',
          `${e.message} (${e.sourceId}:${e.lineNumber})`
        )
    })
    win.on('focus', () => void watcher?.check())
    void win.loadURL(devOrigin ?? `${APP_ORIGIN}/index.html`)
    mainWindow = win
    return win
  }

  app
    .whenReady()
    .then(() => attached)
    .then(async () => {
      hardenDefaultSession(devOrigin)
      const userData = app.getPath('userData')
      const ocrModels = new OcrModelStore(
        join(userData, 'tessdata'),
        BUNDLED_LANGUAGES.map((l) => l.code)
      )
      // Imported OCR languages are served next to the bundled ones (D-034).
      handleAppProtocol(join(__dirname, '../renderer'), (path) =>
        path.startsWith('/tesseract/lang/') ? ocrModels.fileFor(path.slice('/tesseract/lang/'.length)) : null
      )

      const settings = new SettingsStore(userData, defaultAuthorName())
      const recent = new RecentFilesStore(userData)
      const viewState = new ViewStateStore(userData)
      await Promise.all([settings.load(), recent.load(), viewState.load()])
      const thumbnails = new ThumbnailStore(join(userData, 'thumbnails'))
      // Thumbnails of files no longer in the list (trimmed, or cleared while PaperTidy was closed).
      void thumbnails.prune(recent.get().map((r) => r.path))
      // Native menus, dialogs and scrollbars follow PaperTidy's theme setting.
      nativeTheme.themeSource = settings.get().theme
      const grants = new FileGrants()

      let menuState: MenuState = EMPTY_MENU_STATE
      const rebuildMenu = (): void => {
        installMenu(
          recent.get(),
          menuState,
          {
            setTheme: (theme) => {
              void settings.update({ theme }).then(onSettingsChanged)
            },
            setUiScale: (uiScale) => {
              void settings.update({ uiScale }).then(onSettingsChanged)
            },
            openDialog: () => {
              void showOpenDialog()
            },
            openRecent: (path) => {
              void fileIntake.deliver([path])
            },
            clearRecent: () => {
              void recent
                .clear()
                .then(() => thumbnails.prune(recent.get().map((r) => r.path)))
                .then(recentChanged)
            },
            command: (cmd) => {
              sendCommand(mainWindow, cmd)
            },
            textEdit: (kind) => {
              if (!mainWindow || mainWindow.isDestroyed()) return
              if (kind === 'undo') mainWindow.webContents.undo()
              else mainWindow.webContents.redo()
            },
            revealLogs: () => {
              log.info('main', 'Logs revealed')
              shell.showItemInFolder(log.file)
            },
            checkForUpdates: () => {
              void askThenOpen(mainWindow, DOWNLOAD_URL, {
                type: 'info',
                title: 'Check for Updates',
                message: `You have PaperTidy ${app.getVersion()}.`,
                detail:
                  'The download page shows the newest version. It opens in your browser: PaperTidy doesn’t go online by itself.',
                buttons: ['Open Download Page', 'Cancel'],
                defaultId: 0
              })
            },
            about: () => {
              void askThenOpen(mainWindow, PROJECT_URL, {
                type: 'info',
                title: 'About PaperTidy',
                message: `PaperTidy ${app.getVersion()}`,
                detail: [
                  'A free, private PDF editor. Works offline; files never leave this computer.',
                  '',
                  'Free software under the GNU AGPL v3 or later, with no warranty.',
                  '',
                  `MuPDF ${LIBRARY_VERSIONS.mupdf} (AGPL-3.0) · Tesseract.js ${LIBRARY_VERSIONS.tesseract} (Apache-2.0)`,
                  `Electron ${process.versions.electron} · Chromium ${process.versions.chrome} · Node ${process.versions.node}`
                ].join('\n'),
                buttons: ['Source Code', 'OK'],
                defaultId: 1
              })
            }
          },
          !app.isPackaged,
          settings.get().theme,
          settings.get().shortcuts,
          settings.get().uiScale
        )
      }
      const keychain = {
        available: () => safeStorage.isAsyncEncryptionAvailable(),
        seal: (text: string) => safeStorage.encryptStringAsync(text),
        // Opens what the older, synchronous calls sealed too.
        open: async (sealed: Buffer) => (await safeStorage.decryptStringAsync(sealed)).result
      }
      const signatures = new SignatureStore(
        join(userData, 'signatures'),
        keychain,
        settings.get().encryptSignatures
      )
      const identities = new IdentityStore(join(userData, 'identities'), keychain)
      const onSettingsChanged = (next: Settings): void => {
        nativeTheme.themeSource = next.theme
        void signatures.setEncrypted(next.encryptSignatures)
        rebuildMenu()
        if (mainWindow && !mainWindow.isDestroyed()) mainWindow.webContents.send('settings:changed', next)
      }
      // The menu's Open Recent and the welcome screen show the list (M19).
      const recentChanged = (): void => {
        rebuildMenu()
        if (mainWindow && !mainWindow.isDestroyed()) sendToRenderer(mainWindow, 'recent:changed', null)
      }
      const fileIntake = new FileIntake(grants, recent, settings, recentChanged)
      intake = fileIntake

      async function showOpenDialog(): Promise<void> {
        const opts: OpenDialogOptions = {
          properties: ['openFile', 'multiSelections'],
          filters: [{ name: 'PDF documents', extensions: ['pdf'] }]
        }
        const res = mainWindow
          ? await dialog.showOpenDialog(mainWindow, opts)
          : await dialog.showOpenDialog(opts)
        if (!res.canceled) await fileIntake.deliver(res.filePaths)
      }

      snapshots = new SnapshotStore(join(app.getPath('temp'), 'papertidy-snapshots'))
      void snapshots.sweepStale()
      const recoveryStore = new RecoveryStore(join(userData, 'recovery'))
      recovery = recoveryStore
      // Read before this run writes anything: these are from a run that didn't quit cleanly.
      const pendingRecovery = recoveryStore.list()
      watcher = new FileWatcher((path, change) => {
        if (!mainWindow || mainWindow.isDestroyed()) return
        sendToRenderer(mainWindow, 'files:changedOnDisk', { fileId: grants.grant(path).id, change })
      })
      const fileWatcher = watcher
      // Every 3 s, and when PaperTidy's window gains focus (see createMainWindow).
      setInterval(() => void fileWatcher.check(), 3000).unref()
      const actions = new ActionStore(userData)
      await actions.load()
      registerIpcHandlers({
        actions,
        stamps: new StampStore(join(userData, 'stamps')),
        signatures,
        identities,
        ocrModels,
        thumbnails,
        watcher: fileWatcher,
        closeGuard,
        snapshots,
        recovery: recoveryStore,
        pendingRecovery,
        grants,
        recent,
        settings,
        viewState,
        intake: fileIntake,
        devOrigin,
        onRecentChanged: recentChanged,
        onMenuState: (s) => {
          if (JSON.stringify(s) === JSON.stringify(menuState)) return
          menuState = s
          rebuildMenu()
        },
        onSettingsChanged
      })
      rebuildMenu()

      createMainWindow()
      if (earlyPaths.length > 0) await fileIntake.deliver(earlyPaths.splice(0))

      app.on('activate', () => {
        if (BrowserWindow.getAllWindows().length === 0) createMainWindow()
      })
    })
    .catch((err: unknown) => {
      log.error('main', `Fatal error during startup: ${describeError(err)}`)
      console.error('Fatal error during startup:', err)
      app.exit(1)
    })

  // Snapshots are copies of the user's documents: never leave them behind.
  app.on('will-quit', () => {
    snapshots?.clearSync()
    // Attachments opened with their default app (M16).
    attachmentTemp.clean()
    // Print jobs' page files (M17).
    printJobs.clean()
    // A clean quit: the user saved or chose Don't Save for everything.
    if (!rendererLost) recovery?.clearOwnSync()
  })

  app.on('window-all-closed', () => {
    if (process.platform !== 'darwin') app.quit()
  })
}

/**
 * The log (M19, D-042), started before anything else so startup errors land
 * in it. Uncaught errors are logged without changing what Electron does
 * with them.
 */
function startLog(): Logger {
  const log = new Logger(join(app.getPath('userData'), 'logs'))
  log.info(
    'main',
    `PaperTidy ${app.getVersion()} started (${process.platform} ${process.arch}, Electron ${process.versions.electron}${app.isPackaged ? '' : ', development'})`
  )
  process.on('uncaughtExceptionMonitor', (err) => {
    log.error('main', `Uncaught: ${describeError(err)}`)
  })
  process.on('unhandledRejection', (reason) => {
    log.error('main', `Unhandled rejection: ${describeError(reason)}`)
  })
  return log
}

/** A message whose first button opens `url`, one of PaperTidy's own pages, in the browser; the second closes it. */
async function askThenOpen(win: BrowserWindow | null, url: string, opts: MessageBoxOptions): Promise<void> {
  const box = { ...opts, cancelId: 1, noLink: true }
  const { response } = await (win ? dialog.showMessageBox(win, box) : dialog.showMessageBox(box))
  if (response === 0) await shell.openExternal(url)
}

/** The Linux window icon: beside the app when packaged, from build/ in development. */
function windowIcon(): string {
  return app.isPackaged
    ? join(process.resourcesPath, 'icon.png')
    : join(__dirname, '..', '..', 'build', 'icons', '512x512.png')
}

/** The OS account name: the default author of new annotations (M4). */
function defaultAuthorName(): string {
  try {
    return userInfo().username
  } catch {
    return ''
  }
}
