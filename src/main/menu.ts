import { Menu, type BrowserWindow, type MenuItemConstructorOptions } from 'electron'
import type { MenuCommand, RecentFile, ThemeSetting } from '@shared/ipc'

export interface MenuActions {
  setTheme(theme: ThemeSetting): void
  openDialog(): void
  openRecent(path: string): void
  clearRecent(): void
  command(cmd: MenuCommand): void
}

/** Builds and installs the application menu. Call again when recent files change. */
export function installMenu(
  recent: readonly RecentFile[],
  actions: MenuActions,
  isDev: boolean,
  theme: ThemeSetting
): void {
  const isMac = process.platform === 'darwin'
  const recentItems: MenuItemConstructorOptions[] =
    recent.length === 0
      ? [{ label: 'No recent files', enabled: false }]
      : [
          ...recent.map((r, i) => ({
            id: `file-recent-${i}`,
            label: r.name,
            sublabel: r.path,
            click: () => {
              actions.openRecent(r.path)
            }
          })),
          { type: 'separator' as const },
          {
            label: 'Clear Recent',
            click: () => {
              actions.clearRecent()
            }
          }
        ]

  const template: MenuItemConstructorOptions[] = [
    ...(isMac ? [{ role: 'appMenu' as const }] : []),
    {
      label: '&File',
      submenu: [
        {
          id: 'file-open',
          label: 'Open…',
          accelerator: 'CmdOrCtrl+O',
          click: () => {
            actions.openDialog()
          }
        },
        { id: 'file-open-recent', label: 'Open Recent', submenu: recentItems },
        { type: 'separator' },
        {
          id: 'file-export-text',
          label: 'Export Text',
          submenu: [
            {
              id: 'file-export-txt',
              label: 'As Plain Text (.txt)…',
              click: () => {
                actions.command('exportTxt')
              }
            },
            {
              id: 'file-export-md',
              label: 'As Markdown (.md)…',
              click: () => {
                actions.command('exportMd')
              }
            }
          ]
        },
        { type: 'separator' },
        {
          id: 'file-close-tab',
          label: 'Close Tab',
          accelerator: 'CmdOrCtrl+W',
          click: () => {
            actions.command('closeTab')
          }
        },
        ...(isMac ? [] : [{ type: 'separator' as const }, { role: 'quit' as const }])
      ]
    },
    {
      label: '&Edit',
      submenu: [
        { role: 'undo' },
        { role: 'redo' },
        { type: 'separator' },
        { role: 'cut' },
        // Copy fires a DOM "copy" event; the viewer copies its own selection from it.
        { id: 'edit-copy', role: 'copy' },
        { role: 'paste' },
        { type: 'separator' },
        {
          id: 'edit-select-all',
          label: 'Select All',
          accelerator: 'CmdOrCtrl+A',
          click: () => {
            actions.command('selectAll')
          }
        },
        { type: 'separator' },
        {
          id: 'edit-find',
          label: 'Find…',
          accelerator: 'CmdOrCtrl+F',
          click: () => {
            actions.command('find')
          }
        },
        {
          id: 'edit-find-next',
          label: 'Find Next',
          accelerator: 'F3',
          click: () => {
            actions.command('findNext')
          }
        },
        {
          id: 'edit-find-prev',
          label: 'Find Previous',
          accelerator: 'Shift+F3',
          click: () => {
            actions.command('findPrev')
          }
        }
      ]
    },
    {
      label: '&View',
      submenu: [
        {
          id: 'view-next-tab',
          label: 'Next Tab',
          accelerator: 'Ctrl+Tab',
          click: () => {
            actions.command('nextTab')
          }
        },
        {
          id: 'view-prev-tab',
          label: 'Previous Tab',
          accelerator: 'Ctrl+Shift+Tab',
          click: () => {
            actions.command('prevTab')
          }
        },
        { type: 'separator' },
        {
          id: 'view-toggle-sidebar',
          label: 'Show/Hide Sidebar',
          accelerator: 'F4',
          click: () => {
            actions.command('toggleSidebar')
          }
        },
        { type: 'separator' },
        ...zoomItems(actions),
        { type: 'separator' },
        {
          id: 'view-night',
          label: 'Night Reading',
          accelerator: 'CmdOrCtrl+Shift+N',
          click: () => {
            actions.command('toggleNight')
          }
        },
        {
          id: 'view-presentation',
          label: 'Presentation Mode',
          accelerator: 'CmdOrCtrl+L',
          click: () => {
            actions.command('presentation')
          }
        },
        {
          label: 'Theme',
          submenu: (
            [
              ['system', 'Use System Setting'],
              ['light', 'Light'],
              ['dark', 'Dark']
            ] as const
          ).map(([value, label]) => ({
            id: `view-theme-${value}`,
            label,
            type: 'radio' as const,
            checked: theme === value,
            click: () => {
              actions.setTheme(value)
            }
          }))
        },
        { type: 'separator' },
        {
          id: 'view-back',
          label: 'Previous View',
          accelerator: 'Alt+Left',
          click: () => {
            actions.command('viewBack')
          }
        },
        {
          id: 'view-forward',
          label: 'Next View',
          accelerator: 'Alt+Right',
          click: () => {
            actions.command('viewForward')
          }
        },
        { type: 'separator' },
        { role: 'togglefullscreen' },
        ...(isDev
          ? [{ type: 'separator' as const }, { role: 'reload' as const }, { role: 'toggleDevTools' as const }]
          : [])
      ]
    },
    {
      label: '&Document',
      submenu: [
        {
          id: 'doc-rotate-right',
          label: 'Rotate Page Right',
          accelerator: 'CmdOrCtrl+Shift+=',
          click: () => {
            actions.command('rotatePageRight')
          }
        },
        {
          id: 'doc-rotate-left',
          label: 'Rotate Page Left',
          accelerator: 'CmdOrCtrl+Shift+-',
          click: () => {
            actions.command('rotatePageLeft')
          }
        }
      ]
    },
    { role: 'windowMenu' }
  ]
  Menu.setApplicationMenu(Menu.buildFromTemplate(template))
}

/** Acrobat's shortcuts: Ctrl+0 fit page, Ctrl+1 actual size, Ctrl+2 fit width. */
function zoomItems(actions: MenuActions): MenuItemConstructorOptions[] {
  const item = (
    id: string,
    label: string,
    accelerator: string,
    cmd: MenuCommand
  ): MenuItemConstructorOptions => ({
    id,
    label,
    accelerator,
    click: () => {
      actions.command(cmd)
    }
  })
  return [
    item('view-zoom-in', 'Zoom In', 'CmdOrCtrl+=', 'zoomIn'),
    item('view-zoom-out', 'Zoom Out', 'CmdOrCtrl+-', 'zoomOut'),
    item('view-zoom-actual', 'Actual Size', 'CmdOrCtrl+1', 'zoomActual'),
    item('view-zoom-fit-width', 'Fit Width', 'CmdOrCtrl+2', 'zoomFitWidth'),
    item('view-zoom-fit-page', 'Fit Page', 'CmdOrCtrl+0', 'zoomFitPage')
  ]
}

export function sendCommand(win: BrowserWindow | null, cmd: MenuCommand): void {
  if (win && !win.isDestroyed()) win.webContents.send('menu:command', cmd)
}
