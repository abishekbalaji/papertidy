import { Button } from '@/components/ui/button'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle
} from '@/components/ui/dialog'
import { cancelOpenExternal, confirmOpenExternal, useLinkPrompt } from './links'

/** "Open this link?" for http(s)/mailto links in a PDF. */
export function ExternalLinkDialog(): React.JSX.Element | null {
  const url = useLinkPrompt((s) => s.url)
  if (!url) return null
  const isMail = url.startsWith('mailto:')
  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open) cancelOpenExternal()
      }}
    >
      <DialogContent data-testid="external-link-dialog">
        <DialogHeader>
          <DialogTitle>{isMail ? 'Open your email app?' : 'Open this link in your browser?'}</DialogTitle>
          <DialogDescription>This document links to:</DialogDescription>
        </DialogHeader>
        <p className="rounded-md bg-muted p-2 font-mono text-sm break-all" data-testid="external-link-url">
          {url}
        </p>
        <DialogFooter>
          <Button variant="outline" onClick={cancelOpenExternal}>
            Cancel
          </Button>
          <Button autoFocus onClick={() => void confirmOpenExternal()}>
            Open
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
