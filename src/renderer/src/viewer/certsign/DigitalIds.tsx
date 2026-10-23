import { useCallback, useEffect, useRef, useState } from 'react'
import { toast } from 'sonner'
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
import {
  certificateCurrent,
  checkNewId,
  IDENTITY_PROBLEM_TEXT,
  MIN_PASSPHRASE,
  type DigitalId,
  type DigitalIdList
} from '@shared/digital-signatures'

/**
 * Digital IDs (M9): the list in Preferences, and the dialogs that create,
 * import and unlock one. Private keys and passphrases go straight to main;
 * the renderer only sees certificates.
 */

/** An IPC rejection's own message, without Electron's "Error invoking remote method…" prefix. */
export function ipcMessage(e: unknown): string {
  const m = e instanceof Error ? e.message : String(e)
  return m.replace(/^Error invoking remote method '[^']+': (?:\w*Error: )?/, '')
}

export const shortDate = (iso: string): string =>
  new Date(iso).toLocaleDateString(undefined, { year: 'numeric', month: 'short', day: 'numeric' })

/** "Self-signed" or "Issued by X". */
export function issuerText(id: DigitalId): string {
  return id.certificate.selfSigned ? 'Self-signed' : `Issued by ${id.certificate.issuer}`
}

/** The Digital IDs, kept fresh: `reload` after a change. */
export function useDigitalIds(): { list: DigitalIdList | null; reload: () => Promise<DigitalIdList> } {
  const [list, setList] = useState<DigitalIdList | null>(null)
  const reload = useCallback(async () => {
    const l = await window.folio.identities.list()
    setList(l)
    return l
  }, [])
  useEffect(() => {
    let live = true
    void window.folio.identities.list().then((l) => {
      if (live) setList(l)
    })
    return () => {
      live = false
    }
  }, [])
  return { list, reload }
}

function RememberBox({
  canRemember,
  checked,
  onChange,
  testId
}: {
  canRemember: boolean
  checked: boolean
  onChange: (v: boolean) => void
  testId: string
}): React.JSX.Element {
  return (
    <label className="flex items-start gap-2 text-sm">
      <input
        type="checkbox"
        className="mt-0.5"
        data-testid={testId}
        checked={checked && canRemember}
        disabled={!canRemember}
        onChange={(e) => {
          onChange(e.target.checked)
        }}
      />
      <span>
        Remember the passphrase on this computer
        <span className="block text-xs text-muted-foreground">
          {canRemember
            ? 'Stored encrypted with the system keychain. Otherwise Folio asks once per session.'
            : 'This system has no keychain Folio can use, so Folio asks once per session.'}
        </span>
      </span>
    </label>
  )
}

