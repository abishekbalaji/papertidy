import { type MenuItemConstructorOptions } from 'electron'
import { type MenuState } from '@shared/ipc'
import type { MenuActions, MenuContext } from './menu-context'

export function editMenu({ menuState, actions, isMac }: MenuContext): MenuItemConstructorOptions {
  return {
    label: '&Edit',
    submenu: [
      ...undoItems(menuState, actions, isMac),
      { type: 'separator' },
      { role: 'cut' },
      // Copy fires a DOM "copy" event; the viewer copies its own selection from it.
      { id: 'edit-copy', role: 'copy' },
      { role: 'paste' },
      {
        id: 'edit-paste-image-page',
        label: 'Paste Image as New Page',
        accelerator: 'CmdOrCtrl+Alt+V',
        click: () => {
          actions.command('pasteImagePage')
        }
      },
      {
        // Selected annotations (M4). The key goes to the renderer, so text fields keep it.
        id: 'edit-delete',
        label: 'Delete',
        accelerator: 'Delete',
        registerAccelerator: false,
        click: () => {
          actions.command('deleteSelection')
        }
      },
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
        id: 'edit-preferences',
        label: 'Preferences…',
        accelerator: 'CmdOrCtrl+,',
        click: () => {
          actions.command('preferences')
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
  }
}

/**
 * Undo/Redo act on the document, or on the focused text field (the renderer
 * ignores the command while a field has focus, and textEdit undoes in it). On Windows/Linux the keys
 * go to the renderer (registerAccelerator: false) so a text field's own
 * Ctrl+Z still works; the menu only shows them. macOS always routes them
 * through the menu, so there the items stay enabled for text fields.
 */
function undoItems(state: MenuState, actions: MenuActions, isMac: boolean): MenuItemConstructorOptions[] {
  return [
    {
      id: 'edit-undo',
      label: state.undoLabel ? `Undo ${state.undoLabel}` : 'Undo',
      accelerator: 'CmdOrCtrl+Z',
      registerAccelerator: false,
      enabled: isMac || state.undoLabel !== null,
      click: () => {
        actions.textEdit('undo')
        actions.command('undo')
      }
    },
    {
      id: 'edit-redo',
      label: state.redoLabel ? `Redo ${state.redoLabel}` : 'Redo',
      accelerator: isMac ? 'Cmd+Shift+Z' : 'Ctrl+Y',
      registerAccelerator: false,
      enabled: isMac || state.redoLabel !== null,
      click: () => {
        actions.textEdit('redo')
        actions.command('redo')
      }
    }
  ]
}
