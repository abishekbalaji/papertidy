import { type MenuItemConstructorOptions } from 'electron'
import type { MenuContext } from './menu-context'

export function fileMenu({ recent, menuState, actions, isMac }: MenuContext): MenuItemConstructorOptions {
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

  return {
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
  }
}