/** Create a self-signed Digital ID. */
export function CreateIdDialog({
  canRemember,
  onDone,
  onCancel
}: {
  canRemember: boolean
  onDone: (id: DigitalId) => void
  onCancel: () => void
}): React.JSX.Element {
  const [name, setName] = useState('')
  const [email, setEmail] = useState('')
  const [organization, setOrganization] = useState('')
  const [years, setYears] = useState(5)
  const [passphrase, setPassphrase] = useState('')
  const [again, setAgain] = useState('')
  const [remember, setRemember] = useState(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)

  const submit = async (): Promise<void> => {
    const spec = { name, email, organization, years, passphrase, remember: remember && canRemember }
    const problem = checkNewId(spec) ?? (passphrase !== again ? 'The passphrases don’t match.' : null)
    if (problem) {
      setError(problem)
      return
    }
    setBusy(true)
    setError(null)
    try {
      onDone(await window.folio.identities.create(spec))
    } catch (e) {
      setError(ipcMessage(e))
      setBusy(false)
    }
  }

  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open && !busy) onCancel()
      }}
    >
      <DialogContent data-testid="create-id-dialog">
        <DialogHeader>
          <DialogTitle>Create a Digital ID</DialogTitle>
          <DialogDescription>
            A self-signed ID: anyone can check that a document is unchanged since you signed it, and they can
            trust that it was you once they have your certificate (Preferences › Digital IDs › Export
            certificate).
          </DialogDescription>
        </DialogHeader>
        <form
          className="flex flex-col gap-3"
          onSubmit={(e) => {
            e.preventDefault()
            // The dialog is portalled, but React events still bubble to an outer form.
            e.stopPropagation()
            void submit()
          }}
        >
          <div className="flex flex-col gap-1.5">
            <Label htmlFor="id-name">Name</Label>
            <Input
              id="id-name"
              data-testid="id-name"
              value={name}
              maxLength={64}
              autoFocus
              onChange={(e) => {
                setName(e.target.value)
              }}
            />
          </div>
          <div className="grid grid-cols-2 gap-3">
            <div className="flex flex-col gap-1.5">
              <Label htmlFor="id-email">Email (optional)</Label>
              <Input
                id="id-email"
                data-testid="id-email"
                type="email"
                value={email}
                maxLength={128}
                onChange={(e) => {
                  setEmail(e.target.value)
                }}
              />
            </div>
            <div className="flex flex-col gap-1.5">
              <Label htmlFor="id-org">Organization (optional)</Label>
              <Input
                id="id-org"
                data-testid="id-org"
                value={organization}
                maxLength={64}
                onChange={(e) => {
                  setOrganization(e.target.value)
                }}
              />
            </div>
          </div>
          <div className="flex flex-col gap-1.5">
            <Label htmlFor="id-years">Valid for</Label>
            <select
              id="id-years"
              data-testid="id-years"
              className="h-9 rounded-md border bg-background px-2 text-sm"
              value={years}
              onChange={(e) => {
                setYears(Number(e.target.value))
              }}
            >
              {[1, 2, 3, 5, 10, 20].map((y) => (
                <option key={y} value={y}>
                  {y === 1 ? '1 year' : `${y} years`}
                </option>
              ))}
            </select>
          </div>
          <div className="grid grid-cols-2 gap-3">
            <div className="flex flex-col gap-1.5">
              <Label htmlFor="id-pass">Passphrase</Label>
              <Input
                id="id-pass"
                data-testid="id-pass"
                type="password"
                value={passphrase}
                onChange={(e) => {
                  setPassphrase(e.target.value)
                }}
              />
            </div>
            <div className="flex flex-col gap-1.5">
              <Label htmlFor="id-pass2">Again</Label>
              <Input
                id="id-pass2"
                data-testid="id-pass2"
                type="password"
                value={again}
                onChange={(e) => {
                  setAgain(e.target.value)
                }}
              />
            </div>
          </div>
          <p className="text-xs text-muted-foreground">
            At least {MIN_PASSPHRASE} characters. It protects the private key; Folio can’t recover it.
          </p>
          <RememberBox
            canRemember={canRemember}
            checked={remember}
            onChange={setRemember}
            testId="id-remember"
          />
          {error && (
            <p className="text-sm text-destructive" data-testid="id-error" role="alert">
              {error}
            </p>
          )}
          <DialogFooter>
            <Button type="button" variant="outline" disabled={busy} onClick={onCancel}>
              Cancel
            </Button>
            <Button type="submit" data-testid="id-create" disabled={busy}>
              {busy ? 'Creating…' : 'Create'}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  )
}

/**
 * Asks for a passphrase: to import a file (`fileName`), or to unlock an ID
 * Folio has (`id`). `check` sends it to main and resolves to an error text,
 * or null when it worked.
 */
