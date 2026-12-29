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
import type { DocumentProperties } from '@shared/document/properties'
import {
  ALL_PERMISSIONS,
  METHOD_LABELS,
  restricts,
  securityProblem,
  type EncryptionMethod,
  type Permissions,
  type PrintAllowed,
  type SecuritySpec
} from '@shared/document/security'
import type { CommandBus } from '../../state/commands'
import type { DocumentController } from '../../state/documents'
import type { RenderService } from '../render-service'
import { runSecurity, securityDialog, useSecurityDialog } from './security'

function PasswordPair({
  id,
  label,
  value,
  confirm,
  onChange
}: {
  id: string
  label: string
  value: string
  confirm: string
  onChange: (value: string, confirm: string) => void
}): React.JSX.Element {
  return (
    <div className="grid grid-cols-[9rem_1fr] items-center gap-x-2 gap-y-1 pl-6">
      <label htmlFor={id} className="text-sm">
        {label}
      </label>
      <Input
        id={id}
        data-testid={id}
        type="password"
        autoComplete="new-password"
        value={value}
        onChange={(e) => {
          onChange(e.target.value, confirm)
        }}
      />
      <label htmlFor={`${id}-confirm`} className="text-sm">
        Confirm
      </label>
      <Input
        id={`${id}-confirm`}
        data-testid={`${id}-confirm`}
        type="password"
        autoComplete="new-password"
        value={confirm}
        onChange={(e) => {
          onChange(value, e.target.value)
        }}
      />
    </div>
  )
}

const CHECKS: readonly { readonly key: Exclude<keyof Permissions, 'print'>; readonly label: string }[] = [
  { key: 'copy', label: 'Copying text and images' },
  { key: 'edit', label: 'Changing the document' },
  { key: 'comments', label: 'Comments (includes filling in forms)' },
  { key: 'fillForms', label: 'Filling in forms' },
  { key: 'assemble', label: 'Page assembly (insert, delete, rotate pages)' },
  { key: 'accessibility', label: 'Text for screen readers' }
]

/** Asks for the permissions password before security can change (a restricted document). */
function Unlock({
  docId,
  docs,
  onUnlocked
}: {
  docId: string
  docs: DocumentController
  onUnlocked: () => void
}): React.JSX.Element {
  const [pw, setPw] = useState('')
  const [wrong, setWrong] = useState(false)
  return (
    <form
      className="flex flex-col gap-2"
      onSubmit={(e) => {
        e.preventDefault()
        void docs.unlock(docId, pw).then((ok) => {
          if (ok) onUnlocked()
          else setWrong(true)
        })
      }}
    >
      <p className="text-sm">
        This document restricts changes. Enter its permissions password to change its security.
      </p>
      <Input
        data-testid="security-unlock-password"
        type="password"
        autoComplete="current-password"
        aria-label="Permissions password"
        value={pw}
        onChange={(e) => {
          setPw(e.target.value)
          setWrong(false)
        }}
      />
      {wrong && (
        <p className="text-sm text-destructive" data-testid="security-unlock-wrong">
          That isn’t the permissions password.
        </p>
      )}
      <DialogFooter>
        <Button
          type="button"
          variant="outline"
          onClick={() => {
            securityDialog.close()
          }}
        >
          Cancel
        </Button>
        <Button type="submit" data-testid="security-unlock" disabled={pw === ''}>
          Unlock
        </Button>
      </DialogFooter>
    </form>
  )
}

