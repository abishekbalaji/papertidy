import type { MenuEntry } from '@shared/ipc'

/** The parts of Electron's Menu and MenuItem the snapshot reads (so it can be tested without Electron). */
export interface MenuLike {
  readonly items: readonly MenuItemLike[]
}
export interface MenuItemLike {
  readonly id: string
  readonly label: string
  readonly type: string
  readonly role?: string | undefined
  readonly accelerator?: string | null | undefined
  readonly enabled: boolean
  readonly visible: boolean
  readonly checked: boolean
  readonly submenu?: MenuLike | null | undefined
}

/**
 * Items the palette leaves out: text editing acts on whatever has focus,
 * which is the palette itself, and the palette doesn't list itself.
 */
const SKIP_ROLES = new Set([
  'cut',
  'copy',
  'paste',
  'pasteandmatchstyle',
  'selectall',
  'delete',
  'undo',
  'redo'
])
const SKIP_IDS = new Set(['view-command-palette'])

const clean = (label: string): string => label.replace(/&(.)/g, '$1').replace(/&&/g, '&')

/** A role item's label when its template gave none. */
const ROLE_LABELS: Readonly<Record<string, string>> = {
  quit: 'Quit PaperTidy',
  togglefullscreen: 'Toggle Full Screen',
  reload: 'Reload',
  toggledevtools: 'Toggle Developer Tools',
  minimize: 'Minimize',
  close: 'Close Window',
  zoom: 'Zoom Window',
  front: 'Bring All to Front'
}

/**
 * Every runnable item of the application menu (M19, D-042), in menu order:
 * the command palette's list, so it covers every action by construction.
 * `key` finds the item again: its id, or its position for role items
 * without one.
 */
export function snapshotMenu(
  menu: MenuLike,
  defaults: ReadonlyMap<string, string | null> = new Map()
): MenuEntry[] {
  const out: MenuEntry[] = []
  const walk = (m: MenuLike, path: readonly string[], at: readonly number[]): void => {
    m.items.forEach((item, i) => {
      if (!item.visible || item.type === 'separator') return
      const role = item.role?.toLowerCase()
      const label = clean(item.label) || (role ? (ROLE_LABELS[role] ?? role) : '')
      if (item.submenu && item.type === 'submenu') {
        walk(item.submenu, [...path, label], [...at, i])
        return
      }
      if ((role && SKIP_ROLES.has(role)) || SKIP_IDS.has(item.id) || !label) return
      out.push({
        key: item.id ? `id:${item.id}` : `at:${[...at, i].join('.')}`,
        label,
        path,
        accelerator: item.accelerator ?? null,
        defaultAccelerator: defaults.has(item.id)
          ? (defaults.get(item.id) ?? null)
          : (item.accelerator ?? null),
        enabled: item.enabled,
        checked: item.type === 'checkbox' || item.type === 'radio' ? item.checked : null
      })
    })
  }
  walk(menu, [], [])
  return out
}

/** The item a snapshot's `key` names, or null. */
export function findMenuItem(menu: MenuLike, key: string): MenuItemLike | null {
  if (key.startsWith('id:')) {
    const id = key.slice(3)
    const find = (m: MenuLike): MenuItemLike | null => {
      for (const item of m.items) {
        if (item.id === id && item.type !== 'submenu') return item
        const inner = item.submenu ? find(item.submenu) : null
        if (inner) return inner
      }
      return null
    }
    return id ? find(menu) : null
  }
  if (!key.startsWith('at:')) return null
  let m: MenuLike | null | undefined = menu
  let item: MenuItemLike | undefined
  for (const part of key.slice(3).split('.')) {
    const i = Number(part)
    item = Number.isInteger(i) ? m?.items[i] : undefined
    if (!item) return null
    m = item.submenu
  }
  return item && item.type !== 'submenu' ? item : null
}
