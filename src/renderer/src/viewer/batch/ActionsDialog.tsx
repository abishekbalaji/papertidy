import { useEffect, useState } from 'react'
import { toast } from 'sonner'
import { create } from 'zustand'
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
import {
  MAX_STEPS,
  newStep,
  sanitizeAction,
  STEP_LABELS,
  stepLabel,
  type Action,
  type ActionStep,
  type StepKind
} from '@shared/automation/actions'
import { StepButtons, StepEditor } from './StepEditor'

/** Tools > Actions… (M18): open or not; and the list, kept here for Run Action. */
export const useActions = create<{ readonly open: boolean; readonly list: readonly Action[] }>(() => ({
  open: false,
  list: []
}))

export const actionsDialog = {
  open(): void {
    useActions.setState({ open: true })
  },
  close(): void {
    useActions.setState({ open: false })
  },
  async reload(): Promise<readonly Action[]> {
    const list = await window.papertidy.actions.list()
    useActions.setState({ list })
    return list
  }
}

const newId = (): string => `a${crypto.randomUUID().replace(/-/g, '').slice(0, 12)}`
const KINDS = Object.keys(STEP_LABELS) as StepKind[]

/** Make, change, reorder and delete Actions; import and export them as files. */
export function ActionsDialog(): React.JSX.Element | null {
  const open = useActions((s) => s.open)
  if (!open) return null
  return <ActionsForm />
}

