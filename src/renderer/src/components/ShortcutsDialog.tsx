import { useEffect, useMemo, useState } from 'react'
import { create } from 'zustand'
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
import { confirm } from '@/components/confirm'
import { fuzzyFilter } from '@shared/fuzzy'
import type { MenuEntry } from '@shared/ipc'
import {
  acceleratorFromPress,
  displayAccelerator,
  isMenuAccelerator,
  MODIFIER_KEYS,
  shortcutConflicts,
  toolShortcutId,
  type KeyPress
} from '@shared/shortcuts'
import { useSettings } from '../state/settings'
import { COMMENT_TOOLS, toolKey } from '../viewer/annotations/CommentToolbar'

/** Shortcuts that can't be changed (main's FIXED_SHORTCUTS). */
const FIXED = new Set(['edit-undo', 'edit-redo', 'view-command-palette', 'help-shortcuts'])

/** The viewer's own keys (not in any menu, not changeable). */
const VIEWER_KEYS: readonly { readonly label: string; readonly keys: string }[] = [
  { label: 'Next screen, then next page', keys: 'Page Down · Space' },
  { label: 'Previous screen, then previous page', keys: 'Page Up · Shift+Space' },
  { label: 'First page / last page', keys: 'Home / End' },
  { label: 'Next / previous page (no sideways scrolling)', keys: '→ / ←' },
  { label: 'Move the selected annotation (Shift: further)', keys: 'Arrow keys' },
  { label: 'Delete the selected annotation', keys: 'Delete · Backspace' },
  { label: 'Next / previous form field', keys: 'Tab / Shift+Tab' },
  { label: 'Clear the selection; back to the Select tool', keys: 'Esc' },
  { label: 'Leave Presentation Mode', keys: 'Esc' },
  { label: 'Tab bar: next / previous tab; close the focused tab', keys: '→ / ← · Delete' },
  { label: 'Move between the tabs, tool modes, toolbar, sidebar and page', keys: 'F6 / Shift+F6' }
]

interface Row {
  /** The settings key: a menu item id, or tool:<id>. */
  readonly id: string
  readonly label: string
  readonly group: string
  readonly current: string | null
  readonly original: string | null
  readonly fixed: boolean
  readonly tool: boolean
}

const useShortcutsDialog = create<{ open: boolean }>(() => ({ open: false }))

export const shortcutsDialog = {
  open(): void {
    useShortcutsDialog.setState({ open: true })
  },
  close(): void {
    void window.folio.menu.record(false)
    useShortcutsDialog.setState({ open: false })
  }
}

const show = (acc: string | null, tool: boolean): string =>
  !acc ? '—' : tool ? acc : displayAccelerator(acc, window.folio.platform)

/**
 * Help > Keyboard Shortcuts… (M19, D-042): every shortcut, filterable, and
 * the editor. Changes go to settings.shortcuts; main rebuilds the menu
 * with them.
 */
export function ShortcutsDialog(): React.JSX.Element | null {
  const open = useShortcutsDialog((s) => s.open)
  if (!open) return null
  return <Shortcuts />
}

