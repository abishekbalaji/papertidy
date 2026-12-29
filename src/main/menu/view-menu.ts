import { type MenuItemConstructorOptions } from 'electron'
import { UI_SCALES, type MenuCommand } from '@shared/ipc'
import type { MenuActions, MenuContext } from './menu-context'

export function viewMenu({ actions, isDev, theme, uiScale }: MenuContext): MenuItemConstructorOptions {
  return {
    label: '&View',
    submenu: [
      {
        id: 'view-command-palette',
        label: 'Command Palette…',
        accelerator: 'CmdOrCtrl+K',
        click: () => {
          actions.command('commandPalette')
        }
      },
      { type: 'separator' },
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
      {
        id: 'view-move-tab-left',
        label: 'Move Tab Left',
        accelerator: 'CmdOrCtrl+Shift+PageUp',
        click: () => {
          actions.command('moveTabLeft')
        }
      },
      {
        id: 'view-move-tab-right',
        label: 'Move Tab Right',
        accelerator: 'CmdOrCtrl+Shift+PageDown',
        click: () => {
          actions.command('moveTabRight')
        }
      },
      {
        id: 'view-split',
        label: 'Split View (Two Documents)',
        click: () => {
          actions.command('toggleSplit')
        }
      },
      { type: 'separator' },
      {
        id: 'view-comment-toolbar',
        label: 'Comment Toolbar',
        accelerator: 'CmdOrCtrl+Shift+E',
        click: () => {
          actions.command('toggleCommentToolbar')
        }
      },
      {
        id: 'view-edit-content',
        label: 'Edit Content',
        click: () => {
          actions.command('toggleEditContent')
        }
      },
      {
        id: 'view-redact',
        label: 'Redact',
        click: () => {
          actions.command('toggleRedact')
        }
      },
      {
        id: 'view-fill-sign',
        label: 'Fill && Sign',
        click: () => {
          actions.command('toggleFillSign')
        }
      },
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
        id: 'view-field-highlight',
        label: 'Highlight Form Fields',
        click: () => {
          actions.command('toggleFieldHighlight')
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
      {
        label: 'UI Size',
        submenu: UI_SCALES.map((value) => ({
          id: `view-ui-size-${Math.round(value * 100)}`,
          label: `${Math.round(value * 100)} %`,
          type: 'radio' as const,
          checked: uiScale === value,
          click: () => {
            actions.setUiScale(value)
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
  }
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
