import { useState } from 'react'
import * as Comlink from 'comlink'
import { ArrowDown, ArrowUp, X } from 'lucide-react'
import { toast } from 'sonner'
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
import { Input } from '@/components/ui/input'
import { cn } from '@/lib/utils'
import type { EngineResult, MergeSource } from '@shared/engine-types'
import type { FileHandle } from '@shared/ipc'
import { parseRanges } from '@shared/pages/page-ranges'
import type { EngineHost } from '../../engine-host/engine-host'
import type { DocumentController } from '../../state/documents'
import { withProgress } from '../../state/progress'
import { BROWSER_IMAGE_TYPES, MUPDF_IMAGE_TYPES } from '@shared/convert/convert'
import { imageInput } from '../convert/create'

const IMAGE_TYPES: readonly string[] = [...MUPDF_IMAGE_TYPES, ...BROWSER_IMAGE_TYPES]

/** How a chosen file joins a merge (M21): as it is, or converted (main checks Office types). */
function mergeKind(name: string): 'pdf' | 'image' | 'office' {
  const ext = name.split('.').pop()?.toLowerCase() ?? ''
  return ext === 'pdf' ? 'pdf' : IMAGE_TYPES.includes(ext) ? 'image' : 'office'
}

/** File > Merge Files… (M5): open or not. */
export const useMergeDialog = create<{ readonly open: boolean }>(() => ({ open: false }))
export const mergeDialog = {
  open(): void {
    useMergeDialog.setState({ open: true })
  },
  close(): void {
    useMergeDialog.setState({ open: false })
  }
}

interface Entry {
  readonly key: string
  readonly name: string
  readonly bytes: Uint8Array
  /** Null while locked (it needs its password). */
  readonly pageCount: number | null
  readonly password: string
  readonly error: string | null
  readonly ranges: string
}

type Mode = 'merge' | 'interleave'

let nextKey = 1

/** Page counts of new files, read in a job (no document needs to be open). */
async function probe(
  host: EngineHost,
  files: readonly { readonly bytes: Uint8Array; readonly password?: string }[]
): Promise<EngineResult<{ readonly pageCount: number }>[]> {
  const r = await host.runJob(async (api) => ({ ok: true as const, value: await api.probeFiles(files) }))
  return r.ok ? r.value : files.map(() => r)
}

/**
 * Merge files into one new document (a tab without a file), each with its
 * own page ranges, or interleave two (duplex scans: fronts and backs).
 */
export function MergeDialog({
  host,
  docs,
  activeId
}: {
  host: EngineHost
  docs: DocumentController
  activeId: string | null
}): React.JSX.Element | null {
  const open = useMergeDialog((s) => s.open)
  if (!open) return null
  return <MergeForm host={host} docs={docs} activeId={activeId} />
}

