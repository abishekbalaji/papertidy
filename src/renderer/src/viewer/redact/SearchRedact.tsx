import { useMemo, useState } from 'react'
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
import {
  DEFAULT_PRESETS,
  MAX_PRESETS,
  patternProblem,
  presetPattern,
  termPattern,
  type PatternHit,
  type PatternPreset,
  type PatternSpec
} from '@shared/redaction/redact-patterns'
import type { EngineHost } from '../../engine-host/engine-host'
import type { CommandBus } from '../../state/commands'
import type { DocumentController } from '../../state/documents'
import { useSettings } from '../../state/settings'
import { views } from '../view-store'
import { findPatterns } from './search-redact'

/** Characters of context the engine gives on each side of a hit (shorter means the line ended). */
const CONTEXT = 30

/** Edit the presets: name, pattern, case; add, remove, restore the defaults. */
function PresetsDialog({ onClose }: { onClose: () => void }): React.JSX.Element {
  const saved = useSettings((s) => s.settings?.redactionPresets ?? DEFAULT_PRESETS)
  const [list, setList] = useState<PatternPreset[]>(() => saved.map((p) => ({ ...p })))
  const [error, setError] = useState<string | null>(null)
  const set = (i: number, patch: Partial<PatternPreset>): void => {
    setList((l) => l.map((p, k) => (k === i ? { ...p, ...patch } : p)))
    setError(null)
  }
  const save = async (): Promise<void> => {
    for (const p of list) {
      if (!p.name.trim()) {
        setError('Every pattern needs a name.')
        return
      }
      const why = patternProblem(presetPattern(p))
      if (why) {
        setError(`${p.name}: ${why}`)
        return
      }
    }
    await window.papertidy.settings.update({ redactionPresets: list })
    onClose()
  }
  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open) onClose()
      }}
    >
      <DialogContent data-testid="presets-dialog" className="max-h-[90vh] overflow-y-auto sm:max-w-2xl">
        <DialogHeader>
          <DialogTitle>Search Patterns</DialogTitle>
          <DialogDescription>
            JavaScript regular expressions. Card numbers must also pass the Luhn check, and phone numbers have
            7 to 15 digits.
          </DialogDescription>
        </DialogHeader>
        <ul className="flex flex-col gap-2">
          {list.map((p, i) => (
            <li
              key={p.id}
              className="grid grid-cols-[10rem_1fr_auto_auto] items-center gap-2"
              data-testid="preset-row"
            >
              <Input
                aria-label="Name"
                value={p.name}
                maxLength={80}
                onChange={(e) => {
                  set(i, { name: e.target.value })
                }}
              />
              <Input
                aria-label="Pattern"
                className="font-mono text-xs"
                value={p.pattern}
                maxLength={2000}
                onChange={(e) => {
                  set(i, { pattern: e.target.value })
                }}
              />
              <label className="flex items-center gap-1 text-xs whitespace-nowrap">
                <input
                  type="checkbox"
                  checked={p.caseSensitive}
                  onChange={(e) => {
                    set(i, { caseSensitive: e.target.checked })
                  }}
                />
                Aa
              </label>
              <Button
                variant="ghost"
                size="sm"
                aria-label={`Remove ${p.name}`}
                onClick={() => {
                  setList((l) => l.filter((_, k) => k !== i))
                }}
              >
                Remove
              </Button>
            </li>
          ))}
        </ul>
        <div className="flex gap-2">
          <Button
            variant="outline"
            size="sm"
            data-testid="preset-add"
            disabled={list.length >= MAX_PRESETS}
            onClick={() => {
              setList((l) => [
                ...l,
                {
                  id: `custom-${Date.now().toString(36)}`,
                  name: 'My pattern',
                  pattern: '',
                  caseSensitive: false
                }
              ])
            }}
          >
            Add pattern
          </Button>
          <Button
            variant="outline"
            size="sm"
            onClick={() => {
              setList(DEFAULT_PRESETS.map((p) => ({ ...p })))
            }}
          >
            Restore defaults
          </Button>
        </div>
        {error && (
          <p className="text-sm text-destructive" role="alert" data-testid="preset-error">
            {error}
          </p>
        )}
        <DialogFooter>
          <Button variant="outline" onClick={onClose}>
            Cancel
          </Button>
          <Button data-testid="preset-save" onClick={() => void save()}>
            Save
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}

