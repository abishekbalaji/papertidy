import { Menu, type BrowserWindow, type MenuItemConstructorOptions } from 'electron'
import { FIXED_SHORTCUTS } from '@shared/shortcuts'
import { type MenuCommand, type MenuState, type RecentFile, type ThemeSetting } from '@shared/ipc'
import type { MenuActions, MenuContext } from './menu-context'
import { fileMenu } from './file-menu'
import { editMenu } from './edit-menu'
import { viewMenu } from './view-menu'
import { documentMenu } from './document-menu'
import { toolsMenu } from './tools-menu'
import { helpMenu } from './help-menu'

/** Builds and installs the application menu. Call again when recent files change. */
export function installMenu(
  recent: readonly RecentFile[],
  menuState: MenuState,
  actions: MenuActions,
  isDev: boolean,
  theme: ThemeSetting,
  shortcuts: Readonly<Record<string, string>> = {},
  uiScale = 1
): void {
  const isMac = process.platform === 'darwin'
  const context: MenuContext = { recent, menuState, actions, isDev, theme, uiScale, isMac }

  const template: MenuItemConstructorOptions[] = [
    ...(isMac ? [{ role: 'appMenu' as const }] : []),
    fileMenu(context),
    editMenu(context),
    viewMenu(context),
    documentMenu(context),
    toolsMenu(context),
    { role: 'windowMenu' },
    helpMenu(context)
  ]
  const built = withShortcuts(needsDocument(template, menuState.hasDocument), shortcuts, defaults)
  Menu.setApplicationMenu(Menu.buildFromTemplate(built))
}

/**
 * Items that act on the open document (M19): disabled while none is ready,
 * so the menu, the command palette and the shortcuts agree. Merge, Compare,
 * Paste as New Page, Close Tab (an error tab closes too), the batch tools and
 * the creating commands work without one.
 */
export const NEEDS_DOCUMENT: ReadonlySet<string> = new Set([
  'file-save',
  'file-save-as',
  'file-save-copy',
  'file-export-txt',
  'file-export-md',
  'file-export-html',
  'file-export-docx',
  'file-export-page-images',
  'file-export-embedded-images',
  'file-import-form',
  'file-export-form',
  'file-export-xfdf',
  'file-import-xfdf',
  'file-print',
  'file-properties',
  'edit-delete',
  'edit-find',
  'edit-find-next',
  'edit-find-prev',
  'view-comment-toolbar',
  'view-edit-content',
  'view-redact',
  'view-fill-sign',
  'view-field-highlight',
  'view-presentation',
  'view-back',
  'view-forward',
  'view-zoom-in',
  'view-zoom-out',
  'view-zoom-actual',
  'view-zoom-fit-width',
  'view-zoom-fit-page',
  'doc-add-bookmark',
  'doc-bookmarks-headings',
  'doc-add-attachment',
  'doc-compare-saved',
  'doc-organize',
  'doc-insert-blank',
  'doc-insert-file',
  'doc-duplicate-pages',
  'doc-move-pages',
  'doc-extract-pages',
  'doc-split',
  'doc-delete-pages',
  'doc-crop',
  'doc-resize',
  'doc-nup',
  'doc-page-labels',
  'doc-rotate-right',
  'doc-rotate-left',
  'doc-prepare-form',
  'doc-reset-form',
  'doc-flatten-form',
  'doc-flatten-all',
  'doc-flatten-selected',
  'doc-add-watermark',
  'doc-remove-watermarks',
  'doc-add-header-footer',
  'doc-add-page-numbers',
  'doc-remove-header-footer',
  'doc-add-background',
  'doc-remove-backgrounds',
  'doc-add-bates',
  'doc-remove-bates',
  'doc-apply-redactions',
  'doc-sanitize',
  'doc-ocr',
  'doc-security',
  'doc-optimize',
  'doc-sign-certificate',
  'doc-flatten-signatures'
])

/** Each item's shortcut before the owner's changes, from the last menu built. */
const defaults = new Map<string, string | null>()
export const defaultAccelerators = (): ReadonlyMap<string, string | null> => defaults

/**
 * The template with the owner's shortcut changes (M19, settings.shortcuts):
 * an item's accelerator replaced, or removed for ''. Records the defaults.
 */
export function withShortcuts(
  template: readonly MenuItemConstructorOptions[],
  shortcuts: Readonly<Record<string, string>>,
  record: Map<string, string | null>
): MenuItemConstructorOptions[] {
  return template.map((item) => {
    const submenu = Array.isArray(item.submenu)
      ? withShortcuts(item.submenu, shortcuts, record)
      : item.submenu
    const out: MenuItemConstructorOptions = { ...item, ...(submenu ? { submenu } : {}) }
    if (!item.id || Array.isArray(item.submenu)) return out
    record.set(item.id, item.accelerator ?? null)
    const change = shortcuts[item.id]
    if (change === undefined || FIXED_SHORTCUTS.has(item.id)) return out
    if (change) out.accelerator = change
    else delete out.accelerator
    return out
  })
}

/** The template with NEEDS_DOCUMENT items disabled when no document is ready. */
export function needsDocument(
  template: readonly MenuItemConstructorOptions[],
  hasDocument: boolean
): MenuItemConstructorOptions[] {
  return template.map((item) => {
    const submenu = Array.isArray(item.submenu) ? needsDocument(item.submenu, hasDocument) : item.submenu
    const off = !hasDocument && item.id !== undefined && NEEDS_DOCUMENT.has(item.id)
    return { ...item, ...(submenu ? { submenu } : {}), ...(off ? { enabled: false } : {}) }
  })
}

export function sendCommand(win: BrowserWindow | null, cmd: MenuCommand): void {
  if (win && !win.isDestroyed()) win.webContents.send('menu:command', cmd)
}