export function PassphraseDialog({
  title,
  description,
  canRemember,
  check,
  onDone,
  onCancel,
  confirmLabel = 'OK'
}: {
  title: string
  description: string
  canRemember: boolean
  check: (passphrase: string, remember: boolean) => Promise<string | null>
  onDone: () => void
  onCancel: () => void
  confirmLabel?: string
}): React.JSX.Element {
  const [passphrase, setPassphrase] = useState('')
  const [remember, setRemember] = useState(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const submit = async (): Promise<void> => {
    setBusy(true)
    setError(null)
    try {
      const problem = await check(passphrase, remember && canRemember)
      if (problem === null) {
        onDone()
        return
      }
      setError(problem)
    } catch (e) {
      setError(ipcMessage(e))
    }
    setBusy(false)
  }
  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open && !busy) onCancel()
      }}
    >
      <DialogContent data-testid="passphrase-dialog">
        <DialogHeader>
          <DialogTitle>{title}</DialogTitle>
          <DialogDescription>{description}</DialogDescription>
        </DialogHeader>
        <form
          className="flex flex-col gap-3"
          onSubmit={(e) => {
            e.preventDefault()
            e.stopPropagation()
            void submit()
          }}
        >
          <div className="flex flex-col gap-1.5">
            <Label htmlFor="pp-pass">Passphrase</Label>
            <Input
              id="pp-pass"
              data-testid="pp-pass"
              type="password"
              autoFocus
              value={passphrase}
              onChange={(e) => {
                setPassphrase(e.target.value)
              }}
            />
          </div>
          <RememberBox
            canRemember={canRemember}
            checked={remember}
            onChange={setRemember}
            testId="pp-remember"
          />
          {error && (
            <p className="text-sm text-destructive" data-testid="pp-error" role="alert">
              {error}
            </p>
          )}
          <DialogFooter>
            <Button type="button" variant="outline" disabled={busy} onClick={onCancel}>
              Cancel
            </Button>
            <Button type="submit" data-testid="pp-ok" disabled={busy}>
              {confirmLabel}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  )
}

/** Picks a .p12/.pfx and imports it after asking for its passphrase. `onDone` gets the ID. */
export function useImportId(
  canRemember: boolean,
  onDone: (id: DigitalId) => void
): {
  start: () => Promise<void>
  dialog: React.JSX.Element | null
} {
  const [picked, setPicked] = useState<{ token: string; name: string } | null>(null)
  const start = async (): Promise<void> => {
    try {
      const p = await window.folio.identities.pickFile()
      if (p) setPicked(p)
    } catch (e) {
      toast.error('Couldn’t read that file', { description: ipcMessage(e) })
    }
  }
  const imported = useRef<DigitalId | null>(null)
  const dialog = picked ? (
    <PassphraseDialog
      title="Import a Digital ID"
      description={`Enter the passphrase of ${picked.name}.`}
      canRemember={canRemember}
      confirmLabel="Import"
      check={async (passphrase, remember) => {
        const r = await window.folio.identities.import(picked.token, passphrase, remember)
        if (!r.ok) return IDENTITY_PROBLEM_TEXT[r.problem]
        imported.current = r.id
        return null
      }}
      onDone={() => {
        setPicked(null)
        if (imported.current) onDone(imported.current)
        imported.current = null
      }}
      onCancel={() => {
        setPicked(null)
      }}
    />
  ) : null
  return { start, dialog }
}