function SecurityForm({
  props,
  onApply
}: {
  props: DocumentProperties
  onApply: (spec: SecuritySpec) => Promise<void>
}): React.JSX.Element {
  const s = props.security
  const [mode, setMode] = useState<'none' | 'password'>(s.encrypted ? 'password' : 'none')
  const [method, setMethod] = useState<EncryptionMethod>(s.method?.includes('128') ? 'aes-128' : 'aes-256')
  const [requireOpen, setRequireOpen] = useState(s.encrypted ? s.hasOpenPassword : true)
  const [open, setOpen] = useState(['', ''])
  const [restrict, setRestrict] = useState(s.encrypted && restricts(s.permissions))
  const [owner, setOwner] = useState(['', ''])
  const [perms, setPerms] = useState<Permissions>(
    s.encrypted && restricts(s.permissions)
      ? s.permissions
      : { ...ALL_PERMISSIONS, edit: false, assemble: false }
  )
  const [busy, setBusy] = useState(false)
  const spec: SecuritySpec =
    mode === 'none'
      ? { kind: 'none' }
      : {
          kind: 'password',
          method,
          openPassword: requireOpen ? (open[0] ?? '') : null,
          permissionsPassword: restrict ? (owner[0] ?? '') : null,
          permissions: restrict ? perms : ALL_PERMISSIONS
        }
  const problem =
    mode === 'none'
      ? s.encrypted
        ? null
        : 'The document has no security to remove.'
      : requireOpen && open[0] !== open[1]
        ? 'The open password and its confirmation don’t match.'
        : restrict && owner[0] !== owner[1]
          ? 'The permissions password and its confirmation don’t match.'
          : securityProblem(spec)
  const setPerm = (key: keyof Permissions, v: boolean | PrintAllowed): void => {
    setPerms((p) => ({ ...p, [key]: v, ...(key === 'comments' && v === true ? { fillForms: true } : {}) }))
  }
  return (
    <form
      className="flex flex-col gap-3"
      onSubmit={(e) => {
        e.preventDefault()
        setBusy(true)
        void onApply(spec).finally(() => {
          setBusy(false)
        })
      }}
    >
      <p className="text-sm text-muted-foreground" data-testid="security-current">
        {s.encrypted
          ? `Now: ${s.method ?? 'encrypted'}${s.hasOpenPassword ? ', with an open password' : ''}.`
          : 'Now: no security.'}
      </p>
      <fieldset className="flex flex-col gap-2">
        <label className="flex items-center gap-2 text-sm">
          <input
            type="radio"
            name="security-mode"
            data-testid="security-none"
            checked={mode === 'none'}
            onChange={() => {
              setMode('none')
            }}
          />
          No security (anyone can open, print and change it)
        </label>
        <label className="flex items-center gap-2 text-sm">
          <input
            type="radio"
            name="security-mode"
            data-testid="security-password"
            checked={mode === 'password'}
            onChange={() => {
              setMode('password')
            }}
          />
          Password security
        </label>
      </fieldset>
      {mode === 'password' && (
        <div className="flex flex-col gap-3">
          <label className="flex items-center gap-2 text-sm">
            <input
              type="checkbox"
              data-testid="security-require-open"
              checked={requireOpen}
              onChange={(e) => {
                setRequireOpen(e.target.checked)
              }}
            />
            Require a password to open the document
          </label>
          {requireOpen && (
            <PasswordPair
              id="security-open"
              label="Open password"
              value={open[0] ?? ''}
              confirm={open[1] ?? ''}
              onChange={(a, b) => {
                setOpen([a, b])
              }}
            />
          )}
          <label className="flex items-center gap-2 text-sm">
            <input
              type="checkbox"
              data-testid="security-restrict"
              checked={restrict}
              onChange={(e) => {
                setRestrict(e.target.checked)
              }}
            />
            Restrict printing and changes with a permissions password
          </label>
          {restrict && (
            <>
              <PasswordPair
                id="security-owner"
                label="Permissions password"
                value={owner[0] ?? ''}
                confirm={owner[1] ?? ''}
                onChange={(a, b) => {
                  setOwner([a, b])
                }}
              />
              <fieldset className="flex flex-col gap-1 pl-6" data-testid="security-permissions">
                <legend className="mb-1 text-sm font-medium">Readers without it may:</legend>
                <label className="flex items-center gap-2 text-sm">
                  Printing
                  <select
                    data-testid="security-print"
                    className="h-7 rounded-md border bg-background px-1 text-sm"
                    value={perms.print}
                    onChange={(e) => {
                      setPerm('print', e.target.value as PrintAllowed)
                    }}
                  >
                    <option value="high">Allowed</option>
                    <option value="low">Low resolution only</option>
                    <option value="none">Not allowed</option>
                  </select>
                </label>
                {CHECKS.map((c) => (
                  <label key={c.key} className="flex items-center gap-2 text-sm">
                    <input
                      type="checkbox"
                      data-testid={`security-allow-${c.key}`}
                      checked={perms[c.key]}
                      disabled={c.key === 'fillForms' && perms.comments}
                      onChange={(e) => {
                        setPerm(c.key, e.target.checked)
                      }}
                    />
                    {c.label}
                  </label>
                ))}
              </fieldset>
            </>
          )}
          <label className="flex items-center gap-2 text-sm">
            Encryption
            <select
              data-testid="security-method"
              className="h-7 rounded-md border bg-background px-1 text-sm"
              value={method}
              onChange={(e) => {
                setMethod(e.target.value as EncryptionMethod)
              }}
            >
              {(Object.keys(METHOD_LABELS) as EncryptionMethod[]).map((m) => (
                <option key={m} value={m}>
                  {METHOD_LABELS[m]}
                </option>
              ))}
            </select>
          </label>
        </div>
      )}
      {problem && (
        <p className="text-sm text-destructive" data-testid="security-problem">
          {problem}
        </p>
      )}
      <p className="rounded-md bg-muted p-2 text-xs text-muted-foreground">
        The file is rewritten with the new security; you can undo this until you save. PaperTidy never stores
        passwords. If you forget the open password, nobody can open the file.
      </p>
      <DialogFooter>
        <Button
          type="button"
          variant="outline"
          onClick={() => {
            securityDialog.close()
          }}
        >
          Cancel
        </Button>
        <Button type="submit" data-testid="security-apply" disabled={problem !== null || busy}>
          Apply
        </Button>
      </DialogFooter>
    </form>
  )
}

