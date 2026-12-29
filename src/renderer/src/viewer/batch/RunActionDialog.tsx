import { useEffect, useState } from 'react'
import { toast } from 'sonner'
import { confirm } from '@/components/confirm'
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
import { DEFAULT_PATTERN, passwordsNeeded, stepLabel } from '@shared/automation/actions'
import { plannedNames, today } from '@shared/automation/batch'
import type { FileHandle } from '@shared/ipc'
import type { EngineHost } from '../../engine-host/engine-host'
import { actionsDialog, useActions } from './ActionsDialog'
import { runAction, runDialog, useRun } from './run-batch'

type Input = { readonly handle: FileHandle; readonly where: string }
type Existing = 'ask' | 'skip' | 'replace'

/** Tools > Run Action… (M18): an Action over files or a folder, into an output folder. */
export function RunActionDialog({ host }: { host: EngineHost }): React.JSX.Element | null {
  const open = useRun((s) => s.open)
  if (!open) return null
  return <RunForm host={host} />
}

function RunForm({ host }: { host: EngineHost }): React.JSX.Element {
  const list = useActions((s) => s.list)
  const { running, rows, finished, cancelling } = useRun()
  const [actionId, setActionId] = useState('')
  const [inputs, setInputs] = useState<readonly Input[]>([])
  const [recursive, setRecursive] = useState(false)
  const [folder, setFolder] = useState<{ id: string; name: string } | null>(null)
  const [pattern, setPattern] = useState(DEFAULT_PATTERN)
  const [existing, setExisting] = useState<Existing>('ask')
  const [inputPassword, setInputPassword] = useState('')
  const [openPw, setOpenPw] = useState('')
  const [permPw, setPermPw] = useState('')
  useEffect(() => {
    void actionsDialog.reload().then((l) => {
      setActionId((id) => id || (l[0]?.id ?? ''))
    })
  }, [])
  const action = list.find((a) => a.id === actionId) ?? null
  const needs = action ? passwordsNeeded(action) : { open: false, permissions: false }

  const add = async (kind: 'files' | 'folder'): Promise<void> => {
    const got = await window.papertidy.batch.chooseInputs(kind, recursive)
    if (!got) return
    if (got.length === 0) {
      toast.message('No PDFs there.')
      return
    }
    setInputs((xs) => {
      const seen = new Set(xs.map((x) => x.where.toLowerCase()))
      return [...xs, ...got.filter((g) => !seen.has(g.where.toLowerCase()))]
    })
  }
  const chooseFolder = async (): Promise<void> => {
    const f = await window.papertidy.files.chooseFolder('Output Folder')
    if (f) setFolder(f)
  }
  const naming = { pattern, action: action?.name ?? '', date: today() }
  const preview = inputs[0] ? plannedNames([{ name: inputs[0].handle.name }], naming)[0] : null
  const ready =
    !running &&
    action !== null &&
    inputs.length > 0 &&
    folder !== null &&
    (!needs.open || openPw !== '') &&
    (!needs.permissions || permPw !== '')

  const run = async (): Promise<void> => {
    if (!action || !folder) return
    const names = plannedNames(
      inputs.map((i) => ({ name: i.handle.name })),
      naming
    )
    const there = new Set(await window.papertidy.batch.existing(folder.id, names))
    let replace = existing === 'replace'
    const skip = new Set<number>()
    if (there.size > 0 && existing === 'ask') {
      const yes = await confirm(
        `${there.size} ${there.size === 1 ? 'output already exists' : 'outputs already exist'} in ${folder.name}`,
        'Replace them? (Cancel to choose another folder or pattern.)',
        'Replace'
      )
      if (!yes) return
      replace = true
    }
    if (existing === 'skip') names.forEach((n, i) => there.has(n) && skip.add(i))
    await runAction(host, {
      action,
      inputs,
      skip,
      folder,
      pattern,
      replace,
      inputPassword: inputPassword || undefined,
      passwords: {
        open: needs.open ? openPw : undefined,
        permissions: needs.permissions ? permPw : undefined
      }
    })
  }

  const busy = running || finished !== null
  return (
    <Dialog
      open
      onOpenChange={(o) => {
        if (!o) runDialog.close()
      }}
    >
      <DialogContent data-testid="run-dialog" className="max-h-[90vh] max-w-3xl overflow-y-auto">
        <DialogHeader>
          <DialogTitle>Run Action</DialogTitle>
          <DialogDescription>
            Each file is done on its own: if one fails, the rest go on, and the log says why.
          </DialogDescription>
        </DialogHeader>
        {!busy ? (
          <div className="flex flex-col gap-3 text-sm">
            <div className="flex items-center gap-2">
              <span className="w-24">Action</span>
              {list.length === 0 ? (
                <span className="text-muted-foreground">No Actions yet.</span>
              ) : (
                <select
                  className="h-8 rounded-md border bg-background px-2"
                  aria-label="Action"
                  data-testid="run-action"
                  value={actionId}
                  onChange={(e) => {
                    setActionId(e.target.value)
                  }}
                >
                  {list.map((a) => (
                    <option key={a.id} value={a.id}>
                      {a.name}
                    </option>
                  ))}
                </select>
              )}
              <Button
                size="sm"
                variant="ghost"
                onClick={() => {
                  actionsDialog.open()
                }}
              >
                Manage Actions…
              </Button>
            </div>
            {action && (
              <ol className="ml-24 list-decimal pl-4 text-xs text-muted-foreground" data-testid="run-steps">
                {action.steps.map((s, i) => (
                  <li key={i}>{stepLabel(s)}</li>
                ))}
              </ol>
            )}
            <div className="flex flex-wrap items-center gap-2">
              <span className="w-24">Files</span>
              <Button
                size="sm"
                variant="outline"
                data-testid="run-add-files"
                onClick={() => void add('files')}
              >
                Add Files…
              </Button>
              <Button
                size="sm"
                variant="outline"
                data-testid="run-add-folder"
                onClick={() => void add('folder')}
              >
                Add Folder…
              </Button>
              <label className="flex items-center gap-1">
                <input
                  type="checkbox"
                  checked={recursive}
                  onChange={(e) => {
                    setRecursive(e.target.checked)
                  }}
                />
                With subfolders
              </label>
              <span data-testid="run-count" className="text-muted-foreground">
                {inputs.length} {inputs.length === 1 ? 'file' : 'files'}
              </span>
              {inputs.length > 0 && (
                <Button
                  size="sm"
                  variant="ghost"
                  onClick={() => {
                    setInputs([])
                  }}
                >
                  Clear
                </Button>
              )}
            </div>
            <div className="flex items-center gap-2">
              <span className="w-24">Output folder</span>
              <Button
                size="sm"
                variant="outline"
                data-testid="run-folder"
                onClick={() => void chooseFolder()}
              >
                Choose…
              </Button>
              <span data-testid="run-folder-name">{folder?.name ?? 'None yet'}</span>
            </div>
            <div className="flex items-center gap-2">
              <span className="w-24">Names</span>
              <Input
                className="h-8 w-64"
                aria-label="Output names"
                data-testid="run-pattern"
                value={pattern}
                onChange={(e) => {
                  setPattern(e.target.value)
                }}
              />
              {preview && (
                <span className="truncate text-xs text-muted-foreground" data-testid="run-preview">
                  e.g. {preview}
                </span>
              )}
            </div>
            <p className="ml-24 text-xs text-muted-foreground">
              {'{name}'} the file’s name, {'{n}'} its number, {'{date}'} today, {'{action}'} the Action’s
              name.
            </p>
            <div className="flex items-center gap-2">
              <span className="w-24">If it exists</span>
              <select
                className="h-8 rounded-md border bg-background px-2"
                aria-label="If an output exists"
                data-testid="run-existing"
                value={existing}
                onChange={(e) => {
                  setExisting(e.target.value as Existing)
                }}
              >
                <option value="ask">Ask</option>
                <option value="skip">Skip that file</option>
                <option value="replace">Replace it</option>
              </select>
            </div>
            <div className="flex items-center gap-2">
              <span className="w-24">Protected files</span>
              <Input
                type="password"
                className="h-8 w-56"
                placeholder="Their password (optional)"
                aria-label="Password for protected files"
                data-testid="run-input-password"
                value={inputPassword}
                onChange={(e) => {
                  setInputPassword(e.target.value)
                }}
              />
            </div>
            {(needs.open || needs.permissions) && (
              <div className="flex flex-wrap items-center gap-2 rounded-md border p-2">
                <span>The Security step’s passwords (not saved):</span>
                {needs.open && (
                  <Input
                    type="password"
                    className="h-8 w-48"
                    placeholder="Open password"
                    aria-label="Open password"
                    data-testid="run-open-password"
                    value={openPw}
                    onChange={(e) => {
                      setOpenPw(e.target.value)
                    }}
                  />
                )}
                {needs.permissions && (
                  <Input
                    type="password"
                    className="h-8 w-48"
                    placeholder="Permissions password"
                    aria-label="Permissions password"
                    data-testid="run-permissions-password"
                    value={permPw}
                    onChange={(e) => {
                      setPermPw(e.target.value)
                    }}
                  />
                )}
              </div>
            )}
          </div>
        ) : (
          <div className="flex flex-col gap-2">
            {finished && (
              <p className="text-sm font-medium" data-testid="run-summary">
                {finished.done} done, {finished.failed} failed
                {finished.skipped > 0 ? `, ${finished.skipped} not run` : ''}. The log is
                papertidy-batch-log.txt in {folder?.name}.
              </p>
            )}
            <div className="max-h-[50vh] overflow-y-auto rounded-md border">
              <table className="w-full text-sm" data-testid="run-table">
                <tbody>
                  {rows.map((r, i) => (
                    <tr
                      key={i}
                      data-testid="run-row"
                      data-status={r.status}
                      className="border-b last:border-0"
                    >
                      <td className="max-w-56 truncate px-2 py-1" title={r.where}>
                        {r.name}
                      </td>
                      <td
                        className={cn(
                          'px-2 py-1 text-xs',
                          r.status === 'failed' && 'text-destructive',
                          r.status === 'done' && 'text-green-700 dark:text-green-400'
                        )}
                      >
                        {r.status === 'waiting'
                          ? 'Waiting'
                          : r.status === 'working'
                            ? r.detail
                            : r.status === 'done'
                              ? `Done → ${r.detail}`
                              : r.status === 'failed'
                                ? `Failed: ${r.detail}`
                                : `Skipped: ${r.detail}`}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        )}
        <DialogFooter>
          {running ? (
            <Button
              variant="outline"
              data-testid="run-cancel"
              disabled={cancelling}
              onClick={() => {
                runDialog.cancel()
              }}
            >
              {cancelling ? 'Stopping after this file…' : 'Cancel'}
            </Button>
          ) : finished ? (
            <>
              <Button
                variant="outline"
                onClick={() => folder && void window.papertidy.batch.openFolder(folder.id)}
              >
                Show Folder
              </Button>
              <Button
                data-testid="run-close"
                onClick={() => {
                  useRun.setState({ finished: null, rows: [] })
                  runDialog.close()
                }}
              >
                Close
              </Button>
            </>
          ) : (
            <>
              <Button
                variant="outline"
                onClick={() => {
                  runDialog.close()
                }}
              >
                Cancel
              </Button>
              <Button data-testid="run-go" disabled={!ready} onClick={() => void run()}>
                Run on {inputs.length} {inputs.length === 1 ? 'file' : 'files'}
              </Button>
            </>
          )}
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
