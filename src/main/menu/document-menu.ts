import { type MenuItemConstructorOptions } from 'electron'
import type { MenuContext } from './menu-context'

export function documentMenu({ menuState, actions }: MenuContext): MenuItemConstructorOptions {
  return {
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
            label: 'Remove PaperTidy Watermarks',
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
            label: 'Remove PaperTidy Headers && Footers',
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
            label: 'Remove PaperTidy Backgrounds',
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
            label: 'Remove PaperTidy Bates Numbers',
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
  }
}