/** Document > Security… (M13). */
function SecurityDialog({
  docId,
  render,
  docs,
  commands
}: {
  docId: string
  render: RenderService
  docs: DocumentController
  commands: CommandBus
}): React.JSX.Element {
  const [props, setProps] = useState<DocumentProperties | null | 'failed'>(null)
  const [version, setVersion] = useState(0)
  useEffect(() => {
    const state = { live: true }
    void render.host.properties(docId).then((r) => {
      if (state.live) setProps(r.ok ? r.value : 'failed')
    })
    return () => {
      state.live = false
    }
  }, [render, docId, version])
  return (
    <Dialog
      open
      onOpenChange={(o) => {
        if (!o) securityDialog.close()
      }}
    >
      <DialogContent data-testid="security-dialog" className="max-h-[90vh] overflow-y-auto sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>Security</DialogTitle>
          <DialogDescription>Passwords and what readers may do with the document.</DialogDescription>
        </DialogHeader>
        {props === null && <p className="text-sm text-muted-foreground">Reading the document…</p>}
        {props === 'failed' && (
          <p className="text-sm text-destructive">PaperTidy couldn’t read the document’s security.</p>
        )}
        {props && props !== 'failed' && !props.security.canChange && (
          <Unlock
            docId={docId}
            docs={docs}
            onUnlocked={() => {
              setVersion((v) => v + 1)
            }}
          />
        )}
        {props && props !== 'failed' && props.security.canChange && (
          <SecurityForm
            key={version}
            props={props}
            onApply={async (spec) => {
              securityDialog.close()
              await runSecurity(render.host, docs, commands, docId, spec)
            }}
          />
        )}
      </DialogContent>
    </Dialog>
  )
}

export function SecurityDialogs({
  render,
  docs,
  commands
}: {
  render: RenderService
  docs: DocumentController
  commands: CommandBus
}): React.JSX.Element | null {
  const docId = useSecurityDialog((s) => s.docId)
  if (!docId) return null
  return <SecurityDialog key={docId} docId={docId} render={render} docs={docs} commands={commands} />
}