function ActionsForm(): React.JSX.Element {
  const list = useActions((s) => s.list)
  const [draft, setDraft] = useState<Action | null>(null)
  const [expanded, setExpanded] = useState<number | null>(null)
  const [dirty, setDirty] = useState(false)
  useEffect(() => {
    void actionsDialog.reload().then((l) => {
      if (l[0]) setDraft(l[0])
    })
  }, [])

  const leaveDraft = async (): Promise<boolean> =>
    !dirty ||
    (await confirm(
      'Discard your changes?',
      'The Action you’re editing has changes that aren’t saved.',
      'Discard'
    ))
  const pick = async (a: Action): Promise<void> => {
    if (!(await leaveDraft())) return
    setDraft(a)
    setExpanded(null)
    setDirty(false)
  }
  const change = (a: Action): void => {
    setDraft(a)
    setDirty(true)
  }
  const setStep = (i: number, s: ActionStep): void => {
    if (draft) change({ ...draft, steps: draft.steps.map((x, k) => (k === i ? s : x)) })
  }
  const move = (i: number, d: -1 | 1): void => {
    if (!draft) return
    const steps = [...draft.steps]
    const [s] = steps.splice(i, 1)
    if (s) steps.splice(i + d, 0, s)
    change({ ...draft, steps })
    setExpanded(i + d)
  }

  const save = async (): Promise<void> => {
    if (!draft) return
    if (!sanitizeAction(draft)) {
      toast.error('This Action can’t be saved', {
        description:
          'Give it a name and at least one step, and check each step’s settings (a watermark needs text or a picture).'
      })
      return
    }
    try {
      const saved = await window.papertidy.actions.save(draft)
      await actionsDialog.reload()
      setDraft(saved)
      setDirty(false)
      toast.success(`Saved “${saved.name}”`)
    } catch (err) {
      toast.error('Couldn’t save the Action', {
        description: err instanceof Error ? err.message : String(err)
      })
    }
  }
  const create = async (): Promise<void> => {
    if (!(await leaveDraft())) return
    setDraft({ id: newId(), name: 'New Action', steps: [] })
    setExpanded(null)
    setDirty(true)
  }
  const remove = async (): Promise<void> => {
    if (!draft) return
    if (
      !(await confirm(
        `Delete “${draft.name}”?`,
        'The Action is removed from PaperTidy. Files it made stay.',
        'Delete'
      ))
    )
      return
    await window.papertidy.actions.remove(draft.id)
    const l = await actionsDialog.reload()
    setDraft(l[0] ?? null)
    setDirty(false)
  }
  const doImport = async (): Promise<void> => {
    const r = await window.papertidy.actions.import()
    if (!r) return
    if ('error' in r) {
      toast.error('Couldn’t import the Action', { description: r.error })
      return
    }
    await actionsDialog.reload()
    setDraft(r.action)
    setDirty(false)
    toast.success(`Imported “${r.action.name}”`)
  }
  const doExport = async (): Promise<void> => {
    if (!draft) return
    const r = await window.papertidy.actions.export(draft.id)
    if (r.ok) toast.success(`Exported “${r.message}”`)
    else if (r.message) toast.error('Couldn’t export the Action', { description: r.message })
  }
  const saved = draft ? list.some((a) => a.id === draft.id) : false

  return (
    <Dialog
      open
      onOpenChange={(o) => {
        if (!o)
          void leaveDraft().then((ok) => {
            if (ok) actionsDialog.close()
          })
      }}
    >
      <DialogContent data-testid="actions-dialog" className="max-h-[90vh] max-w-4xl overflow-y-auto">
        <DialogHeader>
          <DialogTitle>Actions</DialogTitle>
          <DialogDescription>
            Steps to run on many files at once (Tools &gt; Run Action…) or from the command line.
          </DialogDescription>
        </DialogHeader>
        <div className="grid grid-cols-[14rem_1fr] gap-4">
          <div className="flex flex-col gap-2">
            <ul
              className="flex min-h-40 flex-col gap-0.5 rounded-md border p-1 text-sm"
              data-testid="actions-list"
            >
              {list.length === 0 && <li className="p-2 text-muted-foreground">No Actions yet.</li>}
              {list.map((a) => (
                <li key={a.id}>
                  <button
                    type="button"
                    data-testid="action-item"
                    className={cn(
                      'w-full truncate rounded px-2 py-1 text-left hover:bg-accent',
                      draft?.id === a.id && 'bg-accent font-medium'
                    )}
                    onClick={() => void pick(a)}
                  >
                    {a.name}
                  </button>
                </li>
              ))}
            </ul>
            <div className="flex flex-wrap gap-1">
              <Button size="sm" variant="outline" data-testid="action-new" onClick={() => void create()}>
                New
              </Button>
              <Button
                size="sm"
                variant="outline"
                disabled={!saved}
                onClick={() => void remove()}
                data-testid="action-delete"
              >
                Delete
              </Button>
              <Button size="sm" variant="ghost" onClick={() => void doImport()} data-testid="action-import">
                Import…
              </Button>
              <Button
                size="sm"
                variant="ghost"
                disabled={!saved || dirty}
                onClick={() => void doExport()}
                data-testid="action-export"
              >
                Export…
              </Button>
            </div>
          </div>
          {draft ? (
            <div className="flex min-w-0 flex-col gap-3">
              <label className="flex items-center gap-2 text-sm">
                Name
                <Input
                  className="h-8"
                  data-testid="action-name"
                  value={draft.name}
                  maxLength={120}
                  onChange={(e) => {
                    change({ ...draft, name: e.target.value })
                  }}
                />
              </label>
              <ol className="flex flex-col gap-2" data-testid="action-steps">
                {draft.steps.length === 0 && (
                  <li className="text-sm text-muted-foreground">Add the first step below.</li>
                )}
                {draft.steps.map((s, i) => (
                  <li key={i} className="rounded-md border p-2" data-testid="action-step" data-kind={s.kind}>
                    <div className="flex items-center gap-2">
                      <span className="w-5 text-sm text-muted-foreground">{i + 1}.</span>
                      <button
                        type="button"
                        className="min-w-0 flex-1 truncate text-left text-sm font-medium"
                        onClick={() => {
                          setExpanded(expanded === i ? null : i)
                        }}
                      >
                        {stepLabel(s)}
                      </button>
                      <StepButtons
                        first={i === 0}
                        last={i === draft.steps.length - 1}
                        onUp={() => {
                          move(i, -1)
                        }}
                        onDown={() => {
                          move(i, 1)
                        }}
                        onRemove={() => {
                          change({ ...draft, steps: draft.steps.filter((_, k) => k !== i) })
                          setExpanded(null)
                        }}
                      />
                    </div>
                    {expanded === i && (
                      <div className="mt-2 border-t pt-2">
                        <StepEditor
                          step={s}
                          onChange={(n) => {
                            setStep(i, n)
                          }}
                        />
                      </div>
                    )}
                  </li>
                ))}
              </ol>
              <label className="flex items-center gap-2 text-sm">
                Add a step
                <select
                  className="h-8 rounded-md border bg-background px-2 text-sm"
                  data-testid="action-add-step"
                  value=""
                  disabled={draft.steps.length >= MAX_STEPS}
                  onChange={(e) => {
                    const kind = KINDS.find((k) => k === e.target.value)
                    if (!kind) return
                    change({ ...draft, steps: [...draft.steps, newStep(kind)] })
                    setExpanded(draft.steps.length)
                  }}
                >
                  <option value="">Choose…</option>
                  {KINDS.map((k) => (
                    <option key={k} value={k}>
                      {STEP_LABELS[k]}
                    </option>
                  ))}
                </select>
              </label>
            </div>
          ) : (
            <p className="text-sm text-muted-foreground">Make a new Action, or import one.</p>
          )}
        </div>
        <DialogFooter>
          <Button
            variant="outline"
            data-testid="actions-close"
            onClick={() =>
              void leaveDraft().then((ok) => {
                if (ok) actionsDialog.close()
              })
            }
          >
            Close
          </Button>
          <Button data-testid="action-save" disabled={!draft || !dirty} onClick={() => void save()}>
            Save
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
