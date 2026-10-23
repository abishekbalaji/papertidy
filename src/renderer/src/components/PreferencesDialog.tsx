import { useEffect, useState } from 'react'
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
import type { SignatureLibrary } from '@shared/signatures'
import { DigitalIdsSection } from '@/viewer/certsign/DigitalIds'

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
  const [encrypt, setEncrypt] = useState(settings.encryptSignatures)
  const [flatten, setFlatten] = useState(settings.flattenSignaturesOnSave)
  const [library, setLibrary] = useState<SignatureLibrary | null>(null)
  useEffect(() => {
    let live = true
    void window.folio.signatures.list().then((l) => {
      if (live) setLibrary(l)
    })
    return () => {
      live = false
    }
  }, [])

  const save = async (): Promise<void> => {
    await window.folio.settings.update({
      annotationAuthor: author,
      keepBackupOnSave: keepBackup,
      recoveryIntervalSec: interval,
      encryptSignatures: encrypt,
      flattenSignaturesOnSave: flatten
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
      <DialogContent data-testid="preferences-dialog" className="max-h-[90vh] overflow-y-auto sm:max-w-xl">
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
          <fieldset className="flex flex-col gap-1.5" data-testid="pref-signatures">
            <legend className="mb-1.5 text-sm font-medium">Signatures</legend>
            <label className="flex items-center gap-2 text-sm">
              <input
                type="checkbox"
                data-testid="pref-flatten-signatures"
                checked={flatten}
                onChange={(e) => {
                  setFlatten(e.target.checked)
                }}
              />
              Flatten signatures when saving (they can’t be moved or removed in the saved file)
            </label>
            <label className="flex items-center gap-2 text-sm">
              <input
                type="checkbox"
                data-testid="pref-encrypt-signatures"
                checked={encrypt && library?.encryptionAvailable !== false}
                disabled={library?.encryptionAvailable === false}
                onChange={(e) => {
                  setEncrypt(e.target.checked)
                }}
              />
              Encrypt my saved signatures with the system keychain
            </label>
            {library?.encryptionAvailable === false && (
              <p className="text-xs text-muted-foreground" data-testid="pref-signatures-plain">
                This system has no keychain Folio can use, so saved signatures are stored unencrypted in
                Folio’s settings folder.
              </p>
            )}
            {library?.locked && (
              <div
                className="flex items-center gap-2 text-xs text-destructive"
                data-testid="pref-signatures-locked"
              >
                <span>Your saved signatures were encrypted with a keychain this system can’t open.</span>
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  onClick={() => {
                    void window.folio.signatures
                      .clear()
                      .then(() => window.folio.signatures.list())
                      .then(setLibrary)
                  }}
                >
                  Delete them
                </Button>
              </div>
            )}
          </fieldset>
          <DigitalIdsSection />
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
