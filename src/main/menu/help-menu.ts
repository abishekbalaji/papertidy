import { type MenuItemConstructorOptions } from 'electron'
import type { MenuContext } from './menu-context'

export function helpMenu({ actions }: MenuContext): MenuItemConstructorOptions {
  return {
    role: 'help',
    label: '&Help',
    submenu: [
      {
        id: 'help-shortcuts',
        label: 'Keyboard Shortcuts…',
        accelerator: 'CmdOrCtrl+/',
        click: () => {
          actions.command('shortcuts')
        }
      },
      { type: 'separator' },
      {
        id: 'help-reveal-logs',
        label: 'Reveal Logs',
        click: () => {
          actions.revealLogs()
        }
      },
      { type: 'separator' },
      {
        id: 'help-updates',
        label: 'Check for Updates…',
        click: () => {
          actions.checkForUpdates()
        }
      },
      {
        id: 'help-about',
        label: 'About PaperTidy',
        click: () => {
          actions.about()
        }
      }
    ]
  }
}