/**
 * Search & Redact (M10): terms or regular expressions, and presets; the
 * hits are listed with their context, and the ticked ones become marks.
 */
export function SearchRedact({
  docId,
  host,
  docs,
  commands
}: {
  docId: string
  host: EngineHost
  docs: DocumentController
  commands: CommandBus
}): React.JSX.Element {
  const presets = useSettings((s) => s.settings?.redactionPresets ?? DEFAULT_PRESETS)
  const [terms, setTerms] = useState('')
  const [caseSensitive, setCase] = useState(false)
  const [wholeWord, setWhole] = useState(false)
  const [regex, setRegex] = useState(false)
  const [chosen, setChosen] = useState<ReadonlySet<string>>(new Set())
  const [editing, setEditing] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [result, setResult] = useState<{
    hits: PatternHit[]
    names: string[]
    truncated: boolean
    on: ReadonlySet<number>
  } | null>(null)
  const [busy, setBusy] = useState(false)

  const search = async (): Promise<void> => {
    const specs: PatternSpec[] = []
    const names: string[] = []
    for (const t of terms
      .split('\n')
      .map((s) => s.trim())
      .filter(Boolean)) {
      const spec = termPattern(t, { caseSensitive, wholeWord, regex })
      const why = patternProblem(spec)
      if (why) {
        setError(`“${t}”: ${why}`)
        return
      }
      specs.push(spec)
      names.push(t)
    }
    for (const p of presets.filter((x) => chosen.has(x.id))) {
      specs.push(presetPattern(p))
      names.push(p.name)
    }
    if (specs.length === 0) {
      setError('Type something to find, or choose a pattern.')
      return
    }
    setError(null)
    setBusy(true)
    const r = await findPatterns(host, docs, docId, specs)
    setBusy(false)
    if (!r.ok) {
      if (r.error.code !== 'CANCELLED') setError(r.error.message)
      return
    }
    setResult({
      hits: r.value.hits,
      names,
      truncated: r.value.truncated,
      on: new Set(r.value.hits.map((_, i) => i))
    })
  }

  const mark = async (): Promise<void> => {
    if (!result) return
    const items = result.hits
      .filter((_, i) => result.on.has(i))
      .map((h) => ({ page: h.page, quads: h.quads.map((q) => [...q]) }))
    if (items.length === 0) return
    const r = await commands.run(docId, { kind: 'addRedactions', items })
    if (r.ok) {
      toast.success(`Marked ${items.length} ${items.length === 1 ? 'match' : 'matches'} for redaction`)
      setResult(null)
    }
  }

  const byPage = useMemo(() => {
    const m = new Map<number, number[]>()
    result?.hits.forEach((h, i) => {
      m.set(h.page, [...(m.get(h.page) ?? []), i])
    })
    return [...m.entries()]
  }, [result])

  const toggle = (i: number): void => {
    setResult((r) => {
      if (!r) return r
      const on = new Set(r.on)
      if (on.has(i)) on.delete(i)
      else on.add(i)
      return { ...r, on }
    })
  }

  return (
    <section className="flex min-h-0 flex-col gap-2" data-testid="search-redact">
      <form
        className="flex flex-col gap-2"
        onSubmit={(e) => {
          e.preventDefault()
          void search()
        }}
      >
        <textarea
          data-testid="redact-terms"
          aria-label="Words or phrases to find, one per line"
          placeholder="Words or phrases, one per line"
          rows={3}
          className="w-full resize-y rounded-md border bg-background px-2 py-1 text-sm"
          value={terms}
          onChange={(e) => {
            setTerms(e.target.value)
          }}
        />
        <div className="flex flex-wrap gap-x-3 gap-y-1 text-xs">
          {(
            [
              ['Match case', caseSensitive, setCase, 'redact-case'],
              ['Whole words', wholeWord, setWhole, 'redact-whole'],
              ['Regular expressions', regex, setRegex, 'redact-regex']
            ] as const
          ).map(([label, value, setter, id]) => (
            <label key={id} className="flex items-center gap-1">
              <input
                type="checkbox"
                data-testid={id}
                checked={value}
                onChange={(e) => {
                  setter(e.target.checked)
                }}
              />
              {label}
            </label>
          ))}
        </div>
        <fieldset className="flex flex-col gap-1 text-xs">
          <legend className="mb-1 flex w-full items-center justify-between font-medium">
            Patterns
            <Button
              type="button"
              variant="link"
              size="sm"
              className="h-auto p-0 text-xs"
              data-testid="redact-edit-presets"
              onClick={() => {
                setEditing(true)
              }}
            >
              Edit…
            </Button>
          </legend>
          {presets.map((p) => (
            <label key={p.id} className="flex items-center gap-1.5">
              <input
                type="checkbox"
                data-testid={`preset-${p.id}`}
                checked={chosen.has(p.id)}
                onChange={(e) => {
                  setChosen((s) => {
                    const next = new Set(s)
                    if (e.target.checked) next.add(p.id)
                    else next.delete(p.id)
                    return next
                  })
                }}
              />
              {p.name}
            </label>
          ))}
        </fieldset>
        {error && (
          <p className="text-xs text-destructive" role="alert" data-testid="redact-search-error">
            {error}
          </p>
        )}
        <Button type="submit" size="sm" data-testid="redact-search" disabled={busy}>
          {busy ? 'Searching…' : 'Find'}
        </Button>
      </form>
      {result && (
        <div className="flex min-h-0 flex-col gap-1.5" data-testid="redact-results">
          <div className="flex items-center gap-2 text-xs">
            <span className="flex-1" data-testid="redact-results-count">
              {result.hits.length === 0
                ? 'Nothing found.'
                : `${result.hits.length}${result.truncated ? '+' : ''} found, ${result.on.size} ticked`}
            </span>
            {result.hits.length > 0 && (
              <>
                <Button
                  variant="ghost"
                  size="sm"
                  className="h-6 px-1.5 text-xs"
                  onClick={() => {
                    setResult((r) => (r ? { ...r, on: new Set(r.hits.map((_, i) => i)) } : r))
                  }}
                >
                  All
                </Button>
                <Button
                  variant="ghost"
                  size="sm"
                  className="h-6 px-1.5 text-xs"
                  onClick={() => {
                    setResult((r) => (r ? { ...r, on: new Set() } : r))
                  }}
                >
                  None
                </Button>
              </>
            )}
          </div>
          {result.truncated && (
            <p className="text-xs text-amber-700 dark:text-amber-400">
              Only the first {result.hits.length} are listed. Mark them, then search again.
            </p>
          )}
          <ul className="min-h-0 flex-1 overflow-y-auto text-xs">
            {byPage.map(([page, idx]) => (
              <li key={page}>
                <div className="sticky top-0 bg-background py-0.5 font-medium text-muted-foreground">
                  Page {page + 1}
                </div>
                <ul>
                  {idx.map((i) => {
                    const h = result.hits[i]
                    if (!h) return null
                    return (
                      <li key={i} className="flex items-start gap-1.5 py-0.5" data-testid="redact-hit">
                        <input
                          type="checkbox"
                          className="mt-0.5"
                          aria-label={`Mark ${h.text}`}
                          checked={result.on.has(i)}
                          onChange={() => {
                            toggle(i)
                          }}
                        />
                        <button
                          type="button"
                          className="min-w-0 flex-1 text-left"
                          title={result.names[h.pattern]}
                          onClick={() => {
                            const q = h.quads[0]
                            views.jumpTo(docId, h.page, q?.[0] ?? null, q?.[1] ?? null)
                          }}
                        >
                          <span className="text-muted-foreground">
                            {h.before.length >= CONTEXT ? '…' : ''}
                            {h.before}
                          </span>
                          <mark className="rounded-sm bg-red-200 px-0.5 dark:bg-red-900">{h.text}</mark>
                          <span className="text-muted-foreground">
                            {h.after}
                            {h.after.length >= CONTEXT ? '…' : ''}
                          </span>
                        </button>
                      </li>
                    )
                  })}
                </ul>
              </li>
            ))}
          </ul>
          {result.hits.length > 0 && (
            <Button
              size="sm"
              data-testid="redact-mark-hits"
              disabled={result.on.size === 0}
              onClick={() => void mark()}
            >
              Mark {result.on.size} for redaction
            </Button>
          )}
        </div>
      )}
      {editing && (
        <PresetsDialog
          onClose={() => {
            setEditing(false)
          }}
        />
      )}
    </section>
  )
}
