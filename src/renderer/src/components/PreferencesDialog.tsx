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
import { Label } from '@/components/ui/label'
import type { Settings } from '@shared/ipc'

const INTERVALS = [5, 15, 30, 60, 120, 300, 600] as const

const intervalLabel = (s: number): string =>
  s < 60 ? `Every ${s} seconds` : s === 60 ? 'Every minute' : `Every ${s / 60} minutes`

/** Edit > Preferences… (M4): the settings that have no other place in the UI. */
export function PreferencesDialog({
  settings,
  onClose
}: {
  settings: Settings
  onClose: () => void
}): React.JSX.Element {
  const [author, setAuthor] = useState(settings.annotationAuthor)
  const [keepBackup, setKeepBackup] = useState(settings.keepBackupOnSave)
  const [interval, setRecoveryInterval] = useState(settings.recoveryIntervalSec)

  const save = async (): Promise<void> => {
    await window.folio.settings.update({
      annotationAuthor: author,
      keepBackupOnSave: keepBackup,
      recoveryIntervalSec: interval
    })
    onClose()
  }

  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open) onClose()
      }}
    >
      <DialogContent data-testid="preferences-dialog">
        <DialogHeader>
          <DialogTitle>Preferences</DialogTitle>
          <DialogDescription>These apply to every document.</DialogDescription>
        </DialogHeader>
        <form
          className="flex flex-col gap-4"
          onSubmit={(e) => {
            e.preventDefault()
            void save()
          }}
        >
          <div className="flex flex-col gap-1.5">
            <Label htmlFor="pref-author">Author name for comments and markup</Label>
            <Input
              id="pref-author"
              data-testid="pref-author"
              value={author}
              maxLength={100}
              onChange={(e) => {
                setAuthor(e.target.value)
              }}
            />
          </div>
          <label className="flex items-center gap-2 text-sm">
            <input
              type="checkbox"
              data-testid="pref-backup"
              checked={keepBackup}
              onChange={(e) => {
                setKeepBackup(e.target.checked)
              }}
            />
            Keep a backup (.bak) of the previous version when saving
          </label>
          <div className="flex flex-col gap-1.5">
            <Label htmlFor="pref-recovery">Save recovery copies of unsaved changes</Label>
            <select
              id="pref-recovery"
              data-testid="pref-recovery"
              className="h-9 rounded-md border bg-background px-2 text-sm"
              value={interval}
              onChange={(e) => {
                setRecoveryInterval(Number(e.target.value))
              }}
            >
              {INTERVALS.map((s) => (
                <option key={s} value={s}>
                  {intervalLabel(s)}
                </option>
              ))}
            </select>
          </div>
          <DialogFooter>
            <Button type="button" variant="outline" onClick={onClose}>
              Cancel
            </Button>
            <Button type="submit" data-testid="pref-save">
              Save
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  )
}
