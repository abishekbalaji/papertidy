import {
  Circle,
  Highlighter,
  Minus,
  MousePointer2,
  Pen,
  StickyNote,
  Type,
  Stamp,
  Eraser,
  MoveUpRight,
  Pentagon,
  Spline,
  Square,
  Strikethrough,
  Underline,
  WavesHorizontal,
  type LucideIcon
} from 'lucide-react'
import { Button } from '@/components/ui/button'
import { cn } from '@/lib/utils'
import type { CommandBus } from '../../state/commands'
import type { RenderService } from '../render-service'
import {
  FILLABLE_TOOLS,
  MARKUP_TOOLS,
  PALETTE,
  SHAPE_TOOLS,
  tools,
  useTools,
  type ToolId
} from './tool-store'
import { markupSelection } from './markup'
import { FREE_TEXT_FONTS } from './FreeTextEditor'
import { StampPicker } from './StampPicker'
import { toolShortcutId } from '@shared/shortcuts'
import { useSettings } from '../../state/settings'

export const COMMENT_TOOLS: readonly {
  readonly id: ToolId
  readonly label: string
  readonly key: string
  readonly icon: LucideIcon
}[] = [
  { id: 'select', label: 'Select', key: 'V', icon: MousePointer2 },
  { id: 'highlight', label: 'Highlight', key: 'H', icon: Highlighter },
  { id: 'underline', label: 'Underline', key: 'U', icon: Underline },
  { id: 'strikeout', label: 'Strikethrough', key: 'K', icon: Strikethrough },
  { id: 'squiggly', label: 'Squiggly underline', key: 'Q', icon: WavesHorizontal },
  { id: 'note', label: 'Sticky note', key: 'N', icon: StickyNote },
  { id: 'text', label: 'Text box', key: 'T', icon: Type },
  { id: 'stamp', label: 'Stamp', key: 'S', icon: Stamp },
  { id: 'pen', label: 'Pen', key: 'P', icon: Pen },
  { id: 'eraser', label: 'Ink eraser', key: 'E', icon: Eraser },
  { id: 'rect', label: 'Rectangle', key: 'R', icon: Square },
  { id: 'ellipse', label: 'Ellipse', key: 'O', icon: Circle },
  { id: 'line', label: 'Line', key: 'L', icon: Minus },
  { id: 'arrow', label: 'Arrow', key: 'A', icon: MoveUpRight },
  { id: 'polyline', label: 'Polyline', key: 'Y', icon: Spline },
  { id: 'polygon', label: 'Polygon', key: 'G', icon: Pentagon }
]

const WIDTHS = [1, 2, 4, 8] as const
const TEXT_BORDERS = [0, 1, 2, 4] as const
const TEXT_SIZES = [8, 10, 12, 14, 18, 24, 36, 48] as const

/** A comment tool's single-key shortcut: the owner's change (M19), else its own; '' for none. */
export function toolKey(id: ToolId, shortcuts: Readonly<Record<string, string>> | undefined): string {
  const own = COMMENT_TOOLS.find((t) => t.id === id)?.key ?? ''
  return shortcuts?.[toolShortcutId(id)] ?? own
}

/** The tool a key picks (outside text fields, with the Comment toolbar open), or undefined. */
export function toolForKey(
  key: string,
  shortcuts: Readonly<Record<string, string>> | undefined
): ToolId | undefined {
  const k = key.toUpperCase()
  return k.length === 1 ? COMMENT_TOOLS.find((t) => toolKey(t.id, shortcuts) === k)?.id : undefined
}

const css = (c: readonly number[]): string =>
  `rgb(${Math.round((c[0] ?? 0) * 255)} ${Math.round((c[1] ?? 0) * 255)} ${Math.round((c[2] ?? 0) * 255)})`

/**
 * The Comment toolbar (View > Comment Toolbar): annotation tools and the
 * colour for the current one. With text selected, a markup tool marks it up
 * at once; otherwise it becomes the tool, and dragging over text marks it up.
 */
