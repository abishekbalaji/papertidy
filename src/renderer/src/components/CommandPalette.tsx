import { useEffect, useMemo, useRef, useState } from 'react'
import { create } from 'zustand'
import { Check } from 'lucide-react'
import { Dialog, DialogContent, DialogDescription, DialogTitle } from '@/components/ui/dialog'
import { cn } from '@/lib/utils'
import { fuzzyFilter } from '@shared/util/fuzzy'
import type { MenuEntry } from '@shared/ipc'
import { displayAccelerator } from '@shared/shortcuts'
import { useDocuments } from '../state/documents'
import { COMMENT_TOOLS, toolKey } from '../viewer/annotations/CommentToolbar'
import { useSettings } from '../state/settings'
import { tools, type ToolId } from '../viewer/annotations/tool-store'
import { FILL_SIGN_TOOLS } from '../viewer/sign/FillSignToolbar'
import { views } from '../viewer/view-store'
import { currentMode, MODES, modes } from '../viewer/mode-store'

/** One thing the palette can run. */
export interface PaletteEntry {
  readonly key: string
  readonly label: string
  readonly path: readonly string[]
  /** An accelerator ("CmdOrCtrl+S") or a single tool key ("H"). */
  readonly shortcut: string | null
  readonly enabled: boolean
  readonly checked: boolean | null
  readonly run: () => void
}

const usePalette = create<{ open: boolean; entries: readonly PaletteEntry[] }>(() => ({
  open: false,
  entries: []
}))

/** The tool modes and the comment and Fill & Sign tools: not in the menu, so the palette adds them. */
function toolEntries(active: string | null, ready: boolean): PaletteEntry[] {
  const pick = (id: ToolId, mode: 'comment' | 'fill'): void => {
    if (!active) return
    if (currentMode(active) !== mode) modes.set(active, mode)
    tools.setTool(id)
  }
  return [
    ...MODES.map((m) => ({
      key: `mode:${m.id}`,
      label: m.label,
      path: ['Tool modes'],
      shortcut: null,
      enabled: ready,
      checked: active !== null && ready ? currentMode(active) === m.id : null,
      run: () => {
        if (active) modes.set(active, m.id, views.get(active)?.page ?? 0)
      }
    })),
    ...COMMENT_TOOLS.filter((t) => t.id !== 'select').map((t) => ({
      key: `tool:${t.id}`,
      label: t.label,
      path: ['Comment tools'],
      shortcut: toolKey(t.id, useSettings.getState().settings?.shortcuts) || null,
      enabled: ready,
      checked: null,
      run: () => {
        pick(t.id, 'comment')
      }
    })),
    ...FILL_SIGN_TOOLS.filter((t) => t.id !== 'select').map((t) => ({
      key: `tool:${t.id}`,
      label: t.label,
      path: ['Fill & Sign tools'],
      shortcut: null,
      enabled: ready,
      checked: null,
      run: () => {
        pick(t.id, 'fill')
      }
    }))
  ]
}

const fromMenu = (m: MenuEntry): PaletteEntry => ({
  key: m.key,
  label: m.label,
  path: m.path,
  shortcut: m.accelerator,
  enabled: m.enabled,
  checked: m.checked,
  run: () => {
    void window.papertidy.menu.run(m.key)
  }
})

/**
 * The command palette (M19, D-042; View > Command Palette…, Ctrl/Cmd+K):
 * every item of the application menu as it is right now, plus the comment
 * and Fill & Sign tools, found by typing.
 */
export const commandPalette = {
  async open(): Promise<void> {
    const menu = await window.papertidy.menu.snapshot()
    const active = useDocuments.getState().activeId
    const ready = active !== null && views.get(active) !== undefined
    usePalette.setState({ open: true, entries: [...menu.map(fromMenu), ...toolEntries(active, ready)] })
  },
  close(): void {
    usePalette.setState({ open: false })
  }
}

const MAX_SHOWN = 1000
const searchText = (e: PaletteEntry): string => [...e.path, e.label].join(' › ')

export function CommandPalette(): React.JSX.Element | null {
  const open = usePalette((s) => s.open)
  if (!open) return null
  return <Palette />
}

