import { useState } from 'react'
import { ArrowUpDown } from 'lucide-react'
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
import type { EngineHost } from '../../engine-host/engine-host'
import { useDocuments, type DocumentController } from '../../state/documents'
import type { RenderService } from '../render-service'
import { compare, useCompare } from './compare-store'
import { runCompare, type CompareInput } from './run-compare'

/** A side: an open tab, or a file read from disk (locked until its password is given). */
type Pick =
  | { readonly kind: 'none' }
  | { readonly kind: 'tab'; readonly tabId: string }
  | {
      readonly kind: 'file'
      readonly name: string
      readonly bytes: Uint8Array
      readonly locked: boolean
      readonly password: string
      readonly error: string | null
    }

/** Document > Compare Documents… (M15): pick the old and the new version. */
export function CompareDialog({
  render,
  docs
}: {
  render: RenderService
  docs: DocumentController
}): React.JSX.Element | null {
  const dialog = useCompare((s) => s.dialog)
  if (!dialog) return null
  return <CompareForm render={render} docs={docs} newTab={dialog.newTab} />
}

function CompareForm({
  render,
  docs,
  newTab
}: {
  render: RenderService
  docs: DocumentController
  newTab: string | null
}): React.JSX.Element {
  const host: EngineHost = render.host
  const tabs = useDocuments((s) => s.tabs).filter((t) => t.status.kind === 'ready')
  const [old, setOld] = useState<Pick>({ kind: 'none' })
  const [neu, setNeu] = useState<Pick>(newTab ? { kind: 'tab', tabId: newTab } : { kind: 'none' })
  const [busy, setBusy] = useState(false)

  /** Whether the file opens, needs its password, or can't be compared (the message). */
  const probe = async (
    bytes: Uint8Array,
    password?: string
  ): Promise<
    { readonly ok: true; readonly locked: boolean } | { readonly ok: false; readonly message: string }
  > => {
    const r = await host.runJob(async (api) => ({
      ok: true as const,
      value: await api.probeFiles([{ bytes, ...(password ? { password } : {}) }])
    }))
    const p = r.ok ? r.value[0] : r
    if (!p) return { ok: false, message: 'Couldn’t read the file.' }
    if (p.ok) return { ok: true, locked: false }
    return p.error.code === 'PASSWORD_REQUIRED'
      ? { ok: true, locked: true }
      : { ok: false, message: p.error.message }
  }

  const chooseFile = async (set: (p: Pick) => void): Promise<void> => {
    const [h] = await window.papertidy.files.choosePdfs('Choose a PDF to Compare', false)
    if (!h) return
    setBusy(true)
    try {
      const bytes = new Uint8Array(await window.papertidy.files.read(h.id))
      const r = await probe(bytes)
      if (r.ok) set({ kind: 'file', name: h.name, bytes, locked: r.locked, password: '', error: null })
      else toast.error(`Can’t compare “${h.name}”`, { description: r.message })
    } catch (err) {
      toast.error(`Couldn’t read “${h.name}”`, {
        description: err instanceof Error ? err.message : String(err)
      })
    } finally {
      setBusy(false)
    }
  }

  const unlock = async (p: Pick, set: (p: Pick) => void): Promise<void> => {
    if (p.kind !== 'file') return
    setBusy(true)
    const r = await probe(p.bytes, p.password)
    setBusy(false)
    set(
      r.ok && !r.locked
        ? { ...p, locked: false, error: null }
        : { ...p, error: 'That password is not correct.' }
    )
  }

  const input = async (p: Pick): Promise<CompareInput | string> => {
    if (p.kind === 'file')
      return { name: p.name, bytes: p.bytes, ...(p.password ? { password: p.password } : {}) }
    if (p.kind !== 'tab') return 'Choose both documents.'
    const now = await host.currentBytes(p.tabId)
    if (!now.ok) return now.error.message
    const password = docs.passwordOf(p.tabId)
    return {
      name: docs.tab(p.tabId)?.handle.name ?? 'Document.pdf',
      bytes: now.value,
      ...(password ? { password } : {})
    }
  }

  const ready =
    !busy &&
    old.kind !== 'none' &&
    neu.kind !== 'none' &&
    !(old.kind === 'file' && old.locked) &&
    !(neu.kind === 'file' && neu.locked)

  const run = async (): Promise<void> => {
    setBusy(true)
    const [a, b] = await Promise.all([input(old), input(neu)])
    setBusy(false)
    if (typeof a === 'string' || typeof b === 'string') {
      toast.error('Couldn’t compare the documents', {
        description: typeof a === 'string' ? a : typeof b === 'string' ? b : ''
      })
      return
    }
    compare.closeDialog()
    await runCompare(host, render, a, b)
  }

  const side = (label: string, testId: string, p: Pick, set: (p: Pick) => void): React.JSX.Element => (
    <fieldset className="flex flex-col gap-2 rounded-md border p-3" data-testid={`compare-${testId}`}>
      <legend className="px-1 text-sm font-medium">{label}</legend>
      <select
        aria-label={`${label} document`}
        data-testid={`compare-${testId}-pick`}
        className="h-9 rounded-md border bg-background px-2 text-sm"
        value={p.kind === 'tab' ? p.tabId : p.kind === 'file' ? 'file' : ''}
        onChange={(e) => {
          const v = e.target.value
          if (v === 'choose') void chooseFile(set)
          else if (v === '') set({ kind: 'none' })
          else if (v !== 'file') set({ kind: 'tab', tabId: v })
        }}
      >
        <option value="">Choose…</option>
        {tabs.map((t) => (
          <option key={t.id} value={t.id}>
            {t.handle.name} (open)
          </option>
        ))}
        {p.kind === 'file' && <option value="file">{p.name}</option>}
        <option value="choose">A PDF File…</option>
      </select>
      {p.kind === 'file' && p.locked && (
        <form
          className="flex items-center gap-2"
          onSubmit={(e) => {
            e.preventDefault()
            void unlock(p, set)
          }}
        >
          <Input
            type="password"
            aria-label={`Password for ${p.name}`}
            data-testid={`compare-${testId}-password`}
            placeholder="Password"
            value={p.password}
            onChange={(e) => {
              set({ ...p, password: e.target.value, error: null })
            }}
          />
          <Button type="submit" size="sm" variant="outline" disabled={p.password === '' || busy}>
            Unlock
          </Button>
        </form>
      )}
      {p.kind === 'file' && p.error && <p className="text-sm text-destructive">{p.error}</p>}
    </fieldset>
  )

  return (
    <Dialog
      open
      onOpenChange={(o) => {
        if (!o) compare.closeDialog()
      }}
    >
      <DialogContent data-testid="compare-dialog" className="max-w-lg">
        <DialogHeader>
          <DialogTitle>Compare Documents</DialogTitle>
          <DialogDescription>
            See what changed between two versions: text word by word, and how the pages look.
          </DialogDescription>
        </DialogHeader>
        {side('Old version', 'old', old, setOld)}
        <div className="flex justify-center">
          <Button
            type="button"
            variant="ghost"
            size="sm"
            data-testid="compare-swap"
            onClick={() => {
              setOld(neu)
              setNeu(old)
            }}
          >
            <ArrowUpDown /> Swap
          </Button>
        </div>
        {side('New version', 'new', neu, setNeu)}
        <DialogFooter>
          <Button
            type="button"
            variant="outline"
            onClick={() => {
              compare.closeDialog()
            }}
          >
            Cancel
          </Button>
          <Button type="button" data-testid="compare-go" disabled={!ready} onClick={() => void run()}>
            Compare
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