export function CommentToolbar({
  docId,
  render,
  commands
}: {
  docId: string
  render: RenderService
  commands: CommandBus
}): React.JSX.Element | null {
  const { tool, toolbarOpen, colors, widths, fills, textFont, textSize } = useTools()
  const shortcuts = useSettings((s) => s.settings?.shortcuts)
  if (!toolbarOpen) return null
  const keys = Object.fromEntries(COMMENT_TOOLS.map((t) => [t.id, toolKey(t.id, shortcuts)]))
  const color = colors[tool]

  const pick = async (id: ToolId): Promise<void> => {
    const markup = MARKUP_TOOLS[id]
    // Selected text first: mark it up right away and stay in the select tool (Acrobat).
    if (markup && tool === 'select' && (await markupSelection(render, commands, docId, markup, id, true)))
      return
    tools.setTool(id)
  }

  return (
    <div
      className="flex h-10 shrink-0 items-center gap-1 border-b bg-muted/40 px-2 text-sm"
      role="toolbar"
      aria-label="Comment"
      data-testid="comment-toolbar"
    >
      {COMMENT_TOOLS.map((t) => (
        <Button
          key={t.id}
          variant="ghost"
          size="icon-sm"
          aria-label={t.label}
          aria-pressed={tool === t.id}
          title={keys[t.id] ? `${t.label} (${keys[t.id]})` : t.label}
          data-testid={`tool-${t.id}`}
          className={cn(tool === t.id && 'bg-accent text-accent-foreground')}
          onMouseDown={(e) => {
            // Keep the text selection: the button must not take focus or clear it.
            e.preventDefault()
          }}
          onClick={() => void pick(t.id)}
        >
          <t.icon />
        </Button>
      ))}
      {tool === 'stamp' && (
        <>
          <div className="mx-2 h-5 w-px bg-border" />
          <StampPicker />
        </>
      )}
      {tool !== 'select' && tool !== 'eraser' && tool !== 'stamp' && (
        <>
          <div className="mx-2 h-5 w-px bg-border" />
          <div className="flex items-center gap-1" role="radiogroup" aria-label="Colour">
            {PALETTE.map((p) => {
              const on = p.color.every((v, i) => Math.abs(v - (color[i] ?? -1)) < 1e-3)
              return (
                <button
                  key={p.name}
                  type="button"
                  role="radio"
                  aria-checked={on}
                  aria-label={p.name}
                  title={p.name}
                  data-testid={`color-${p.name.toLowerCase()}`}
                  className={cn(
                    'size-5 rounded-full border border-black/20',
                    on && 'ring-2 ring-ring ring-offset-1 ring-offset-background'
                  )}
                  style={{ background: css(p.color) }}
                  onClick={() => {
                    tools.setColor(tool, p.color)
                  }}
                />
              )
            })}
          </div>
        </>
      )}
      {tool === 'text' && (
        <>
          <div className="mx-2 h-5 w-px bg-border" />
          <select
            aria-label="Font"
            data-testid="text-font"
            className="h-7 rounded border bg-background px-1 text-xs"
            value={textFont}
            onChange={(e) => {
              tools.setTextFont(e.target.value)
            }}
          >
            {FREE_TEXT_FONTS.map((f) => (
              <option key={f.pdf} value={f.pdf}>
                {f.label}
              </option>
            ))}
          </select>
          <select
            aria-label="Font size"
            data-testid="text-size"
            className="h-7 rounded border bg-background px-1 text-xs"
            value={textSize}
            onChange={(e) => {
              tools.setTextSize(Number(e.target.value))
            }}
          >
            {TEXT_SIZES.map((s) => (
              <option key={s} value={s}>
                {s} pt
              </option>
            ))}
          </select>
          <span className="ml-2 text-xs text-muted-foreground">Border</span>
          <div className="flex items-center gap-1" role="radiogroup" aria-label="Border width">
            {TEXT_BORDERS.map((w) => {
              const on = (widths.text ?? 0) === w
              return (
                <button
                  key={w}
                  type="button"
                  role="radio"
                  aria-checked={on}
                  aria-label={w === 0 ? 'No border' : `${w} pt border`}
                  data-testid={`border-${w}`}
                  className={cn(
                    'grid h-6 min-w-6 place-items-center rounded px-1 text-xs',
                    on && 'bg-accent'
                  )}
                  onClick={() => {
                    tools.setWidth('text', w)
                  }}
                >
                  {w === 0 ? 'None' : `${w}`}
                </button>
              )
            })}
          </div>
        </>
      )}
      {(SHAPE_TOOLS.has(tool) || tool === 'pen') && (
        <>
          <div className="mx-2 h-5 w-px bg-border" />
          <div className="flex items-center gap-1" role="radiogroup" aria-label="Line width">
            {WIDTHS.map((w) => {
              const on = (widths[tool] ?? 2) === w
              return (
                <button
                  key={w}
                  type="button"
                  role="radio"
                  aria-checked={on}
                  aria-label={`${w} pt`}
                  title={`${w} pt`}
                  data-testid={`width-${w}`}
                  className={cn('grid size-6 place-items-center rounded', on && 'bg-accent')}
                  onClick={() => {
                    tools.setWidth(tool, w)
                  }}
                >
                  <span className="w-4 rounded-full bg-foreground" style={{ height: Math.max(1, w / 1.5) }} />
                </button>
              )
            })}
          </div>
        </>
      )}
      {FILLABLE_TOOLS.has(tool) && (
        <>
          <div className="mx-2 h-5 w-px bg-border" />
          <span className="text-xs text-muted-foreground">Fill</span>
          <div className="flex items-center gap-1" role="radiogroup" aria-label="Fill">
            {[{ name: 'None', color: [] as readonly number[] }, ...PALETTE].map((p) => {
              const fill = fills[tool] ?? []
              const on =
                p.color.length === fill.length &&
                p.color.every((v, i) => Math.abs(v - (fill[i] ?? -1)) < 1e-3)
              return (
                <button
                  key={p.name}
                  type="button"
                  role="radio"
                  aria-checked={on}
                  aria-label={`Fill ${p.name}`}
                  title={`Fill: ${p.name}`}
                  data-testid={`fill-${p.name.toLowerCase()}`}
                  className={cn(
                    'size-5 rounded-sm border border-black/20',
                    p.color.length === 0 &&
                      'bg-[linear-gradient(45deg,transparent_45%,red_45%,red_55%,transparent_55%)]',
                    on && 'ring-2 ring-ring ring-offset-1 ring-offset-background'
                  )}
                  style={p.color.length ? { background: css(p.color) } : undefined}
                  onClick={() => {
                    tools.setFill(tool, p.color)
                  }}
                />
              )
            })}
          </div>
        </>
      )}
    </div>
  )
}
