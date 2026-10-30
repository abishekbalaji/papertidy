import { Menu, type BrowserWindow, type MenuItemConstructorOptions } from 'electron'
import { UI_SCALES, type MenuCommand, type MenuState, type RecentFile, type ThemeSetting } from '@shared/ipc'

export interface MenuActions {
  setTheme(theme: ThemeSetting): void
  /** View > UI Size (M19). */
  setUiScale(scale: number): void
  openDialog(): void
  openRecent(path: string): void
  clearRecent(): void
  command(cmd: MenuCommand): void
  /** Undo/redo in the focused text field, if any (no-op otherwise). */
  textEdit(kind: 'undo' | 'redo'): void
  /** Help > Reveal Logs (M19). */
  revealLogs(): void
  /** Help > About Folio (M19). */
  about(): void
}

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
            id: 'file-clear-recent',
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
          id: 'file-new',
          label: 'New Document…',
          accelerator: 'CmdOrCtrl+N',
          click: () => {
            actions.command('newDocument')
          }
        },
        {
          label: 'Create PDF',
          submenu: [
            {
              id: 'file-images-to-pdf',
              label: 'From Images…',
              click: () => {
                actions.command('imagesToPdf')
              }
            },
            {
              id: 'file-html-to-pdf',
              label: 'From HTML File…',
              click: () => {
                actions.command('htmlToPdf')
              }
            },
            {
              id: 'file-url-to-pdf',
              label: 'From Web Page…',
              click: () => {
                actions.command('urlToPdf')
              }
            },
            {
              id: 'file-office-to-pdf',
              label: 'From Office File (LibreOffice)…',
              click: () => {
                actions.command('officeToPdf')
              }
            }
          ]
        },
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
          id: 'file-save',
          label: 'Save',
          accelerator: 'CmdOrCtrl+S',
          enabled: menuState.dirty,
          click: () => {
            actions.command('save')
          }
        },
        {
          id: 'file-save-as',
          label: 'Save As…',
          accelerator: 'CmdOrCtrl+Shift+S',
          enabled: menuState.hasDocument,
          click: () => {
            actions.command('saveAs')
          }
        },
        {
          id: 'file-save-copy',
          label: 'Save a Copy…',
          enabled: menuState.hasDocument,
          click: () => {
            actions.command('saveCopy')
          }
        },
        { type: 'separator' },
        {
          id: 'file-export-text',
          label: 'Export',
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
            },
            {
              id: 'file-export-html',
              label: 'As HTML (.html)…',
              click: () => {
                actions.command('exportHtml')
              }
            },
            {
              id: 'file-export-docx',
              label: 'As Word Document (.docx, experimental)…',
              click: () => {
                actions.command('exportDocx')
              }
            },
            { type: 'separator' },
            {
              id: 'file-export-page-images',
              label: 'Pages as Images…',
              click: () => {
                actions.command('exportPageImages')
              }
            },
            {
              id: 'file-export-embedded-images',
              label: 'Embedded Images…',
              click: () => {
                actions.command('exportEmbeddedImages')
              }
            }
          ]
        },
        {
          id: 'file-merge',
          label: 'Merge Files…',
          click: () => {
            actions.command('mergeFiles')
          }
        },
        { type: 'separator' },
        {
          id: 'file-import-form',
          label: 'Import Form Data\u2026',
          click: () => {
            actions.command('importFormData')
          }
        },
        {
          id: 'file-export-form',
          label: 'Export Form Data\u2026',
          click: () => {
            actions.command('exportFormData')
          }
        },
        { type: 'separator' },
        {
          id: 'file-export-xfdf',
          label: 'Export Annotations…',
          click: () => {
            actions.command('exportXfdf')
          }
        },
        {
          id: 'file-import-xfdf',
          label: 'Import Annotations…',
          click: () => {
            actions.command('importXfdf')
          }
        },
        { type: 'separator' },
        {
          id: 'file-print',
          label: 'Print…',
          accelerator: 'CmdOrCtrl+P',
          enabled: menuState.hasDocument,
          click: () => {
            actions.command('print')
          }
        },
        { type: 'separator' },
        {
          id: 'file-properties',
          label: 'Document Properties…',
          accelerator: 'CmdOrCtrl+D',
          enabled: menuState.hasDocument,
          click: () => {
            actions.command('documentProperties')
          }
        },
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
    },
    {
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
    },
    {
      label: '&Document',
      submenu: [
        {
          id: 'doc-add-bookmark',
          label: 'Add Bookmark',
          accelerator: 'CmdOrCtrl+B',
          enabled: menuState.hasDocument,
          click: () => {
            actions.command('addBookmark')
          }
        },
        {
          id: 'doc-bookmarks-headings',
          label: 'Bookmarks from Headings…',
          enabled: menuState.hasDocument,
          click: () => {
            actions.command('bookmarksFromHeadings')
          }
        },
        { type: 'separator' },
        {
          id: 'doc-add-attachment',
          label: 'Add Attachment…',
          enabled: menuState.hasDocument,
          click: () => {
            actions.command('addAttachment')
          }
        },
        { type: 'separator' },
        {
          id: 'doc-compare',
          label: 'Compare Documents…',
          click: () => {
            actions.command('compareDocuments')
          }
        },
        {
          id: 'doc-compare-saved',
          label: 'Compare with Saved Version',
          enabled: menuState.hasDocument,
          click: () => {
            actions.command('compareWithSaved')
          }
        },
        { type: 'separator' },
        {
          id: 'doc-organize',
          label: 'Organize Pages',
          accelerator: 'CmdOrCtrl+Shift+O',
          click: () => {
            actions.command('organizePages')
          }
        },
        { type: 'separator' },
        {
          id: 'doc-insert-blank',
          label: 'Insert Blank Pages…',
          click: () => {
            actions.command('insertBlankPages')
          }
        },
        {
          id: 'doc-insert-file',
          label: 'Insert Pages from File…',
          click: () => {
            actions.command('insertFromFile')
          }
        },
        {
          id: 'doc-duplicate-pages',
          label: 'Duplicate Pages',
          click: () => {
            actions.command('duplicatePages')
          }
        },
        {
          id: 'doc-move-pages',
          label: 'Move Pages…',
          click: () => {
            actions.command('movePages')
          }
        },
        {
          id: 'doc-extract-pages',
          label: 'Extract Pages…',
          click: () => {
            actions.command('extractPages')
          }
        },
        {
          id: 'doc-split',
          label: 'Split Document…',
          click: () => {
            actions.command('splitDocument')
          }
        },
        {
          id: 'doc-delete-pages',
          label: 'Delete Pages',
          click: () => {
            actions.command('deletePages')
          }
        },
        { type: 'separator' },
        {
          id: 'doc-crop',
          label: 'Crop Pages…',
          click: () => {
            actions.command('cropPages')
          }
        },
        {
          id: 'doc-resize',
          label: 'Resize Pages\u2026',
          click: () => {
            actions.command('resizePagesDialog')
          }
        },
        {
          id: 'doc-nup',
          label: 'Pages per Sheet (N-up)\u2026',
          click: () => {
            actions.command('nUp')
          }
        },
        {
          id: 'doc-page-labels',
          label: 'Page Labels\u2026',
          click: () => {
            actions.command('pageLabels')
          }
        },
        { type: 'separator' },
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
        },
        { type: 'separator' },
        {
          id: 'doc-prepare-form',
          label: 'Prepare Form',
          click: () => {
            actions.command('prepareForm')
          }
        },
        {
          id: 'doc-reset-form',
          label: 'Reset Form',
          click: () => {
            actions.command('resetForm')
          }
        },
        {
          id: 'doc-flatten-form',
          label: 'Flatten Form Fields',
          click: () => {
            actions.command('flattenForm')
          }
        },
        { type: 'separator' },
        {
          id: 'doc-flatten-all',
          label: 'Flatten All Annotations',
          click: () => {
            actions.command('flattenAll')
          }
        },
        {
          id: 'doc-flatten-selected',
          label: 'Flatten Selected Annotations',
          click: () => {
            actions.command('flattenSelected')
          }
        },
        { type: 'separator' },
        {
          label: 'Watermark',
          submenu: [
            {
              id: 'doc-add-watermark',
              label: 'Add Watermark…',
              click: () => {
                actions.command('addWatermark')
              }
            },
            {
              id: 'doc-remove-watermarks',
              label: 'Remove Folio Watermarks',
              click: () => {
                actions.command('removeWatermarks')
              }
            }
          ]
        },
        {
          label: 'Header && Footer',
          submenu: [
            {
              id: 'doc-add-header-footer',
              label: 'Add Header && Footer…',
              click: () => {
                actions.command('addHeaderFooter')
              }
            },
            {
              id: 'doc-add-page-numbers',
              label: 'Add Page Numbers…',
              click: () => {
                actions.command('addPageNumbers')
              }
            },
            {
              id: 'doc-remove-header-footer',
              label: 'Remove Folio Headers && Footers',
              click: () => {
                actions.command('removeHeaderFooter')
              }
            }
          ]
        },
        {
          label: 'Background',
          submenu: [
            {
              id: 'doc-add-background',
              label: 'Add Background…',
              click: () => {
                actions.command('addBackground')
              }
            },
            {
              id: 'doc-remove-backgrounds',
              label: 'Remove Folio Backgrounds',
              click: () => {
                actions.command('removeBackgrounds')
              }
            }
          ]
        },
        {
          label: 'Bates Numbering',
          submenu: [
            {
              id: 'doc-add-bates',
              label: 'Add Bates Numbers…',
              click: () => {
                actions.command('addBates')
              }
            },
            {
              id: 'doc-remove-bates',
              label: 'Remove Folio Bates Numbers',
              click: () => {
                actions.command('removeBates')
              }
            }
          ]
        },
        {
          id: 'doc-apply-redactions',
          label: 'Apply Redactions…',
          click: () => {
            actions.command('applyRedactions')
          }
        },
        {
          id: 'doc-sanitize',
          label: 'Sanitize Document…',
          click: () => {
            actions.command('sanitizeDocument')
          }
        },
        { type: 'separator' },
        {
          id: 'doc-ocr',
          label: 'Recognize Text (OCR)…',
          click: () => {
            actions.command('recognizeText')
          }
        },
        {
          id: 'doc-security',
          label: 'Security…',
          click: () => {
            actions.command('documentSecurity')
          }
        },
        {
          id: 'doc-optimize',
          label: 'Optimize File Size…',
          click: () => {
            actions.command('optimizeDocument')
          }
        },
        { type: 'separator' },
        {
          id: 'doc-sign-certificate',
          label: 'Sign with Certificate…',
          click: () => {
            actions.command('signWithCertificate')
          }
        },
        {
          id: 'doc-flatten-signatures',
          label: 'Flatten Signatures',
          click: () => {
            actions.command('flattenSignatures')
          }
        }
      ]
    },
    {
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
    },
    { role: 'windowMenu' },
    {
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
          id: 'help-about',
          label: 'About Folio',
          click: () => {
            actions.about()
          }
        }
      ]
    }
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

/**
 * Shortcuts that can't be changed: Undo and Redo, which Windows and Linux
 * handle in the page so text fields keep their own (see undoItems), and
 * the palette's and the shortcut editor's own, so they can always be found.
 */
export const FIXED_SHORTCUTS: ReadonlySet<string> = new Set([
  'edit-undo',
  'edit-redo',
  'view-command-palette',
  'help-shortcuts'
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
