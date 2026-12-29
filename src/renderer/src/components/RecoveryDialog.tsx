import { useEffect, useState } from 'react'
import type { RecoveryEntry } from '@shared/ipc'
import { Button } from '@/components/ui/button'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle
} from '@/components/ui/dialog'
import type { DocumentController } from '../state/documents'
import type { RecoveryAutosaver } from '../state/recovery'

const time = new Intl.DateTimeFormat(undefined, { dateStyle: 'medium', timeStyle: 'short' })

/**
 * Shown at startup when an earlier run didn't quit cleanly and left unsaved
 * changes behind (M3 crash recovery). Restore opens them as unsaved tabs of
 * their original files; Discard deletes them. A choice is required.
 */
export function RecoveryDialog({
  docs,
  autosaver
}: {
  docs: DocumentController
  autosaver: RecoveryAutosaver
}): React.JSX.Element | null {
  const [entries, setEntries] = useState<readonly RecoveryEntry[]>([])
  const [busy, setBusy] = useState(false)

  useEffect(() => {
    void window.papertidy.recovery.pending().then(setEntries)
  }, [])

  if (entries.length === 0) return null

  async function restore(): Promise<void> {
    setBusy(true)
    for (const e of entries) {
      const r = await window.papertidy.recovery.restore(e.id)
      if (!r) continue
      if (r.handle) autosaver.adoptRestored(await docs.openRecovered(r.handle, r.bytes), r.handle.id)
      // A document that had no file comes back as one without a file (M5); its old entry goes.
      else {
        await docs.openNew(r.name, r.bytes)
        await window.papertidy.recovery.discard(e.id)
      }
    }
    setEntries([])
  }

  async function discard(): Promise<void> {
    setBusy(true)
    for (const e of entries) await window.papertidy.recovery.discard(e.id)
    setEntries([])
  }

  return (
    <Dialog open>
      <DialogContent
        showCloseButton={false}
        data-testid="recovery-dialog"
        onEscapeKeyDown={(ev) => {
          ev.preventDefault()
        }}
        onInteractOutside={(ev) => {
          ev.preventDefault()
        }}
      >
        <DialogHeader>
          <DialogTitle>Recover unsaved changes?</DialogTitle>
          <DialogDescription>
            PaperTidy closed before {entries.length === 1 ? 'this document was' : 'these documents were'}{' '}
            saved. Restored documents open with their changes, still unsaved.
          </DialogDescription>
        </DialogHeader>
        <ul className="max-h-60 space-y-2 overflow-y-auto text-sm">
          {entries.map((e) => (
            <li key={e.id} data-testid="recovery-entry">
              <div className="font-medium">{e.name}</div>
              <div className="truncate text-xs text-muted-foreground" title={e.path}>
                {e.untitled ? 'Never saved' : e.path} · {time.format(e.savedAt)}
              </div>
            </li>
          ))}
        </ul>
        <DialogFooter>
          <Button variant="outline" disabled={busy} onClick={() => void discard()}>
            Discard
          </Button>
          <Button disabled={busy} onClick={() => void restore()}>
            Restore
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