function Shortcuts(): React.JSX.Element {
  const shortcuts = useSettings((s) => s.settings?.shortcuts)
  const [menu, setMenu] = useState<readonly MenuEntry[]>([])
  const [query, setQuery] = useState('')
  const [recording, setRecording] = useState<string | null>(null)
  const [problem, setProblem] = useState<{ id: string; text: string; assign?: () => void } | null>(null)
  useEffect(() => {
    let live = true
    void window.folio.menu.snapshot().then((m) => {
      if (live) setMenu(m)
    })
    return () => {
      live = false
    }
  }, [shortcuts])

  const rows = useMemo<Row[]>(() => {
    const fromMenu = menu
      .filter((m) => m.key.startsWith('id:') && !m.key.startsWith('id:file-recent-'))
      .map((m) => {
        const id = m.key.slice(3)
        return {
          id,
          label: m.label,
          group: m.path.join(' › '),
          current: m.accelerator,
          original: m.defaultAccelerator,
          fixed: FIXED.has(id),
          tool: false
        }
      })
    const tools = COMMENT_TOOLS.map((t) => ({
      id: toolShortcutId(t.id),
      label: t.label,
      group: 'Comment tools (with the Comment toolbar open)',
      current: toolKey(t.id, shortcuts) || null,
      original: t.key,
      fixed: false,
      tool: true
    }))
    return [...fromMenu, ...tools]
  }, [menu, shortcuts])

  const save = async (next: Record<string, string>): Promise<void> => {
    await window.folio.settings.update({ shortcuts: next })
  }
  const setShortcut = async (row: Row, acc: string, clear: readonly string[] = []): Promise<void> => {
    const next = new Map(Object.entries(shortcuts ?? {}))
    const put = (id: string, value: string, original: string | null): void => {
      if (value === (original ?? '')) next.delete(id)
      else next.set(id, value)
    }
    put(row.id, acc, row.original)
    for (const id of clear) put(id, '', rows.find((r) => r.id === id)?.original ?? null)
    await save(Object.fromEntries(next))
  }

  const take = async (row: Row, press: KeyPress): Promise<void> => {
    setRecording(null)
    if (press.key === 'Escape') return
    let acc: string | null
    if (row.tool) {
      const letter = /^Key([A-Z])$/.exec(press.code)?.[1]
      acc = letter && !press.ctrl && !press.alt && !press.meta && !press.shift ? letter : null
      if (!acc) {
        setProblem({ id: row.id, text: 'A tool’s shortcut is one letter, with no Ctrl, Alt or Shift.' })
        return
      }
    } else {
      acc = acceleratorFromPress(press, window.folio.platform)
      if (!acc || !isMenuAccelerator(acc)) {
        setProblem({
          id: row.id,
          text: 'Use Ctrl (⌘ on a Mac) or Alt with a key, or a function key. A letter alone would stop typing.'
        })
        return
      }
    }
    const current = Object.fromEntries(rows.map((r) => [r.id, r.current]))
    const clash = shortcutConflicts(row.id, acc, current, window.folio.platform)
    const names = clash.map((id) => `“${rows.find((r) => r.id === id)?.label ?? id}”`).join(', ')
    if (clash.some((id) => FIXED.has(id))) {
      setProblem({ id: row.id, text: `${show(acc, row.tool)} belongs to ${names}, which can’t change.` })
      return
    }
    const value = acc
    if (clash.length > 0) {
      setProblem({
        id: row.id,
        text: `${show(value, row.tool)} is already ${names}.`,
        assign: () => {
          setProblem(null)
          void setShortcut(row, value, clash)
        }
      })
      return
    }
    setProblem(null)
    await setShortcut(row, value)
  }

  // The recorded press arrives from main (it keeps it from the menu).
  useEffect(() => {
    if (!recording) return undefined
    const row = rows.find((r) => r.id === recording)
    const off = window.folio.menu.onPressed((p) => {
      if (row) void take(row, p)
    })
    void window.folio.menu.record(true)
    // A press main didn't take (it takes real ones first) comes here.
    const onKey = (e: KeyboardEvent): void => {
      if (MODIFIER_KEYS.has(e.key)) return
      e.preventDefault()
      e.stopPropagation()
      if (row)
        void take(row, {
          key: e.key,
          code: e.code,
          ctrl: e.ctrlKey,
          alt: e.altKey,
          shift: e.shiftKey,
          meta: e.metaKey
        })
    }
    window.addEventListener('keydown', onKey, true)
    return () => {
      off()
      window.removeEventListener('keydown', onKey, true)
      void window.folio.menu.record(false)
    }
    // take reads rows and shortcuts, which are in the dependencies through rows.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [recording, rows])

  const shown = query
    ? fuzzyFilter(rows, query, (r) => `${r.group} › ${r.label} ${show(r.current, r.tool)}`)
    : rows
  const groups = [...new Set(shown.map((r) => r.group))]
  const viewer = query ? fuzzyFilter(VIEWER_KEYS, query, (v) => `Viewer ${v.label} ${v.keys}`) : VIEWER_KEYS
  const changed = Object.keys(shortcuts ?? {}).length

  return (
    <Dialog
      open
      onOpenChange={(o) => {
        if (!o) shortcutsDialog.close()
      }}
    >
      <DialogContent
        data-testid="shortcuts-dialog"
        className="max-h-[90vh] grid-rows-[auto_auto_1fr_auto] sm:max-w-3xl"
      >
        <DialogHeader>
          <DialogTitle>Keyboard Shortcuts</DialogTitle>
          <DialogDescription>
            Every shortcut in Folio. Choose Change, then press the new keys (Esc cancels).
          </DialogDescription>
        </DialogHeader>
        <Input
          autoFocus
          placeholder="Find a command or a shortcut…"
          aria-label="Find a shortcut"
          data-testid="shortcuts-filter"
          value={query}
          onChange={(e) => {
            setQuery(e.target.value)
          }}
        />
        <div className="min-h-0 overflow-y-auto pr-1" data-testid="shortcuts-list">
          {groups.map((g) => (
            <section key={g} className="mb-3">
              <h3 className="mb-1 text-xs font-medium text-muted-foreground">{g}</h3>
              <table className="w-full text-sm">
                <tbody>
                  {shown
                    .filter((r) => r.group === g)
                    .map((r) => (
                      <tr
                        key={r.id}
                        data-testid="shortcut-row"
                        data-id={r.id}
                        className="border-b last:border-0"
                      >
                        <td className="py-1 pr-2">{r.label}</td>
                        <td className="w-40 py-1">
                          {recording === r.id ? (
                            <span className="text-xs text-primary" data-testid="shortcut-recording">
                              Press the new shortcut…
                            </span>
                          ) : (
                            <kbd
                              data-testid="shortcut-keys"
                              className="rounded border bg-muted px-1.5 font-sans text-xs text-muted-foreground"
                            >
                              {show(r.current, r.tool)}
                            </kbd>
                          )}
                          {problem?.id === r.id && (
                            <div
                              className="mt-1 text-xs text-destructive"
                              role="alert"
                              data-testid="shortcut-problem"
                            >
                              {problem.text}{' '}
                              {problem.assign && (
                                <button
                                  type="button"
                                  className="underline"
                                  data-testid="shortcut-assign"
                                  onClick={problem.assign}
                                >
                                  Use it here instead
                                </button>
                              )}
                            </div>
                          )}
                        </td>
                        <td className="w-56 py-1 text-right">
                          {r.fixed ? (
                            <span className="text-xs text-muted-foreground">Fixed</span>
                          ) : (
                            <span className="inline-flex gap-1">
                              <Button
                                size="sm"
                                variant="ghost"
                                data-testid="shortcut-change"
                                aria-label={`Change the shortcut for ${r.label}`}
                                onClick={() => {
                                  setProblem(null)
                                  setRecording(recording === r.id ? null : r.id)
                                }}
                              >
                                {recording === r.id ? 'Cancel' : 'Change'}
                              </Button>
                              {r.current && (
                                <Button
                                  size="sm"
                                  variant="ghost"
                                  data-testid="shortcut-remove"
                                  aria-label={`Remove the shortcut for ${r.label}`}
                                  onClick={() => void setShortcut(r, '')}
                                >
                                  Remove
                                </Button>
                              )}
                              {(r.current ?? '') !== (r.original ?? '') && (
                                <Button
                                  size="sm"
                                  variant="ghost"
                                  data-testid="shortcut-reset"
                                  aria-label={`Reset the shortcut for ${r.label}`}
                                  onClick={() => void setShortcut(r, r.original ?? '')}
                                >
                                  Reset
                                </Button>
                              )}
                            </span>
                          )}
                        </td>
                      </tr>
                    ))}
                </tbody>
              </table>
            </section>
          ))}
          {viewer.length > 0 && (
            <section className="mb-3">
              <h3 className="mb-1 text-xs font-medium text-muted-foreground">Viewer (fixed)</h3>
              <table className="w-full text-sm">
                <tbody>
                  {viewer.map((v) => (
                    <tr key={v.label} className="border-b last:border-0" data-testid="viewer-key-row">
                      <td className="py-1 pr-2">{v.label}</td>
                      <td className="w-64 py-1 text-right">
                        <kbd className="rounded border bg-muted px-1.5 font-sans text-xs text-muted-foreground">
                          {v.keys}
                        </kbd>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </section>
          )}
          {groups.length === 0 && viewer.length === 0 && (
            <p className="text-sm text-muted-foreground">No shortcut matches “{query}”.</p>
          )}
        </div>
        <DialogFooter>
          <Button
            variant="outline"
            data-testid="shortcuts-reset-all"
            disabled={changed === 0}
            onClick={() =>
              void confirm(
                'Reset every shortcut?',
                `${changed} changed shortcuts go back to Folio’s own.`,
                'Reset All'
              ).then(async (yes) => {
                if (!yes) return
                await save({})
                toast.message('Shortcuts reset')
              })
            }
          >
            Reset All
          </Button>
          <Button
            data-testid="shortcuts-close"
            onClick={() => {
              shortcutsDialog.close()
            }}
          >
            Close
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
