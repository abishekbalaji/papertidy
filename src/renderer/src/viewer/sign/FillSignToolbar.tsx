import {
  Layers,
  AArrowDown,
  AArrowUp,
  CalendarDays,
  Check,
  Dot,
  MousePointer2,
  Type,
  X,
  type LucideIcon
} from 'lucide-react'
import type { AnnotColor, AnnotProps } from '@shared/engine-types'
import { Button } from '@/components/ui/button'
import { cn } from '@/lib/utils'
import type { CommandBus } from '../../state/commands'
import { annotSelection, peekAnnotations } from '../annotations/annotation-store'
import { tools, useTools, type ToolId } from '../annotations/tool-store'
import { pageVersion, views } from '../view-store'
import { SignMenu } from './SignMenu'
import { signatureLibrary } from './signature-library'
import { toast } from 'sonner'

export const FILL_SIGN_TOOLS: readonly {
  readonly id: ToolId
  readonly label: string
  readonly icon: LucideIcon
}[] = [
  { id: 'select', label: 'Select', icon: MousePointer2 },
  { id: 'fs-text', label: 'Add text', icon: Type },
  { id: 'fs-date', label: 'Add today’s date', icon: CalendarDays },
  { id: 'fs-check', label: 'Add a check mark', icon: Check },
  { id: 'fs-cross', label: 'Add a cross', icon: X },
  { id: 'fs-dot', label: 'Add a dot', icon: Dot }
]

/** Ink colours for filling in forms. */
const COLOURS: readonly { readonly name: string; readonly color: AnnotColor }[] = [
  { name: 'Black', color: [0, 0, 0] },
  { name: 'Blue', color: [0.1, 0.2, 0.6] },
  { name: 'Red', color: [0.8, 0.1, 0.1] }
]

const SIZES = [8, 9, 10, 11, 12, 14, 16, 18, 20, 24, 28, 32, 36, 48] as const

const css = (c: AnnotColor): string =>
  `rgb(${Math.round((c[0] ?? 0) * 255)} ${Math.round((c[1] ?? 0) * 255)} ${Math.round((c[2] ?? 0) * 255)})`

/**
 * Applies a Fill & Sign style change to the selected text and marks too (one
 * undo step), as Acrobat does: text takes the size and colour; check marks,
 * crosses and dots take the colour.
 */
function styleSelection(
  commands: CommandBus,
  docId: string,
  change: { size?: number; color?: AnnotColor }
): void {
  const sel = annotSelection.get()
  const v = views.get(docId)
  if (sel.docId !== docId || sel.ids.length === 0 || !v) return
  const picked = (peekAnnotations(docId, sel.page, pageVersion(v, sel.page)) ?? []).filter(
    (a) => sel.ids.includes(a.id) && a.editable
  )
  const text = picked.filter((a) => a.type === 'FreeText')
  const marks = picked.filter((a) => a.type === 'Ink' || a.type === 'Circle')
  const run = (ids: number[], props: AnnotProps): void => {
    if (ids.length > 0) void commands.run(docId, { kind: 'setAnnotationProps', page: sel.page, ids, props })
  }
  if (change.size !== undefined)
    run(
      text.map((a) => a.id),
      { font: { size: change.size } }
    )
  if (change.color) {
    run(
      text.map((a) => a.id),
      { font: { color: change.color } }
    )
    run(
      marks.filter((a) => a.type === 'Ink').map((a) => a.id),
      { color: change.color }
    )
    run(
      marks.filter((a) => a.type === 'Circle').map((a) => a.id),
      { color: change.color, interiorColor: change.color }
    )
  }
}

/**
 * The Fill & Sign toolbar (View > Fill & Sign, M7): click the page to add
 * text, the date, a check mark, a cross or a dot. Placed items can be
 * clicked, dragged and resized with any of these tools.
 */
