import { useEffect, useMemo, useState } from 'react'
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
  IDENTITY_PROBLEM_TEXT,
  type DigitalId,
  type SignatureDetails
} from '@shared/signing/digital-signatures'
import { winAnsiByte } from '@shared/text/fonts'
import type { SaveController } from '../../state/save'
import { ipcMessage } from '../../lib/ipc-message'
import { PayloadPreview } from '../sign/SignaturePreview'
import { signatureLibrary, useSignatureLibrary } from '../sign/signature-library'
import { certSign, useCertSign } from './cert-sign'
import { CreateIdDialog, issuerText, shortDate, useDigitalIds, useImportId } from './DigitalIds'

const REASONS = [
  'I approve this document',
  'I am the author of this document',
  'I have reviewed this document',
  'I agree to the terms defined in this document'
]

// dateStyle can't be combined with timeZoneName, so the parts are spelled out.
const stamp = new Intl.DateTimeFormat(undefined, {
  year: 'numeric',
  month: 'short',
  day: 'numeric',
  hour: '2-digit',
  minute: '2-digit',
  timeZoneName: 'short'
})

/** Characters the signature box's Helvetica can't show (they print as "?"). */
function unshowable(...texts: string[]): string[] {
  const out = new Set<string>()
  for (const t of texts) for (const ch of t) if (winAnsiByte(ch) === null) out.add(ch)
  return [...out]
}

