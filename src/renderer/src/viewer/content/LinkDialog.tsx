import { useState } from 'react'
import { openableExternalUrl } from '@shared/constants'
import type { EditCommand, LinkEditTarget } from '@shared/engine-types'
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
import type { CommandBus } from '../../state/commands'
import { contentEdit, type LinkDialogState } from './content-store'

/**
 * Where a link goes (M8): a page of this document, or a web or mail
 * address (http, https, mailto: what the viewer will open, D-021).
 */
export function LinkDialog({
  state,
  pageCount,
  commands
}: {
  state: LinkDialogState
  pageCount: number
  commands: CommandBus
}): React.JSX.Element {
  const start = state.target && state.target.kind !== 'other' ? state.target : null
  const [kind, setKind] = useState<'page' | 'uri'>(start?.kind === 'uri' ? 'uri' : 'page')
  const [page, setPage] = useState(String((start?.kind === 'page' ? start.page : state.page) + 1))
  const [uri, setUri] = useState(start?.kind === 'uri' ? start.uri : 'https://')
  const [error, setError] = useState<string | null>(null)
  const close = (): void => {
    contentEdit.linkDialog(null)
  }

  const save = async (): Promise<void> => {
    let target: LinkEditTarget
    if (kind === 'page') {
      const n = Number(page)
      if (!Number.isInteger(n) || n < 1 || n > pageCount) {
        setError(`Enter a page number from 1 to ${pageCount}.`)
        return
      }
      target = { kind: 'page', page: n - 1 }
    } else {
      const ok = openableExternalUrl(/^[a-z][a-z0-9+.-]*:/i.test(uri.trim()) ? uri : `https://${uri.trim()}`)
      if (!ok) {
        setError('Enter a web address (https://…) or an email address (mailto:…).')
        return
      }
      target = { kind: 'uri', uri: ok }
    }
    const cmd: EditCommand =
      state.id === null
        ? { kind: 'addLink', page: state.page, rect: state.rect, target }
        : { kind: 'editLink', page: state.page, id: state.id, target }
    const r = await commands.runEdit(state.docId, cmd)
    if (!r.ok) return
    const id = state.id ?? r.value.created[0]
    if (id !== undefined) contentEdit.select(state.docId, state.page, id, 'link')
    close()
  }

  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open) close()
      }}
    >
      <DialogContent data-testid="link-dialog" className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>{state.id === null ? 'Add a link' : 'Change the link'}</DialogTitle>
          <DialogDescription>Where clicking this area of the page goes.</DialogDescription>
        </DialogHeader>
        <form
          className="flex flex-col gap-3 text-sm"
          onSubmit={(e) => {
            e.preventDefault()
            void save()
          }}
        >
          <label className="flex items-center gap-2">
            <input
              type="radio"
              name="link-kind"
              data-testid="link-kind-page"
              checked={kind === 'page'}
              onChange={() => {
                setKind('page')
                setError(null)
              }}
            />
            A page of this document
            <Input
              aria-label="Page number"
              data-testid="link-page"
              inputMode="numeric"
              className="ml-auto h-8 w-20"
              value={page}
              onFocus={() => {
                setKind('page')
              }}
              onChange={(e) => {
                setPage(e.target.value)
                setError(null)
              }}
            />
            <span className="text-muted-foreground">of {pageCount}</span>
          </label>
          <label className="flex items-center gap-2">
            <input
              type="radio"
              name="link-kind"
              data-testid="link-kind-uri"
              checked={kind === 'uri'}
              onChange={() => {
                setKind('uri')
                setError(null)
              }}
            />
            A web or email address
          </label>
          <Input
            aria-label="Address"
            data-testid="link-uri"
            value={uri}
            onFocus={() => {
              setKind('uri')
            }}
            onChange={(e) => {
              setUri(e.target.value)
              setError(null)
            }}
          />
          {state.target?.kind === 'other' && (
            <p className="text-xs text-muted-foreground">
              This link goes somewhere PaperTidy can’t show (a named place or another file); saving replaces
              it.
            </p>
          )}
          {error && (
            <p className="text-xs text-destructive" data-testid="link-error">
              {error}
            </p>
          )}
          <DialogFooter>
            <Button type="button" variant="outline" onClick={close}>
              Cancel
            </Button>
            <Button type="submit" data-testid="link-save">
              {state.id === null ? 'Add link' : 'Save'}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  )
}
