import { useState } from 'react'
import { Button } from '@/components/ui/button'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle
} from '@/components/ui/dialog'
import { Input } from '@/components/ui/input'
import { DEFAULT_HTML_PDF, webAddress, type HtmlPdfOptions } from '@shared/convert/convert'
import type { DocumentController } from '../../state/documents'
import { convertDialog, htmlToPdf, useConvertDialog } from './html-office'

/** File > Create PDF > From HTML File… or From Web Page…: the page options (and the address). */
function HtmlDialog({ mode, docs }: { mode: 'file' | 'url'; docs: DocumentController }): React.JSX.Element {
  const [opts, setOpts] = useState<HtmlPdfOptions>(DEFAULT_HTML_PDF)
  const [address, setAddress] = useState('')
  const url = mode === 'url' ? webAddress(address) : null
  const problem =
    mode === 'url' && address.trim() !== '' && url === null ? 'Enter a web address (http or https).' : null
  const ready = mode === 'file' || url !== null
  return (
    <Dialog
      open
      onOpenChange={(o) => {
        if (!o) convertDialog.close()
      }}
    >
      <DialogContent data-testid="html-dialog" className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>
            {mode === 'url' ? 'Create PDF from Web Page' : 'Create PDF from HTML File'}
          </DialogTitle>
          <DialogDescription>
            {mode === 'url'
              ? 'PaperTidy loads this page from the internet in a separate, isolated window (its scripts run there) and discards it afterwards.'
              : 'The file is laid out offline: its scripts don’t run, and only files from its own folder are used.'}
          </DialogDescription>
        </DialogHeader>
        <form
          className="flex flex-col gap-3"
          onSubmit={(e) => {
            e.preventDefault()
            if (!ready) return
            convertDialog.close()
            void htmlToPdf(docs, mode === 'url' && url ? { kind: 'url', url } : { kind: 'file' }, opts)
          }}
        >
          {mode === 'url' && (
            <label className="flex flex-col gap-1 text-sm">
              Address
              <Input
                data-testid="html-url"
                autoFocus
                placeholder="https://example.com/article"
                value={address}
                onChange={(e) => {
                  setAddress(e.target.value)
                }}
              />
            </label>
          )}
          <div className="grid grid-cols-[7rem_1fr] items-center gap-2 text-sm">
            <span>Page size</span>
            <select
              data-testid="html-page-size"
              className="h-8 rounded-md border bg-background px-2 text-sm"
              value={opts.pageSize}
              onChange={(e) => {
                setOpts((o) => ({ ...o, pageSize: e.target.value as HtmlPdfOptions['pageSize'] }))
              }}
            >
              <option value="A4">A4</option>
              <option value="Letter">Letter</option>
              <option value="Legal">Legal</option>
            </select>
            <span>Margins</span>
            <select
              data-testid="html-margins"
              className="h-8 rounded-md border bg-background px-2 text-sm"
              value={opts.margins}
              onChange={(e) => {
                setOpts((o) => ({ ...o, margins: e.target.value as HtmlPdfOptions['margins'] }))
              }}
            >
              <option value="default">Normal</option>
              <option value="none">None</option>
            </select>
          </div>
          <label className="flex items-center gap-2 text-sm">
            <input
              type="checkbox"
              data-testid="html-landscape"
              checked={opts.landscape}
              onChange={(e) => {
                const landscape = e.target.checked
                setOpts((o) => ({ ...o, landscape }))
              }}
            />
            Landscape
          </label>
          <label className="flex items-center gap-2 text-sm">
            <input
              type="checkbox"
              data-testid="html-background"
              checked={opts.background}
              onChange={(e) => {
                const background = e.target.checked
                setOpts((o) => ({ ...o, background }))
              }}
            />
            Print background colours and images
          </label>
          {problem && (
            <p className="text-sm text-destructive" data-testid="html-problem">
              {problem}
            </p>
          )}
          <DialogFooter>
            <Button
              type="button"
              variant="outline"
              onClick={() => {
                convertDialog.close()
              }}
            >
              Cancel
            </Button>
            <Button type="submit" data-testid="html-go" disabled={!ready}>
              {mode === 'url' ? 'Create PDF' : 'Choose File…'}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  )
}

/** LibreOffice isn't installed: what to do. */
function NoOfficeDialog(): React.JSX.Element {
  return (
    <Dialog
      open
      onOpenChange={(o) => {
        if (!o) convertDialog.close()
      }}
    >
      <DialogContent data-testid="no-office-dialog" className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>LibreOffice Is Needed</DialogTitle>
          <DialogDescription>
            PaperTidy turns Word, Excel, PowerPoint and OpenDocument files into PDFs with LibreOffice, which
            isn’t installed on this computer.
          </DialogDescription>
        </DialogHeader>
        <p className="text-sm">
          Install LibreOffice (free, from libreoffice.org), then choose this again. PaperTidy finds it by
          itself; nothing else is needed.
        </p>
        <DialogFooter>
          <Button
            data-testid="no-office-close"
            onClick={() => {
              convertDialog.close()
            }}
          >
            OK
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}

export function ConvertDialogs({ docs }: { docs: DocumentController }): React.JSX.Element | null {
  const open = useConvertDialog((s) => s.open)
  if (open === 'noOffice') return <NoOfficeDialog />
  if (open === 'file' || open === 'url') return <HtmlDialog key={open} mode={open} docs={docs} />
  return null
}
