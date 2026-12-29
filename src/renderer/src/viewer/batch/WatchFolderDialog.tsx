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
import { cn } from '@/lib/utils'
import { DEFAULT_PATTERN, passwordsNeeded } from '@shared/automation/actions'
import type { EngineHost } from '../../engine-host/engine-host'
import { actionsDialog, useActions } from './ActionsDialog'
import { useWatch, watchFolder } from './watch'

type Folder = { id: string; name: string }

/** Tools > Watch Folder… (M18). */
export function WatchFolderDialog({ host }: { host: EngineHost }): React.JSX.Element | null {
  const open = useWatch((s) => s.open)
  if (!open) return null
  return <WatchForm host={host} />
}

function WatchForm({ host }: { host: EngineHost }): React.JSX.Element {
  const list = useActions((s) => s.list)
  const { active, working, waiting, log } = useWatch()
  const [actionId, setActionId] = useState('')
  const [folder, setFolder] = useState<Folder | null>(null)
  const [output, setOutput] = useState<Folder | null>(null)
  const [pattern, setPattern] = useState(DEFAULT_PATTERN)
  const [includeExisting, setIncludeExisting] = useState(false)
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
  const ready =
    action !== null &&
    folder !== null &&
    output !== null &&
    (!needs.open || openPw !== '') &&
    (!needs.permissions || permPw !== '')
  const pick = async (title: string, set: (f: Folder) => void): Promise<void> => {
    const f = await window.papertidy.files.chooseFolder(title)
    if (f) set(f)
  }
  const start = async (): Promise<void> => {
    if (!action || !folder || !output) return
    await watchFolder.start(host, {
      action,
      folder,
      output,
      pattern,
      includeExisting,
      inputPassword: inputPassword || undefined,
      passwords: {
        open: needs.open ? openPw : undefined,
        permissions: needs.permissions ? permPw : undefined
      }
    })
  }

  return (
    <Dialog
      open
      onOpenChange={(o) => {
        if (!o) watchFolder.close()
      }}
    >
      <DialogContent data-testid="watch-dialog" className="max-h-[90vh] max-w-2xl overflow-y-auto">
        <DialogHeader>
          <DialogTitle>Watch Folder</DialogTitle>
          <DialogDescription>
            While PaperTidy is open, each PDF put in the watched folder runs through the Action into the
            output folder. Closing this window keeps watching.
          </DialogDescription>
        </DialogHeader>
        {active ? (
          <div className="flex flex-col gap-2 text-sm">
            <p data-testid="watch-status">
              Watching <b>{active.folder.name}</b> with “{active.action.name}” into{' '}
              <b>{active.output.name}</b>.{' '}
              {working
                ? `Working on ${working}${waiting > 0 ? `, ${waiting} waiting` : ''}.`
                : 'Waiting for files.'}
            </p>
            <div className="max-h-[45vh] overflow-y-auto rounded-md border">
              {log.length === 0 ? (
                <p className="p-2 text-muted-foreground">Nothing yet.</p>
              ) : (
                <table className="w-full text-sm" data-testid="watch-log">
                  <tbody>
                    {log.map((l, i) => (
                      <tr key={i} data-testid="watch-line" data-ok={l.ok} className="border-b last:border-0">
                        <td className="px-2 py-1 text-xs text-muted-foreground">{l.time}</td>
                        <td className="max-w-48 truncate px-2 py-1">{l.name}</td>
                        <td className={cn('px-2 py-1 text-xs', !l.ok && 'text-destructive')}>
                          {l.ok ? `Done → ${l.detail}` : `Failed: ${l.detail}`}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              )}
            </div>
          </div>
        ) : (
          <div className="flex flex-col gap-3 text-sm">
            <div className="flex items-center gap-2">
              <span className="w-28">Action</span>
              {list.length === 0 ? (
                <span className="text-muted-foreground">No Actions yet.</span>
              ) : (
                <select
                  className="h-8 rounded-md border bg-background px-2"
                  aria-label="Action"
                  data-testid="watch-action"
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
            </div>
            <div className="flex items-center gap-2">
              <span className="w-28">Watched folder</span>
              <Button
                size="sm"
                variant="outline"
                data-testid="watch-folder"
                onClick={() => void pick('Folder to Watch', setFolder)}
              >
                Choose…
              </Button>
              <span>{folder?.name ?? 'None yet'}</span>
            </div>
            <label className="ml-28 flex items-center gap-1">
              <input
                type="checkbox"
                checked={includeExisting}
                onChange={(e) => {
                  setIncludeExisting(e.target.checked)
                }}
              />
              Also do the PDFs already there
            </label>
            <div className="flex items-center gap-2">
              <span className="w-28">Output folder</span>
              <Button
                size="sm"
                variant="outline"
                data-testid="watch-output"
                onClick={() => void pick('Output Folder', setOutput)}
              >
                Choose…
              </Button>
              <span>{output?.name ?? 'None yet'}</span>
            </div>
            <div className="flex items-center gap-2">
              <span className="w-28">Names</span>
              <Input
                className="h-8 w-64"
                aria-label="Output names"
                data-testid="watch-pattern"
                value={pattern}
                onChange={(e) => {
                  setPattern(e.target.value)
                }}
              />
            </div>
            <p className="ml-28 text-xs text-muted-foreground">
              An existing name gets a number: “report-Stamp (2).pdf”.
            </p>
            <div className="flex items-center gap-2">
              <span className="w-28">Protected files</span>
              <Input
                type="password"
                className="h-8 w-56"
                placeholder="Their password (optional)"
                value={inputPassword}
                onChange={(e) => {
                  setInputPassword(e.target.value)
                }}
              />
            </div>
            {(needs.open || needs.permissions) && (
              <div className="flex flex-wrap items-center gap-2 rounded-md border p-2">
                <span>The Security step’s passwords (kept only while watching):</span>
                {needs.open && (
                  <Input
                    type="password"
                    className="h-8 w-48"
                    placeholder="Open password"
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
                    value={permPw}
                    onChange={(e) => {
                      setPermPw(e.target.value)
                    }}
                  />
                )}
              </div>
            )}
          </div>
        )}
        <DialogFooter>
          {active ? (
            <Button variant="outline" data-testid="watch-stop" onClick={() => void watchFolder.stop()}>
              Stop Watching
            </Button>
          ) : (
            <Button data-testid="watch-start" disabled={!ready} onClick={() => void start()}>
              Start Watching
            </Button>
          )}
          <Button
            variant="outline"
            data-testid="watch-close"
            onClick={() => {
              watchFolder.close()
            }}
          >
            Close
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
