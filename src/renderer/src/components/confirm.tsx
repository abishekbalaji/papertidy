import { create } from 'zustand'
import { Button } from '@/components/ui/button'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle
} from '@/components/ui/dialog'

interface Ask {
  readonly title: string
  readonly body: string
  readonly ok: string
  readonly resolve: (yes: boolean) => void
}

const useConfirm = create<{ readonly ask: Ask | null }>(() => ({ ask: null }))

/** Asks in an in-app dialog; true when the user chose `ok`. One question at a time. */
export function confirm(title: string, body: string, ok: string): Promise<boolean> {
  useConfirm.getState().ask?.resolve(false)
  return new Promise((resolve) => {
    useConfirm.setState({ ask: { title, body, ok, resolve } })
  })
}

function answer(yes: boolean): void {
  const a = useConfirm.getState().ask
  useConfirm.setState({ ask: null })
  a?.resolve(yes)
}

export function ConfirmDialog(): React.JSX.Element | null {
  const ask = useConfirm((s) => s.ask)
  if (!ask) return null
  return (
    <Dialog
      open
      onOpenChange={(o) => {
        if (!o) answer(false)
      }}
    >
      <DialogContent data-testid="confirm-dialog" className="max-w-md">
        <DialogHeader>
          <DialogTitle>{ask.title}</DialogTitle>
          <DialogDescription>{ask.body}</DialogDescription>
        </DialogHeader>
        <DialogFooter>
          <Button
            type="button"
            variant="outline"
            data-testid="confirm-cancel"
            onClick={() => {
              answer(false)
            }}
          >
            Cancel
          </Button>
          <Button
            type="button"
            data-testid="confirm-ok"
            onClick={() => {
              answer(true)
            }}
          >
            {ask.ok}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