function Palette(): React.JSX.Element {
  const entries = usePalette((s) => s.entries)
  const [query, setQuery] = useState('')
  const [at, setAt] = useState(0)
  const list = useRef<HTMLUListElement>(null)
  const shown = useMemo(
    () => fuzzyFilter(entries, query, searchText, (e) => e.label).slice(0, MAX_SHOWN),
    [entries, query]
  )
  const current = Math.min(at, Math.max(0, shown.length - 1))
  useEffect(() => {
    list.current?.querySelector(`[data-index="${current}"]`)?.scrollIntoView({ block: 'nearest' })
  }, [current])

  const run = (e: PaletteEntry | undefined): void => {
    if (!e?.enabled) return
    commandPalette.close()
    // After the palette has closed, so a dialog it opens gets the focus.
    setTimeout(e.run, 0)
  }
  const onKey = (e: React.KeyboardEvent): void => {
    const move = (to: number): void => {
      e.preventDefault()
      setAt(Math.max(0, Math.min(shown.length - 1, to)))
    }
    if (e.key === 'ArrowDown') move(current + 1)
    else if (e.key === 'ArrowUp') move(current - 1)
    else if (e.key === 'PageDown') move(current + 8)
    else if (e.key === 'PageUp') move(current - 8)
    else if (e.key === 'Enter') {
      e.preventDefault()
      run(shown[current])
    }
  }

  return (
    <Dialog
      open
      onOpenChange={(o) => {
        if (!o) commandPalette.close()
      }}
    >
      <DialogContent
        data-testid="command-palette"
        showCloseButton={false}
        className="top-[15%] translate-y-0 gap-0 overflow-hidden p-0 sm:max-w-xl"
        aria-describedby="palette-help"
      >
        <DialogTitle className="sr-only">Command palette</DialogTitle>
        <DialogDescription id="palette-help" className="sr-only">
          Type to find a command, then press Enter. Arrow keys move.
        </DialogDescription>
        <input
          autoFocus
          role="combobox"
          aria-expanded
          aria-controls="palette-list"
          aria-activedescendant={shown[current] ? `palette-${current}` : undefined}
          aria-label="Command"
          data-testid="palette-input"
          className="h-12 w-full border-b bg-transparent px-4 text-sm outline-none placeholder:text-muted-foreground"
          placeholder="Type a command…"
          value={query}
          onChange={(e) => {
            setQuery(e.target.value)
            setAt(0)
          }}
          onKeyDown={onKey}
        />
        <ul
          ref={list}
          id="palette-list"
          role="listbox"
          aria-label="Commands"
          className="max-h-[50vh] overflow-y-auto py-1"
        >
          {shown.length === 0 && (
            <li className="px-4 py-3 text-sm text-muted-foreground">No matching commands.</li>
          )}
          {shown.map((e, i) => (
            <li
              key={e.key}
              id={`palette-${i}`}
              role="option"
              aria-selected={i === current}
              aria-disabled={!e.enabled}
              data-index={i}
              data-testid="palette-item"
              data-key={e.key}
              className={cn(
                'flex cursor-default items-center gap-2 px-4 py-1.5 text-sm',
                i === current && 'bg-accent',
                !e.enabled && 'text-muted-foreground'
              )}
              title={e.enabled ? undefined : 'Not available now (open a document, or select something first)'}
              onMouseMove={() => {
                setAt(i)
              }}
              onClick={() => {
                run(e)
              }}
            >
              <span className="w-4 shrink-0">
                {e.checked && <Check className="size-3.5" aria-label="On" />}
              </span>
              <span className="min-w-0 flex-1 truncate">
                {e.path.length > 0 && <span className="text-muted-foreground">{e.path.join(' › ')} › </span>}
                {e.label}
              </span>
              {e.shortcut && (
                <kbd className="shrink-0 rounded border bg-muted px-1.5 font-sans text-xs text-muted-foreground">
                  {e.shortcut.length === 1
                    ? e.shortcut
                    : displayAccelerator(e.shortcut, window.papertidy.platform)}
                </kbd>
              )}
            </li>
          ))}
        </ul>
      </DialogContent>
    </Dialog>
  )
}
