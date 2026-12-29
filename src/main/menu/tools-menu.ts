import { type MenuItemConstructorOptions } from 'electron'
import type { MenuContext } from './menu-context'

export function toolsMenu({ actions }: MenuContext): MenuItemConstructorOptions {
  return {
    label: '&Tools',
    submenu: [
      {
        id: 'tools-actions',
        label: 'Actions…',
        click: () => {
          actions.command('actions')
        }
      },
      {
        id: 'tools-run-action',
        label: 'Run Action…',
        click: () => {
          actions.command('runAction')
        }
      },
      {
        id: 'tools-watch-folder',
        label: 'Watch Folder…',
        click: () => {
          actions.command('watchFolder')
        }
      }
    ]
  }
}