function MergeForm({
  host,
  docs,
  activeId
}: {
  host: EngineHost
  docs: DocumentController
  activeId: string | null
}): React.JSX.Element {
  const [entries, setEntries] = useState<readonly Entry[]>([])
  const [mode, setMode] = useState<Mode>('merge')
  const [reverse, setReverse] = useState(false)
  const [busy, setBusy] = useState(false)

  const add = async (
    files: readonly { name: string; bytes: Uint8Array; password?: string }[]
  ): Promise<void> => {
    if (files.length === 0) return
    setBusy(true)
    const results = await probe(host, files)
    setBusy(false)
    const added: Entry[] = []
    files.forEach((f, i) => {
      const r = results[i]
      if (r?.ok) {
        added.push(entry(f, r.value.pageCount))
      } else if (r?.error.code === 'PASSWORD_REQUIRED') {
        added.push(entry(f, null))
      } else {
        toast.error(`Can’t add “${f.name}”`, { description: r?.error.message ?? '' })
      }
    })
    setEntries((list) => [...list, ...added])
  }
  const entry = (
    f: { name: string; bytes: Uint8Array; password?: string },
    pageCount: number | null
  ): Entry => ({
    key: `m${nextKey++}`,
    name: f.name,
    bytes: f.bytes,
    pageCount,
    password: f.password ?? '',
    error: null,
    ranges: ''
  })
  /**
   * Reads chosen files; images and Office documents (M21) become PDFs first,
   * an image one page at its own size, an Office document through
   * LibreOffice. Progress and Cancel cover the conversions.
   */
  const read = async (handles: readonly FileHandle[]): Promise<void> => {
    const files = await withProgress('Preparing files…', async (signal, report) => {
      const out: { name: string; bytes: Uint8Array }[] = []
      for (const [i, h] of handles.entries()) {
        if (signal.aborted) break
        const kind = mergeKind(h.name)
        const which = handles.length > 1 ? ` (${i + 1} of ${handles.length})` : ''
        try {
          if (kind === 'pdf') {
            out.push({ name: h.name, bytes: new Uint8Array(await window.papertidy.files.read(h.id)) })
          } else if (kind === 'image') {
            report(`Converting “${h.name}”${which}…`)
            const input = await imageInput(h.name, await window.papertidy.files.read(h.id))
            const r = await host.runJob(
              (api) =>
                api.imagesToPdf(
                  [input],
                  { size: 'fit', margin: 0, autoOrient: false },
                  Comlink.proxy(() => undefined)
                ),
              signal
            )
            if (!r.ok) {
              if (r.error.code === 'CANCELLED') break
              throw new Error(r.error.message)
            }
            out.push({ name: h.name, bytes: new Uint8Array(r.value) })
          } else {
            report(`Converting “${h.name}” with LibreOffice${which}…`)
            const jobId = crypto.randomUUID()
            const onAbort = (): void => {
              void window.papertidy.convert.cancel(jobId)
            }
            signal.addEventListener('abort', onAbort)
            try {
              const r = await window.papertidy.convert.officeFileToPdf(jobId, h.id)
              if (!r.ok) {
                if (r.cancelled) break
                throw new Error(r.message)
              }
              out.push({ name: h.name, bytes: new Uint8Array(r.bytes) })
            } finally {
              signal.removeEventListener('abort', onAbort)
            }
          }
        } catch (err) {
          toast.error(`Couldn’t add “${h.name}”`, {
            description: err instanceof Error ? err.message : String(err)
          })
        }
      }
      return out
    })
    await add(files)
  }
  const addFiles = async (): Promise<void> => {
    await read(await window.papertidy.files.chooseMergeInputs('Add Files to Merge'))
  }
  const addCurrent = async (): Promise<void> => {
    if (!activeId) return
    const now = await host.currentBytes(activeId)
    if (!now.ok) {
      toast.error('Couldn’t add the document', { description: now.error.message })
      return
    }
    const password = docs.passwordOf(activeId)
    await add([
      {
        name: docs.tab(activeId)?.handle.name ?? 'Document.pdf',
        bytes: now.value,
        ...(password ? { password } : {})
      }
    ])
  }
  const patch = (key: string, p: Partial<Entry>): void => {
    setEntries((list) => list.map((e) => (e.key === key ? { ...e, ...p } : e)))
  }
  const move = (i: number, d: -1 | 1): void => {
    setEntries((list) => {
      const next = [...list]
      const [it] = next.splice(i, 1)
      if (it) next.splice(i + d, 0, it)
      return next
    })
  }
  const unlock = async (e: Entry): Promise<void> => {
    const [r] = await probe(host, [{ bytes: e.bytes, password: e.password }])
    if (r?.ok) patch(e.key, { pageCount: r.value.pageCount, error: null })
    else patch(e.key, { error: r?.error.message ?? 'That password is not correct.' })
  }

  const parsed = entries.map((e) => (e.pageCount === null ? null : parseRanges(e.ranges, e.pageCount)))
  const locked = entries.some((e) => e.pageCount === null)
  const badRange = mode === 'merge' && parsed.some((p) => p && !p.ok)
  const countOk = mode === 'interleave' ? entries.length === 2 : entries.length >= 1
  const ready = !busy && countOk && !locked && !badRange

  const run = async (): Promise<void> => {
    const sources: MergeSource[] = entries.map((e, i) => {
      const p = parsed[i]
      const all = Array.from({ length: e.pageCount ?? 0 }, (_, k) => k)
      return {
        name: e.name,
        bytes: e.bytes,
        pages: mode === 'merge' && p?.ok ? p.value : all,
        ...(e.password ? { password: e.password } : {})
      }
    })
    mergeDialog.close()
    const label = mode === 'merge' ? 'Merging…' : 'Interleaving…'
    const r = await withProgress(label, (signal, report) =>
      host.runJob((api) => {
        if (mode === 'interleave') {
          const [fronts, backs] = sources
          if (!fronts || !backs)
            return Promise.resolve({
              ok: false as const,
              error: { code: 'UNKNOWN' as const, message: 'Two files are needed.' }
            })
          return api.interleaveDocuments(fronts, backs, reverse)
        }
        return api.mergeDocuments(
          sources,
          Comlink.proxy((n: number) => {
            report(`Merging… ${n} of ${sources.length} files`)
          })
        )
      }, signal)
    )
    if (!r.ok) {
      if (r.error.code === 'CANCELLED')
        toast.message(`${mode === 'merge' ? 'Merge' : 'Interleave'} cancelled.`)
      else toast.error(`Couldn’t ${mode} the files`, { description: r.error.message })
      return
    }
    await docs.openNew(mode === 'merge' ? 'Merged.pdf' : 'Interleaved.pdf', r.value)
  }

  return (
    <Dialog
      open
      onOpenChange={(o) => {
        if (!o) mergeDialog.close()
      }}
    >
      <DialogContent data-testid="merge-dialog" className="sm:max-w-xl">
        <DialogHeader>
          <DialogTitle>Merge Files</DialogTitle>
          <DialogDescription>
            {mode === 'merge'
              ? 'The files go into one new document, in this order, each with its bookmarks under its name.'
              : 'For a stack scanned on both sides: the first file has the fronts, the second the backs. Pages alternate.'}
          </DialogDescription>
        </DialogHeader>
        <div className="flex gap-4 text-sm" role="radiogroup" aria-label="How">
          {(['merge', 'interleave'] as const).map((m) => (
            <label key={m} className="flex items-center gap-2">
              <input
                type="radio"
                name="merge-mode"
                data-testid={`merge-mode-${m}`}
                checked={mode === m}
                onChange={() => {
                  setMode(m)
                }}
              />
              {m === 'merge' ? 'Merge, one after another' : 'Interleave fronts and backs'}
            </label>
          ))}
        </div>
        <ul
          data-testid="merge-list"
          className="flex max-h-72 min-h-24 flex-col gap-1 overflow-y-auto rounded-md border p-1 text-sm"
          onDragOver={(e) => {
            if (!e.dataTransfer.types.includes('Files')) return
            e.preventDefault()
            e.stopPropagation()
          }}
          onDrop={(e) => {
            if (!e.dataTransfer.types.includes('Files')) return
            e.preventDefault()
            e.stopPropagation()
            void (async () => {
              const handles: FileHandle[] = []
              for (const f of Array.from(e.dataTransfer.files)) {
                const h = await window.papertidy.files.grantDropped(f, true)
                if (h) handles.push(h)
                else
                  toast.error(`Can’t add “${f.name}”`, {
                    description:
                      'Only PDFs can be dropped here; add images and Office documents with Add Files….'
                  })
              }
              await read(handles)
            })()
          }}
        >
          {entries.length === 0 && (
            <li className="p-3 text-muted-foreground">
              Add PDFs, images or Office documents, or drop PDFs here.
            </li>
          )}
          {entries.map((e, i) => {
            const p = parsed[i]
            return (
              <li
                key={e.key}
                data-testid="merge-entry"
                className="flex flex-col gap-1 rounded bg-muted/50 p-2"
              >
                <div className="flex items-center gap-2">
                  {mode === 'interleave' && (
                    <span className="w-12 shrink-0 text-xs text-muted-foreground">
                      {i === 0 ? 'Fronts' : i === 1 ? 'Backs' : 'Extra'}
                    </span>
                  )}
                  <span className="min-w-0 flex-1 truncate font-medium" title={e.name}>
                    {e.name}
                  </span>
                  <span className="shrink-0 text-xs text-muted-foreground">
                    {e.pageCount === null
                      ? 'Locked'
                      : `${e.pageCount} ${e.pageCount === 1 ? 'page' : 'pages'}`}
                  </span>
                  <Button
                    type="button"
                    variant="ghost"
                    size="icon-sm"
                    aria-label={`Move ${e.name} up`}
                    disabled={i === 0}
                    onClick={() => {
                      move(i, -1)
                    }}
                  >
                    <ArrowUp />
                  </Button>
                  <Button
                    type="button"
                    variant="ghost"
                    size="icon-sm"
                    aria-label={`Move ${e.name} down`}
                    disabled={i === entries.length - 1}
                    onClick={() => {
                      move(i, 1)
                    }}
                  >
                    <ArrowDown />
                  </Button>
                  <Button
                    type="button"
                    variant="ghost"
                    size="icon-sm"
                    aria-label={`Remove ${e.name}`}
                    onClick={() => {
                      setEntries((list) => list.filter((x) => x.key !== e.key))
                    }}
                  >
                    <X />
                  </Button>
                </div>
                {e.pageCount === null ? (
                  <form
                    className="flex items-center gap-2"
                    onSubmit={(ev) => {
                      ev.preventDefault()
                      void unlock(e)
                    }}
                  >
                    <Input
                      type="password"
                      aria-label={`Password for ${e.name}`}
                      data-testid="merge-password"
                      className="h-8"
                      placeholder="Password"
                      value={e.password}
                      onChange={(ev) => {
                        patch(e.key, { password: ev.target.value })
                      }}
                    />
                    <Button type="submit" size="sm" variant="outline" disabled={e.password === ''}>
                      Unlock
                    </Button>
                  </form>
                ) : (
                  mode === 'merge' && (
                    <Input
                      aria-label={`Pages of ${e.name}`}
                      data-testid="merge-ranges"
                      className="h-8"
                      placeholder="All pages, or for example 1-3, 5"
                      value={e.ranges}
                      onChange={(ev) => {
                        patch(e.key, { ranges: ev.target.value })
                      }}
                    />
                  )
                )}
                {(e.error ?? (p && !p.ok && mode === 'merge' ? p.message : null)) && (
                  <p className="text-xs text-destructive">{e.error ?? (p && !p.ok ? p.message : '')}</p>
                )}
              </li>
            )
          })}
        </ul>
        <div className="flex flex-wrap items-center gap-2 text-sm">
          <Button type="button" variant="outline" size="sm" disabled={busy} onClick={() => void addFiles()}>
            Add Files…
          </Button>
          {activeId && (
            <Button
              type="button"
              variant="outline"
              size="sm"
              disabled={busy}
              onClick={() => void addCurrent()}
            >
              Add the Current Document
            </Button>
          )}
          {mode === 'interleave' && (
            <label className="ml-auto flex items-center gap-2">
              <input
                type="checkbox"
                data-testid="merge-reverse"
                checked={reverse}
                onChange={(e) => {
                  setReverse(e.target.checked)
                }}
              />
              Backs are in reverse order
            </label>
          )}
        </div>
        {mode === 'interleave' && entries.length !== 2 && (
          <p className={cn('text-sm', entries.length > 2 ? 'text-destructive' : 'text-muted-foreground')}>
            Interleaving takes exactly two files.
          </p>
        )}
        <DialogFooter>
          <Button
            type="button"
            variant="outline"
            onClick={() => {
              mergeDialog.close()
            }}
          >
            Cancel
          </Button>
          <Button type="button" disabled={!ready} onClick={() => void run()}>
            {mode === 'merge' ? 'Merge' : 'Interleave'}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