function SignForm({
  docId,
  request,
  saves
}: {
  docId: string
  request: NonNullable<ReturnType<typeof useCertSign.getState>['request']>
  saves: SaveController
}): React.JSX.Element {
  const { list, reload } = useDigitalIds()
  const [chosen, setChosen] = useState<string | null>(null)
  const [passphrase, setPassphrase] = useState('')
  const [remember, setRemember] = useState(false)
  const [reason, setReason] = useState(REASONS[0] ?? '')
  const [location, setLocation] = useState('')
  const [picture, setPicture] = useState<string>('')
  const [creating, setCreating] = useState(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const library = useSignatureLibrary((s) => s.library)
  useEffect(() => {
    void signatureLibrary.refresh()
  }, [])

  const usable = useMemo(() => (list?.ids ?? []).filter((x) => certificateCurrent(x.certificate)), [list])
  const id: DigitalId | null =
    usable.find((x) => x.id === chosen) ?? usable.find((x) => x.unlocked) ?? usable.at(-1) ?? null
  const canRemember = list?.canRemember ?? false
  const importer = useImportId(canRemember, (added) => {
    void reload()
    setChosen(added.id)
  })
  const odd = unshowable(id?.certificate.commonName ?? '', reason, location)
  const pictures = (library?.entries ?? []).filter((e) => e.kind === 'signature')

  const sign = async (): Promise<void> => {
    if (!id) return
    setBusy(true)
    setError(null)
    try {
      if (!id.unlocked) {
        const r = await window.papertidy.identities.unlock(id.id, passphrase, remember && canRemember)
        if (!r.ok) {
          setError(IDENTITY_PROBLEM_TEXT[r.problem])
          setBusy(false)
          return
        }
      }
      const now = new Date()
      const details: SignatureDetails = {
        name: id.certificate.commonName,
        reason: reason.trim() || null,
        location: location.trim() || null,
        contactInfo: id.certificate.email,
        signingTime: now.toISOString(),
        dateText: stamp.format(now),
        image: picture ? await signatureLibrary.payload(picture) : null
      }
      certSign.close()
      await saves.sign(docId, request.target, details, id.id)
    } catch (e) {
      setError(ipcMessage(e))
      setBusy(false)
    }
  }

  return (
    <>
      <form
        className="flex flex-col gap-3"
        onSubmit={(e) => {
          e.preventDefault()
          void sign()
        }}
      >
        <div className="flex flex-col gap-1.5">
          <Label htmlFor="sign-id">Digital ID</Label>
          {usable.length === 0 ? (
            <p className="text-sm text-muted-foreground" data-testid="sign-no-ids">
              {list && list.ids.length > 0
                ? 'Your Digital IDs have expired.'
                : 'You need a Digital ID to sign: a certificate and its private key.'}{' '}
              Create a self-signed one, or import a .p12 or .pfx file.
            </p>
          ) : (
            <select
              id="sign-id"
              data-testid="sign-id"
              className="h-9 rounded-md border bg-background px-2 text-sm"
              value={id?.id ?? ''}
              onChange={(e) => {
                setChosen(e.target.value)
                setError(null)
              }}
            >
              {usable.map((x) => (
                <option key={x.id} value={x.id}>
                  {x.certificate.commonName}
                  {x.certificate.email ? ` <${x.certificate.email}>` : ''} · {issuerText(x)} · expires{' '}
                  {shortDate(x.certificate.notAfter)}
                </option>
              ))}
            </select>
          )}
          <div className="flex gap-2">
            <Button
              type="button"
              variant="outline"
              size="sm"
              data-testid="sign-create-id"
              onClick={() => {
                setCreating(true)
              }}
            >
              Create a Digital ID…
            </Button>
            <Button type="button" variant="outline" size="sm" onClick={() => void importer.start()}>
              Import…
            </Button>
          </div>
        </div>
        {id && !id.unlocked && (
          <div className="flex flex-col gap-1.5">
            <Label htmlFor="sign-pass">Passphrase for {id.certificate.commonName}</Label>
            <Input
              id="sign-pass"
              data-testid="sign-pass"
              type="password"
              autoFocus
              value={passphrase}
              onChange={(e) => {
                setPassphrase(e.target.value)
              }}
            />
            <label className="flex items-center gap-2 text-xs">
              <input
                type="checkbox"
                checked={remember && canRemember}
                disabled={!canRemember}
                onChange={(e) => {
                  setRemember(e.target.checked)
                }}
              />
              Remember it on this computer (system keychain); otherwise until PaperTidy quits
            </label>
          </div>
        )}
        <div className="grid grid-cols-2 gap-3">
          <div className="flex flex-col gap-1.5">
            <Label htmlFor="sign-reason">Reason</Label>
            <Input
              id="sign-reason"
              data-testid="sign-reason"
              list="sign-reasons"
              maxLength={200}
              value={reason}
              onChange={(e) => {
                setReason(e.target.value)
              }}
            />
            <datalist id="sign-reasons">
              {REASONS.map((r) => (
                <option key={r} value={r} />
              ))}
            </datalist>
          </div>
          <div className="flex flex-col gap-1.5">
            <Label htmlFor="sign-location">Location (optional)</Label>
            <Input
              id="sign-location"
              data-testid="sign-location"
              maxLength={100}
              value={location}
              onChange={(e) => {
                setLocation(e.target.value)
              }}
            />
          </div>
        </div>
        <div className="flex flex-col gap-1.5">
          <Label htmlFor="sign-picture">In the signature box</Label>
          <select
            id="sign-picture"
            data-testid="sign-picture"
            className="h-9 rounded-md border bg-background px-2 text-sm"
            value={picture}
            onChange={(e) => {
              setPicture(e.target.value)
            }}
          >
            <option value="">My name, with the date and reason</option>
            {pictures.map((p, i) => (
              <option key={p.id} value={p.id}>
                {pictures.length > 1
                  ? `My saved signature ${i + 1}, with the details`
                  : 'My saved signature, with the details'}
              </option>
            ))}
          </select>
          {picture && <PictureLook id={picture} />}
          {odd.length > 0 && (
            <p className="text-xs text-amber-700 dark:text-amber-400" data-testid="sign-odd-chars">
              The box can’t show {odd.join(' ')}: they print as “?”. The signature itself keeps them.
            </p>
          )}
        </div>
        <p className="rounded-md bg-muted p-2 text-xs text-muted-foreground" data-testid="sign-explain">
          Signing saves the document: you choose where next (this file is offered; replacing it keeps a .bak).
          The signature is added to the end of the file, so everything you signed stays exactly as it was.
          Later saves add to the end too and keep the signature valid. Changes that would rewrite the file
          (deleting pages, flattening, watermarks) break it, and PaperTidy asks first.
        </p>
        {error && (
          <p className="text-sm text-destructive" role="alert" data-testid="sign-error">
            {error}
          </p>
        )}
        <DialogFooter>
          <Button
            type="button"
            variant="outline"
            disabled={busy}
            onClick={() => {
              certSign.close()
            }}
          >
            Cancel
          </Button>
          <Button type="submit" data-testid="sign-submit" disabled={busy || !id}>
            Sign and Save…
          </Button>
        </DialogFooter>
      </form>
      {creating && (
        <CreateIdDialog
          canRemember={canRemember}
          onDone={(added) => {
            setCreating(false)
            void reload()
            setChosen(added.id)
          }}
          onCancel={() => {
            setCreating(false)
          }}
        />
      )}
      {importer.dialog}
    </>
  )
}

function PictureLook({ id }: { id: string }): React.JSX.Element | null {
  const [payload, setPayload] = useState<Awaited<ReturnType<typeof signatureLibrary.payload>> | null>(null)
  useEffect(() => {
    let live = true
    void signatureLibrary.payload(id).then((p) => {
      if (live) setPayload(p)
    })
    return () => {
      live = false
    }
  }, [id])
  return payload ? <PayloadPreview payload={payload} className="h-12 w-40 rounded border bg-white" /> : null
}

/** Sign with a Digital ID (M9): opens for a request from certSign. */
export function SignDialog({ saves }: { saves: SaveController }): React.JSX.Element | null {
  const request = useCertSign((s) => s.request)
  if (!request) return null
  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open) certSign.close()
      }}
    >
      <DialogContent data-testid="sign-dialog" className="sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>Sign with a Digital ID</DialogTitle>
          <DialogDescription>
            {request.target.kind === 'new'
              ? `A new signature on page ${request.target.page + 1}.`
              : `The signature field on page ${request.target.page + 1}.`}
          </DialogDescription>
        </DialogHeader>
        <SignForm docId={request.docId} request={request} saves={saves} />
      </DialogContent>
    </Dialog>
  )
}