export function FillSignToolbar({
  docId,
  commands,
  onFlatten
}: {
  docId: string
  commands: CommandBus
  /** Flatten the placed signatures into the page now. */
  onFlatten: () => void
}): React.JSX.Element | null {
  const open = useTools((s) => s.fillSignOpen)
  const tool = useTools((s) => s.tool)
  const size = useTools((s) => s.fillSize)
  const color = useTools((s) => s.colors['fs-text'])
  const signing = useTools((s) => (s.tool === 'fs-sign' ? (s.signing?.entry.id ?? null) : null))
  if (!open) return null
  const step = (dir: 1 | -1): void => {
    const next = dir > 0 ? SIZES.find((s) => s > size) : [...SIZES].reverse().find((s) => s < size)
    if (next === undefined) return
    tools.setFillSize(next)
    styleSelection(commands, docId, { size: next })
  }
  return (
    <div
      className="flex h-10 shrink-0 items-center gap-1 border-b bg-muted/40 px-2 text-sm"
      role="toolbar"
      aria-label="Fill and sign"
      data-testid="fill-sign-toolbar"
    >
      <span className="mr-2 font-medium">Fill &amp; Sign</span>
      <SignMenu
        active={signing}
        onPick={(entry) => {
          signatureLibrary.payload(entry.id).then(
            (payload) => {
              tools.sign(entry, payload)
            },
            () => {
              toast.error('Couldn’t open that signature', { description: 'It is missing or damaged.' })
            }
          )
        }}
      />
      <div className="mx-2 h-5 w-px bg-border" />
      {FILL_SIGN_TOOLS.map((t) => (
        <Button
          key={t.id}
          variant="ghost"
          size="icon-sm"
          aria-label={t.label}
          aria-pressed={tool === t.id}
          title={t.label}
          data-testid={`tool-${t.id}`}
          className={cn(tool === t.id && 'bg-accent text-accent-foreground')}
          onClick={() => {
            tools.setTool(t.id)
          }}
        >
          <t.icon />
        </Button>
      ))}
      <div className="mx-2 h-5 w-px bg-border" />
      <Button
        variant="ghost"
        size="icon-sm"
        aria-label="Smaller text"
        title="Smaller text"
        disabled={size <= SIZES[0]}
        onClick={() => {
          step(-1)
        }}
      >
        <AArrowDown />
      </Button>
      <span className="w-10 text-center text-xs tabular-nums" data-testid="fill-size">
        {size} pt
      </span>
      <Button
        variant="ghost"
        size="icon-sm"
        aria-label="Larger text"
        title="Larger text"
        disabled={size >= (SIZES[SIZES.length - 1] ?? 48)}
        onClick={() => {
          step(1)
        }}
      >
        <AArrowUp />
      </Button>
      <div className="mx-2 h-5 w-px bg-border" />
      <div className="flex items-center gap-1" role="radiogroup" aria-label="Colour">
        {COLOURS.map((c) => {
          const on = c.color.every((v, i) => Math.abs(v - (color[i] ?? -1)) < 1e-3)
          return (
            <button
              key={c.name}
              type="button"
              role="radio"
              aria-checked={on}
              aria-label={c.name}
              title={c.name}
              data-testid={`fill-color-${c.name.toLowerCase()}`}
              className={cn(
                'size-5 rounded-full border border-black/20',
                on && 'ring-2 ring-ring ring-offset-1 ring-offset-background'
              )}
              style={{ background: css(c.color) }}
              onClick={() => {
                tools.setFillColor(c.color)
                styleSelection(commands, docId, { color: c.color })
              }}
            />
          )
        })}
      </div>
      <span className="ml-3 truncate text-xs text-muted-foreground">
        {tool === 'select' ? 'Pick a tool, then click the page.' : 'Click the page. Esc to stop.'}
      </span>
      <Button
        variant="ghost"
        size="sm"
        className="ml-auto"
        data-testid="flatten-signatures"
        title="Make the placed signatures part of the page now (they are flattened when saving anyway, unless Preferences say otherwise)"
        onClick={onFlatten}
      >
        <Layers /> Flatten
      </Button>
      <Button
        variant="ghost"
        size="sm"
        onClick={() => {
          tools.toggleFillSign()
        }}
      >
        <X /> Done
      </Button>
    </div>
  )
}