/** Preferences › Digital IDs. Changes apply at once (not on the Preferences Save). */
export function DigitalIdsSection(): React.JSX.Element {
  const { list, reload } = useDigitalIds()
  const [creating, setCreating] = useState(false)
  const [removing, setRemoving] = useState<DigitalId | null>(null)
  const canRemember = list?.canRemember ?? false
  const importer = useImportId(canRemember, (id) => {
    toast.success(`Imported ${id.certificate.commonName}`)
    void reload()
  })

  const exportCert = async (id: DigitalId): Promise<void> => {
    try {
      const name = await window.folio.identities.exportCertificate(id.id)
      if (name)
        toast.success(`Saved ${name}`, { description: 'Give it to people who check your signatures.' })
    } catch (e) {
      toast.error('Couldn’t export the certificate', { description: ipcMessage(e) })
    }
  }

  return (
    <fieldset className="flex flex-col gap-2" data-testid="pref-digital-ids">
      <legend className="mb-1.5 text-sm font-medium">Digital IDs (for certificate signatures)</legend>
      {list && list.ids.length === 0 && (
        <p className="text-xs text-muted-foreground" data-testid="ids-empty">
          No Digital IDs yet. Create one, or import a .p12 or .pfx file from your organization or a
          certificate authority.
        </p>
      )}
      <ul className="flex flex-col gap-1.5">
        {list?.ids.map((id) => {
          const current = certificateCurrent(id.certificate)
          return (
            <li
              key={id.id}
              className="flex items-center gap-2 rounded-md border px-2 py-1.5 text-sm"
              data-testid="id-row"
              data-name={id.certificate.commonName}
            >
              <div className="min-w-0 flex-1">
                <div className="truncate font-medium">
                  {id.certificate.commonName}
                  {id.certificate.email && (
                    <span className="font-normal text-muted-foreground"> · {id.certificate.email}</span>
                  )}
                </div>
                <div className={`truncate text-xs ${current ? 'text-muted-foreground' : 'text-destructive'}`}>
                  {issuerText(id)} · {current ? 'expires' : 'expired'} {shortDate(id.certificate.notAfter)}
                  {id.remembered ? ' · passphrase remembered' : ''}
                </div>
              </div>
              <Button type="button" variant="ghost" size="sm" onClick={() => void exportCert(id)}>
                Export certificate
              </Button>
              {id.remembered && (
                <Button
                  type="button"
                  variant="ghost"
                  size="sm"
                  data-testid="id-forget"
                  onClick={() => {
                    void window.folio.identities.forget(id.id).then(reload)
                  }}
                >
                  Forget passphrase
                </Button>
              )}
              <Button
                type="button"
                variant="ghost"
                size="sm"
                data-testid="id-remove"
                onClick={() => {
                  setRemoving(id)
                }}
              >
                Remove
              </Button>
            </li>
          )
        })}
      </ul>
      <div className="flex gap-2">
        <Button
          type="button"
          variant="outline"
          size="sm"
          data-testid="ids-create"
          onClick={() => {
            setCreating(true)
          }}
        >
          Create…
        </Button>
        <Button
          type="button"
          variant="outline"
          size="sm"
          data-testid="ids-import"
          onClick={() => void importer.start()}
        >
          Import…
        </Button>
      </div>
      {creating && (
        <CreateIdDialog
          canRemember={canRemember}
          onDone={(id) => {
            setCreating(false)
            toast.success(`Created a Digital ID for ${id.certificate.commonName}`)
            void reload()
          }}
          onCancel={() => {
            setCreating(false)
          }}
        />
      )}
      {importer.dialog}
      {removing && (
        <Dialog
          open
          onOpenChange={(open) => {
            if (!open) setRemoving(null)
          }}
        >
          <DialogContent data-testid="remove-id-dialog">
            <DialogHeader>
              <DialogTitle>Remove {removing.certificate.commonName}?</DialogTitle>
              <DialogDescription>
                {removing.source === 'created'
                  ? 'Folio made this ID and has the only copy of its private key. Documents you signed stay valid, but you can’t sign as this ID again.'
                  : 'Folio’s copy is deleted; your original .p12 or .pfx file is not touched.'}
              </DialogDescription>
            </DialogHeader>
            <DialogFooter>
              <Button
                type="button"
                variant="outline"
                onClick={() => {
                  setRemoving(null)
                }}
              >
                Cancel
              </Button>
              <Button
                type="button"
                variant="destructive"
                data-testid="remove-id-confirm"
                onClick={() => {
                  const id = removing.id
                  setRemoving(null)
                  void window.folio.identities.remove(id).then(reload)
                }}
              >
                Remove
              </Button>
            </DialogFooter>
          </DialogContent>
        </Dialog>
      )}
    </fieldset>
  )
}
