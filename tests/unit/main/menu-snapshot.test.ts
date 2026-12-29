import { describe, expect, it } from 'vitest'
import {
  findMenuItem,
  snapshotMenu,
  type MenuItemLike,
  type MenuLike
} from '../../../src/main/menu/menu-snapshot'

const item = (p: Partial<MenuItemLike>): MenuItemLike => ({
  id: '',
  label: '',
  type: 'normal',
  enabled: true,
  visible: true,
  checked: false,
  ...p
})
const sub = (label: string, items: MenuItemLike[]): MenuItemLike =>
  item({ label, type: 'submenu', submenu: { items } })

const menu: MenuLike = {
  items: [
    sub('&File', [
      item({ id: 'file-save', label: '&Save', accelerator: 'CmdOrCtrl+S' }),
      item({ type: 'separator' }),
      sub('Export', [item({ id: 'file-export-txt', label: 'Text…', enabled: false })]),
      item({ role: 'quit', label: '' })
    ]),
    sub('&Edit', [
      item({ role: 'copy', label: 'Copy', id: 'edit-copy' }),
      item({ id: 'edit-undo', label: 'Undo Highlight' }),
      item({ id: 'hidden', label: 'Hidden', visible: false })
    ]),
    sub('&View', [
      item({ id: 'view-command-palette', label: 'Command Palette…' }),
      sub('Theme', [item({ id: 'theme-dark', label: 'Dark', type: 'radio', checked: true })]),
      item({ role: 'togglefullscreen', label: 'Toggle Full Screen' })
    ])
  ]
}

describe('snapshotMenu (M19)', () => {
  it('lists runnable items with their menus, in order; skips text editing, hidden items and itself', () => {
    expect(snapshotMenu(menu)).toEqual([
      {
        key: 'id:file-save',
        label: 'Save',
        path: ['File'],
        accelerator: 'CmdOrCtrl+S',
        defaultAccelerator: 'CmdOrCtrl+S',
        enabled: true,
        checked: null
      },
      {
        key: 'id:file-export-txt',
        label: 'Text…',
        path: ['File', 'Export'],
        accelerator: null,
        defaultAccelerator: null,
        enabled: false,
        checked: null
      },
      {
        key: 'at:0.3',
        label: 'Quit PaperTidy',
        path: ['File'],
        accelerator: null,
        defaultAccelerator: null,
        enabled: true,
        checked: null
      },
      {
        key: 'id:edit-undo',
        label: 'Undo Highlight',
        path: ['Edit'],
        accelerator: null,
        defaultAccelerator: null,
        enabled: true,
        checked: null
      },
      {
        key: 'id:theme-dark',
        label: 'Dark',
        path: ['View', 'Theme'],
        accelerator: null,
        defaultAccelerator: null,
        enabled: true,
        checked: true
      },
      {
        key: 'at:2.2',
        label: 'Toggle Full Screen',
        path: ['View'],
        accelerator: null,
        defaultAccelerator: null,
        enabled: true,
        checked: null
      }
    ])
  })

  it('reports the shortcut before the owner changed it', () => {
    const entries = snapshotMenu(menu, new Map([['file-save', 'CmdOrCtrl+Shift+Q']]))
    expect(entries[0]).toMatchObject({ accelerator: 'CmdOrCtrl+S', defaultAccelerator: 'CmdOrCtrl+Shift+Q' })
  })

  it('finds an item again by id or position; nothing for a submenu or a bad key', () => {
    expect(findMenuItem(menu, 'id:theme-dark')?.label).toBe('Dark')
    expect(findMenuItem(menu, 'at:0.3')?.role).toBe('quit')
    expect(findMenuItem(menu, 'at:0.2')).toBeNull()
    expect(findMenuItem(menu, 'at:9.9')).toBeNull()
    expect(findMenuItem(menu, 'id:')).toBeNull()
    expect(findMenuItem(menu, 'nope')).toBeNull()
  })
})
